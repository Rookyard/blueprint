import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toBytes, toText } from '../../core/platform';
import { DiskFolder } from './disk';

const posix = process.platform !== 'win32';
let base = '';
let root = '';
let outside = '';
let disk: DiskFolder;

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bp-disk-')));
  root = path.join(base, 'project');
  outside = path.join(base, 'elsewhere');
  await fs.mkdir(root);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.txt'), 'secret');
  disk = new DiskFolder(root, { pause: 1 });
});
afterEach(() => fs.rm(base, { recursive: true, force: true }));

const at = (...parts: string[]) => path.join(root, ...parts);
const failing = (code: string, times: number, then = fs.rename) => {
  let left = times;
  return vi.fn(async (from: string, to: string) => {
    if (left-- > 0) throw Object.assign(new Error(code), { code });
    await then(from, to);
  });
};

it.runIf(posix)('never follows a link to another computer', async () => {
  await fs.symlink('\\\\evil\\share\\x', at('far'));
  await fs.symlink('\\\\?\\UNC\\evil\\share', at('farther'));
  await fs.writeFile(at('here.txt'), 'x');
  await fs.symlink(at('here.txt'), at('near'));
  const windows = new DiskFolder(root, { windows: true });
  const look = vi.spyOn(fs, 'stat');
  const real = vi.spyOn(fs, 'realpath');
  expect(await windows.stat('far')).toMatchObject({ kind: 'file', isLink: true });
  await expect(windows.read('farther')).rejects.toMatchObject({ code: 'outside-project' });
  expect((await windows.list('')).map((i) => i.kind)).toEqual(['file', 'file', 'file', 'file']);
  const asked = [...look.mock.calls, ...real.mock.calls].map(([place]) => String(place));
  expect(asked.filter((place) => /far/.test(place))).toEqual([]);
  expect(asked).toContain(at('near'));
  vi.restoreAllMocks();
});

it('never opens what Windows takes for a device', async () => {
  await fs.writeFile(at('aux'), 'x');
  await fs.writeFile(at('aux.ts'), 'code');
  const windows = new DiskFolder(root, { windows: true });
  for (const name of ['aux', 'AUX', 'con', 'nul.', 'COM1']) expect(await windows.read(name)).toBeNull();
  expect(await windows.read('aux.ts')).not.toBeNull();
});

describe('writing', () => {
  it('makes folders on the way and leaves nothing else behind', async () => {
    await disk.write('a/b/c.txt', toBytes('hello'));
    expect(await fs.readFile(at('a/b/c.txt'), 'utf8')).toBe('hello');
    expect(await fs.readdir(at('a/b'))).toEqual(['c.txt']);
  });
  it.runIf(posix)('keeps permissions', async () => {
    await fs.writeFile(at('run.sh'), 'echo 1');
    await fs.chmod(at('run.sh'), 0o755);
    await disk.write('run.sh', toBytes('echo 2'));
    expect((await fs.stat(at('run.sh'))).mode & 0o777).toBe(0o755);
  });
  it('tries again while the file is locked', async () => {
    await fs.writeFile(at('a.txt'), 'old');
    const rename = failing('EPERM', 3);
    await new DiskFolder(root, { windows: true, pause: 1, rename }).write('a.txt', toBytes('new'));
    expect(rename).toHaveBeenCalledTimes(4);
    expect(await fs.readFile(at('a.txt'), 'utf8')).toBe('new');
  });
  it('writes into the file itself when it can never be replaced', async () => {
    await fs.writeFile(at('a.txt'), 'a much longer old text');
    const rename = failing('EBUSY', 1000);
    await new DiskFolder(root, { windows: true, pause: 0, rename }).write('a.txt', toBytes('new'));
    expect(await fs.readFile(at('a.txt'), 'utf8')).toBe('new');
    expect(await fs.readdir(root)).toEqual(['a.txt']);
  });
  it('keeps the old file and cleans up when writing fails for another reason', async () => {
    await fs.writeFile(at('a.txt'), 'old');
    const full = new DiskFolder(root, { pause: 0, rename: failing('ENOSPC', 1000) });
    await expect(full.write('a.txt', toBytes('new'))).rejects.toMatchObject({ code: 'disk-full' });
    expect(await fs.readFile(at('a.txt'), 'utf8')).toBe('old');
    expect(await fs.readdir(root)).toEqual(['a.txt']);
  });
  it('refuses a read-only file and a folder', async () => {
    await fs.writeFile(at('fixed.txt'), 'old');
    await fs.chmod(at('fixed.txt'), 0o444);
    await fs.mkdir(at('folder'));
    expect(await disk.stat('fixed.txt')).toMatchObject({ readonly: true });
    await expect(disk.write('fixed.txt', toBytes('x'))).rejects.toMatchObject({ code: 'read-only' });
    await expect(disk.write('folder', toBytes('x'))).rejects.toMatchObject({ code: 'is-folder' });
  });
  it('writes only over what the caller saw, right up to the last moment', async () => {
    const disk = new DiskFolder(root);
    const bytes = (text: string) => new TextEncoder().encode(text);
    await disk.write('a.txt', bytes('one'), null);
    await expect(disk.write('a.txt', bytes('two'), null)).rejects.toMatchObject({ code: 'changed-on-disk' });
    await expect(disk.write('a.txt', bytes('two'), bytes('other'))).rejects.toMatchObject({
      code: 'changed-on-disk',
    });
    expect(await fs.readdir(root)).toEqual(['a.txt']);
    await disk.write('a.txt', bytes('two'), bytes('one'));
    expect(await fs.readFile(path.join(root, 'a.txt'), 'utf8')).toBe('two');
  });
  it('survives many writes to one file at the same time', async () => {
    await Promise.all(
      Array.from({ length: 30 }, (_, i) => disk.write('a.txt', toBytes(`${i}`.repeat(5000)))),
    );
    expect(toText((await disk.read('a.txt')) ?? new Uint8Array())).toMatch(/^(\d+?)\1+$/);
    expect(await fs.readdir(root)).toEqual(['a.txt']);
  });
  it('writes and reads names of 200 letters in deep folders', async () => {
    const deep = `${Array.from({ length: 12 }, () => 'folder-with-a-long-name').join('/')}/${'x'.repeat(200)}.txt`;
    await disk.write(deep, toBytes('far down'));
    expect(toText((await disk.read(deep)) ?? new Uint8Array())).toBe('far down');
  });
  it('refuses names that mean something else on Windows', async () => {
    const windows = new DiskFolder(root, { windows: true });
    for (const name of ['con.txt', 'notes.txt:hidden', 'a/nul/b.txt', 'ends.']) {
      await expect(windows.write(name, toBytes('x'))).rejects.toMatchObject({ code: 'bad-name' });
    }
    expect(await fs.readdir(root)).toEqual([]);
  });
});

describe('links', () => {
  beforeEach(async () => {
    const kind = posix ? 'dir' : 'junction';
    await fs.symlink(outside, at('out'), kind);
    await fs.mkdir(at('real'));
    await fs.writeFile(at('real/a.txt'), 'inside');
    await fs.symlink(at('real'), at('in'), kind);
  });
  it('never writes, moves or removes anything outside', async () => {
    await expect(disk.write('out/new.txt', toBytes('x'))).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.append('out/secret.txt', toBytes('x'))).rejects.toMatchObject({
      code: 'outside-project',
    });
    await expect(disk.makeFolder('out/deep/er')).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.remove('out/secret.txt')).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.move('real/a.txt', 'out/a.txt')).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.move('out/secret.txt', 'mine.txt')).rejects.toMatchObject({ code: 'outside-project' });
    expect(await fs.readdir(outside)).toEqual(['secret.txt']);
    expect(await fs.readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('secret');
  });
  it('never reads through a link that leads out', async () => {
    await expect(disk.read('out/secret.txt')).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.list('out')).rejects.toMatchObject({ code: 'outside-project' });
  });
  it('removes a link and leaves what it leads to', async () => {
    await disk.remove('out');
    expect(await fs.readdir(outside)).toEqual(['secret.txt']);
    expect(await disk.stat('out')).toBeNull();
  });
  it('moves the link itself', async () => {
    await disk.move('out', 'moved');
    expect(await fs.readlink(at('moved'))).toContain('elsewhere');
    expect(await fs.readdir(outside)).toEqual(['secret.txt']);
  });
  it('works through a link that stays inside', async () => {
    await disk.write('in/a.txt', toBytes('changed'));
    expect(await fs.readFile(at('real/a.txt'), 'utf8')).toBe('changed');
    expect(await disk.list('')).toContainEqual({ name: 'in', kind: 'folder', isLink: true });
  });
  it.runIf(posix)('handles linked files, broken links and loops', async () => {
    await fs.symlink(path.join(outside, 'secret.txt'), at('leak.txt'));
    await fs.symlink(path.join(outside, 'not-yet.txt'), at('dangling.txt'));
    await fs.symlink(at('real/a.txt'), at('same.txt'));
    await fs.symlink(at('loop'), at('loop'));
    await expect(disk.read('leak.txt')).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.write('leak.txt', toBytes('x'))).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.write('dangling.txt', toBytes('x'))).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.write('loop', toBytes('x'))).rejects.toMatchObject({ code: 'link-loop' });
    await disk.write('same.txt', toBytes('through'));
    expect((await fs.lstat(at('same.txt'))).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(at('real/a.txt'), 'utf8')).toBe('through');
    expect(await fs.readdir(outside)).toEqual(['secret.txt']);
  });
});

describe('moving and looking', () => {
  it('never writes over something else', async () => {
    await disk.write('a.txt', toBytes('a'));
    await disk.write('b.txt', toBytes('b'));
    await expect(disk.move('a.txt', 'b.txt')).rejects.toMatchObject({ code: 'name-taken' });
    expect(await fs.readFile(at('b.txt'), 'utf8')).toBe('b');
  });
  it('changes only the case of letters', async () => {
    await disk.write('cart.ts', toBytes('a'));
    await disk.move('cart.ts', 'Cart.ts');
    expect(await fs.readdir(root)).toEqual(['Cart.ts']);
  });
  it.runIf(process.platform === 'linux')(
    'changes the case even where the system says yes and does nothing',
    async () => {
      await disk.write('cart.ts', toBytes('a'));
      // A drive that ignores capitals: both names lead to one file, and renaming to the other is ignored.
      await fs.link(at('cart.ts'), at('Cart.ts'));
      const rename = vi.fn(async (from: string, to: string) => {
        if (from.toLowerCase() === to.toLowerCase()) return fs.rm(to);
        await fs.rename(from, to);
      });
      await new DiskFolder(root, { rename }).move('cart.ts', 'Cart.ts');
      expect(await fs.readdir(root)).toEqual(['Cart.ts']);
      expect(rename).toHaveBeenCalledTimes(3);
    },
  );
  it("won't leave the folder or delete it", async () => {
    await expect(disk.read('../elsewhere/secret.txt')).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.write('../x.txt', toBytes('x'))).rejects.toMatchObject({ code: 'outside-project' });
    await expect(disk.remove('')).rejects.toMatchObject({ code: 'no' });
    await expect(disk.remove('a/..')).rejects.toMatchObject({ code: 'no' });
  });
  it('gives nothing for what is not there', async () => {
    expect(await disk.stat('nope')).toBeNull();
    expect(await disk.read('nope/deeper.txt')).toBeNull();
    expect(await disk.list('nope')).toEqual([]);
    await disk.makeFolder('folder');
    expect(await disk.read('folder')).toBeNull();
  });
  it('reads hundreds of files at once', async () => {
    await Promise.all(Array.from({ length: 400 }, (_, i) => fs.writeFile(at(`${i}.txt`), `${i}`)));
    const texts = await Promise.all(Array.from({ length: 400 }, (_, i) => disk.read(`${i}.txt`)));
    expect(texts.every((bytes, i) => bytes && toText(bytes) === `${i}`)).toBe(true);
  });
  it('says so when the project folder is gone', async () => {
    await fs.rm(root, { recursive: true });
    await expect(disk.write('a.txt', toBytes('x'))).rejects.toMatchObject({ code: 'no-folder' });
    expect(await disk.list('')).toEqual([]);
  });
});

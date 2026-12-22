import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Seen, type SourceMaker, type WatchOptions, watchFolder } from './watch';

let base = '';
let root = '';
let stop: (() => Promise<void>) | null = null;
let batches: Seen[][] = [];

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bp-watch-')));
  root = path.join(base, 'project');
  await fs.mkdir(root);
  batches = [];
});
afterEach(async () => {
  await stop?.();
  stop = null;
  await fs.rm(base, { recursive: true, force: true });
});

const at = (...parts: string[]) => path.join(root, ...parts);
async function put(name: string, text = name) {
  await fs.mkdir(path.dirname(at(name)), { recursive: true });
  await fs.writeFile(at(name), text);
  // What was there before the watch began wasn't written this very second.
  const anHourAgo = Date.now() / 1000 - 3600;
  if (!stop) await fs.utimes(at(name), anHourAgo, anHourAgo);
}
const begin = async (options: WatchOptions = {}, work: () => Promise<void> = async () => {}) => {
  stop = await watchFolder(
    root,
    () => ['.git', 'node_modules'],
    async (changes) => {
      batches.push(changes);
      await work();
    },
    options,
  );
};
const say = (c: Seen) => `${c.type} ${c.path}${c.from ? ` from ${c.from}` : ''}`;
const seen = () => batches.flat().map(say);
const calm = (ms = 250) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Waits for the reports, then a little longer to catch any that shouldn't have come. */
async function settled(count: number) {
  await vi.waitFor(() => expect(seen().length).toBeGreaterThanOrEqual(count), {
    timeout: 5000,
    interval: 20,
  });
  await calm();
  return seen().sort();
}

describe('watching a real folder', () => {
  it('reports what changed, once', async () => {
    await put('a.txt');
    await put('b.txt');
    await put('lib/c.txt');
    await begin();
    await fs.writeFile(at('a.txt'), 'changed');
    await fs.rm(at('b.txt'));
    await put('new/deep/d.txt');
    expect(await settled(5)).toEqual([
      'added new',
      'added new/deep',
      'added new/deep/d.txt',
      'changed a.txt',
      'removed b.txt',
    ]);
  });
  it('says nothing about ignored folders, git and its own temporary files', async () => {
    await put('.gitignore', 'dist/\n*.log\n');
    await put('dist/old.js');
    await put('node_modules/x/index.js');
    await begin();
    await put('dist/new.js');
    await put('dist/deep/new.js');
    await put('node_modules/y/index.js');
    await put('.git/index');
    await put('a.log');
    await put('.~0123456789ab.tmp');
    await fs.rename(at('.~0123456789ab.tmp'), at('real.txt'));
    expect(await settled(1)).toEqual(['added real.txt']);
  });
  it('calls a deleted and remade file changed', async () => {
    await put('a.txt', 'same');
    await begin();
    await fs.rm(at('a.txt'));
    await fs.writeFile(at('a.txt'), 'same');
    expect(await settled(1)).toEqual(['changed a.txt']);
  });
  it('hears about a folder that was deleted and made again', async () => {
    await put('lib/a.txt');
    await begin();
    await calm(50);
    await fs.rm(at('lib'), { recursive: true });
    await put('lib/a.txt', 'new');
    await settled(1);
    batches = [];
    await put('lib/b.txt');
    expect(await settled(1)).toEqual(['added lib/b.txt']);
  });
  it('follows a renamed folder with everything inside', async () => {
    await put('lib/a.txt');
    await put('lib/deep/b.txt');
    await begin();
    await calm(50);
    await fs.rename(at('lib'), at('helpers'));
    expect(await settled(8)).toEqual([
      'added helpers from lib',
      'added helpers/a.txt from lib/a.txt',
      'added helpers/deep from lib/deep',
      'added helpers/deep/b.txt from lib/deep/b.txt',
      'removed lib',
      'removed lib/a.txt',
      'removed lib/deep',
      'removed lib/deep/b.txt',
    ]);
    batches = [];
    await put('helpers/deep/c.txt');
    expect(await settled(1)).toEqual(['added helpers/deep/c.txt']);
  });
  it('notices when only the case of letters changes', async () => {
    await put('cart.ts');
    await begin();
    await calm(50);
    await fs.rename(at('cart.ts'), at('Cart.ts'));
    expect(await settled(2)).toEqual(['added Cart.ts from cart.ts', 'removed cart.ts']);
  });
  it('waits for a file that is still being written', async () => {
    await begin();
    const handle = await fs.open(at('big.txt'), 'w');
    for (let i = 0; i < 20; i++) {
      await handle.write('x'.repeat(1000));
      await calm(10);
    }
    await handle.close();
    await settled(1);
    expect(batches.length).toBeLessThanOrEqual(2);
    expect(seen()[0]).toBe('added big.txt');
  });
  it('takes in 2,000 files changed at once without a flood or a loss', { timeout: 30_000 }, async () => {
    for (let i = 0; i < 2000; i++) await put(`d${i % 50}/f${i}.txt`, 'before');
    await begin({}, () => calm(30));
    await calm(100);
    const names = Array.from({ length: 2000 }, (_, i) => `d${i % 50}/f${i}.txt`);
    await Promise.all(names.map((name, i) => (i % 4 === 0 ? fs.rm(at(name)) : put(name, 'after!'))));
    await put('d51/new.txt');
    const changes = new Set(await settled(2002));
    expect(changes.size).toBe(2002);
    expect(changes.has('removed d0/f0.txt')).toBe(true);
    expect(changes.has('changed d1/f1.txt')).toBe(true);
    expect(batches.length).toBeLessThan(40);
  });
  it('looks at everything again when .gitignore changes', async () => {
    await put('.gitignore', 'dist/\n');
    await put('dist/a.js');
    await put('b.log');
    await begin();
    await fs.writeFile(at('.gitignore'), '*.log\n');
    expect(await settled(3)).toEqual(['added dist', 'added dist/a.js', 'changed .gitignore']);
    batches = [];
    await put('b.log', 'more');
    await put('dist/a.js', 'more');
    expect(await settled(1)).toEqual(['changed dist/a.js']);
  });
  it('notices that the project folder is gone, and when it is back', async () => {
    await put('a.txt');
    await begin({ pulse: 60 });
    await calm(50);
    await fs.rename(root, path.join(base, 'away'));
    expect(await settled(1)).toEqual(['removed ']);
    await fs.writeFile(path.join(base, 'away/b.txt'), 'while away');
    await fs.rename(path.join(base, 'away'), root);
    await vi.waitFor(() => expect(seen()).toContain('added b.txt'), { timeout: 5000 });
    expect(seen()).toEqual(['removed ', 'added ', 'added b.txt']);
    await put('c.txt');
    await vi.waitFor(() => expect(seen()).toContain('added c.txt'), { timeout: 5000 });
  });
  it('stops', async () => {
    await begin();
    await stop?.();
    await put('a.txt');
    await calm();
    expect(seen()).toEqual([]);
  });
});

/** Windows gives one hint for a whole folder, and none at all when too much happens at once. */
describe('hints the way Windows gives them', () => {
  let hint: (path: string | null) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const made = vi.fn();
  const source: SourceMaker = (_root, hinted, failed) => {
    made();
    hint = hinted;
    fail = failed;
    return { close: () => {} };
  };
  beforeEach(() => made.mockClear());

  it('unfolds one hint about a folder', async () => {
    await put('lib/deep/a.txt');
    await put('lib/b.txt');
    await begin({ source });
    await calm(50);
    await fs.rename(at('lib'), at('helpers'));
    hint('lib');
    hint('helpers');
    expect(await settled(8)).toContain('added helpers/deep/a.txt from lib/deep/a.txt');
    expect(batches).toHaveLength(1);
  });
  it('compares everything when hints were lost', async () => {
    await put('stays.txt');
    await put('goes.txt');
    await put('changes.txt');
    await begin({ source });
    await calm(50);
    await fs.rm(at('goes.txt'));
    await fs.writeFile(at('changes.txt'), 'something longer');
    await put('new/a.txt');
    for (let i = 0; i < 50; i++) hint(null);
    expect(await settled(4)).toEqual([
      'added new',
      'added new/a.txt',
      'changed changes.txt',
      'removed goes.txt',
    ]);
    expect(batches).toHaveLength(1);
  });
  it('finds a file in a folder it was never told about', async () => {
    await begin({ source });
    await put('a/b/c.txt');
    hint('a/b/c.txt');
    expect(await settled(3)).toEqual(['added a', 'added a/b', 'added a/b/c.txt']);
  });
  it('ignores hints that mean nothing', async () => {
    await put('a.txt');
    await put('lib/b.txt');
    await begin({ source });
    await calm(100);
    hint('a.txt');
    hint('lib');
    hint('never-there.txt');
    hint('node_modules/x/y.js');
    await calm();
    expect(seen()).toEqual([]);
  });
  it('does not lose a change made while it was still starting', async () => {
    await put('a.txt', 'before');
    const early: SourceMaker = (r, hinted, failed) => {
      const made = source(r, hinted, failed);
      void fs.writeFile(at('a.txt'), 'after!').then(() => hinted('a.txt'));
      return made;
    };
    await begin({ source: early });
    expect(await settled(1)).toEqual(['changed a.txt']);
  });
  it.skipIf(process.platform === 'linux')('knows a file by another spelling of its name', async () => {
    const stored = 'Cafe\u0301.txt';
    await put(stored);
    await begin({ source });
    await calm(50);
    await fs.writeFile(at(stored), 'changed on disk');
    // Windows keeps the two ways to write an é apart. Capitals are the same to both.
    hint(process.platform === 'darwin' ? 'caf\u00e9.txt' : 'cafe\u0301.txt');
    expect(await settled(1)).toEqual([`changed ${stored}`]);
  });
  it('starts over when the system gives up, and catches up', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await put('a.txt');
    await begin({ source });
    await calm(50);
    fail(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
    await fs.writeFile(at('a.txt'), 'missed by everyone');
    expect(await settled(1)).toEqual(['changed a.txt']);
    expect(made).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });
});

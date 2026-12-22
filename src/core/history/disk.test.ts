/** The same promises on a real disk: what's written is really there for the next start of the app. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { DiskFolder } from '../../main/platform/disk';
import { readHere } from '../analysis/service';
import { Emitter } from '../emitter';
import { OpenProject } from '../project';

let root: string;
const file = (name: string) => path.join(root, 'project', ...name.split('/'));
const read = (name: string) => fs.readFile(file(name), 'utf8').catch(() => null);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-'));
  await fs.mkdir(file('src/deep'), { recursive: true });
  await fs.mkdir(path.join(root, 'data'));
  await fs.writeFile(file('src/a.ts'), 'export const a = 1;\r\n');
  await fs.writeFile(file('src/deep/b.txt'), 'b\n'.repeat(500));
  await fs.writeFile(file('gone.txt'), 'still here\n');
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

async function open() {
  const folder = new DiskFolder(path.join(root, 'project'));
  const project = new OpenProject(
    {
      id: 'p',
      root: folder.root,
      isSample: false,
      folder,
      data: new DiskFolder(path.join(root, 'data')),
      readGraph: readHere(folder),
      hide: () => ['.git', 'node_modules'],
      trash: async (paths) => {
        for (const p of paths) await folder.remove(p);
      },
    },
    new Emitter(),
  );
  await project.start();
  return project;
}

test('changes, going back and undoing survive closing the app, and a second copy does no harm', async () => {
  let project = await open();
  const { hash } = await project.files.read('src/a.ts');
  await project.files.save({ path: 'src/a.ts', text: 'export const a = 2;\n', baseHash: hash, eol: 'crlf' });
  await project.files.trash(['gone.txt']);
  await project.files.createFile('src/new.ts', 'export const n = 1;\n');
  const other = await open();
  await project.stop();

  // Closed without a word, like a crash. Then somebody uses another editor.
  await other.history.checkpoint('From the other window');
  await fs.appendFile(file('src/deep/b.txt'), 'outside\n');

  project = await open();
  const { moments } = await project.history.list({});
  expect(moments.map((m) => m.kind)).toEqual(['outside', 'checkpoint', 'edit', 'edit', 'edit', 'start']);
  const start = moments.at(-1)?.id ?? '';
  const plan = await project.history.planGoBack({
    momentId: start,
    side: 'after',
    scope: { kind: 'project' },
  });
  expect(plan.files.map((f) => [f.path, f.action])).toEqual([
    ['gone.txt', 'create'],
    ['src/a.ts', 'write'],
    ['src/deep/b.txt', 'write'],
    ['src/new.ts', 'remove'],
  ]);
  const went = await project.history.goBack(plan.id);
  expect(await read('gone.txt')).toBe('still here\n');
  expect(await read('src/a.ts')).toBe('export const a = 1;\r\n');
  expect(await read('src/deep/b.txt')).toBe('b\n'.repeat(500));
  expect(await read('src/new.ts')).toBeNull();
  await project.stop();

  project = await open();
  const undo = await project.history.planGoBack({
    momentId: went.id,
    side: 'before',
    scope: { kind: 'project' },
  });
  await project.history.goBack(undo.id);
  expect(await read('gone.txt')).toBeNull();
  expect(await read('src/a.ts')).toBe('export const a = 2;\r\n');
  expect(await read('src/deep/b.txt')).toBe(`${'b\n'.repeat(500)}outside\n`);
  expect(await read('src/new.ts')).toBe('export const n = 1;\n');
  await project.stop();
  await other.stop();
  // Nothing of ours is left lying around in the project.
  expect((await fs.readdir(file('src'))).sort()).toEqual(['a.ts', 'deep', 'new.ts']);
});

// Making links needs special rights on Windows.
test.skipIf(process.platform === 'win32')('a link is never followed into, or replaced', async () => {
  await fs.writeFile(path.join(root, 'outside.txt'), 'not yours\n');
  await fs.symlink(path.join(root, 'outside.txt'), file('link.txt'));
  const project = await open();
  const start = (await project.history.list({})).moments[0]?.id ?? '';
  await fs.writeFile(path.join(root, 'outside.txt'), 'changed\n');
  await fs.writeFile(file('src/a.ts'), 'x\n');
  const plan = await project.history.planGoBack({
    momentId: start,
    side: 'after',
    scope: { kind: 'project' },
  });
  expect(plan.files.map((f) => f.path)).toEqual(['src/a.ts']);
  await project.history.goBack(plan.id);
  expect(await fs.readFile(path.join(root, 'outside.txt'), 'utf8')).toBe('changed\n');
  expect((await fs.lstat(file('link.txt'))).isSymbolicLink()).toBe(true);
  await project.stop();
});

test('an unplugged drive is not taken for deleting everything', async () => {
  const project = await open();
  const start = (await project.history.list({})).moments[0]?.id ?? '';
  await fs.rename(path.join(root, 'project'), path.join(root, 'unplugged'));
  await expect(
    project.history.planGoBack({ momentId: start, side: 'after', scope: { kind: 'project' } }),
  ).rejects.toMatchObject({ code: 'no-folder' });
  await fs.rename(path.join(root, 'unplugged'), path.join(root, 'project'));
  expect((await project.history.list({})).moments).toHaveLength(1);
  await project.stop();
});

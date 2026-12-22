/** Notes on a real disk: two copies of the app at once, and moving into the project and back. */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Emitter } from '../../src/core/emitter';
import { NotesService } from '../../src/core/notes/service';
import { DiskFolder } from '../../src/main/platform/disk';
import type { ApiEvents, ProjectGraph } from '../../src/shared';

let root: string;
let data: string;
const graph: ProjectGraph = { version: 1, status: 'ready', files: {}, symbols: {}, wires: {}, areas: [] };
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'notes-project-'));
  data = await mkdtemp(path.join(os.tmpdir(), 'notes-data-'));
  await writeFile(path.join(root, 'readme.md'), 'Hello');
});
afterEach(async () => {
  await Promise.all([root, data].map((folder) => rm(folder, { recursive: true, force: true })));
});
async function open(keepIn: 'app' | 'project') {
  const emitter = new Emitter();
  const notes = new NotesService({
    emitter,
    folder: new DiskFolder(root),
    data: new DiskFolder(data),
    graph: async () => graph,
    keepIn: () => keepIn,
  });
  await notes.start();
  return { notes, emitter };
}
const titles = (text: string) => (JSON.parse(text).notes as Array<{ title: string }>).map((n) => n.title);

test('two copies of the app writing at the same time keep every note', async () => {
  const [one, two] = [await open('project'), await open('project')];
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      (i % 2 ? one : two).notes.add({ path: 'readme.md', title: `note ${i}` }),
    ),
  );
  await expect
    .poll(async () => titles(await readFile(path.join(root, '.blueprint/notes.json'), 'utf8')).length, {
      timeout: 5000,
      interval: 100,
    })
    .toBe(12);
  await one.notes.stop();
  await two.notes.stop();
  expect((await readdir(path.join(root, '.blueprint'))).sort()).toEqual(['notes.json']);
});

test('moving in and out of the project leaves nothing behind', async () => {
  const { notes, emitter } = await open('app');
  await notes.add({ path: 'readme.md', title: 'a note' });
  const change = async (keepIn: 'app' | 'project') => {
    emitter.emit('settings:changed', { notes: { keepIn } } as ApiEvents['settings:changed']);
    await notes.list();
  };
  await change('project');
  expect(titles(await readFile(path.join(root, '.blueprint/notes.json'), 'utf8'))).toEqual(['a note']);
  expect(await readdir(data)).toEqual(['notes.backup.json']);
  await change('app');
  expect(await readdir(root)).toEqual(['readme.md']);
  expect(titles(await readFile(path.join(data, 'notes.json'), 'utf8'))).toEqual(['a note']);
  await notes.stop();
});

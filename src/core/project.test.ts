import { expect, it, vi } from 'vitest';
import { readHere } from './analysis/service';
import { Emitter } from './emitter';
import { type FileStat, sha256, toBytes } from './platform';
import { MemoryFolder } from './platform/memory';
import { OpenProject } from './project';

/** A disk that takes its time: nobody gets to see a file before `go` is called. */
class SlowFolder extends MemoryFolder {
  go: () => void = () => {};
  private gate = new Promise<void>((resolve) => {
    this.go = resolve;
  });
  override async stat(path: string): Promise<FileStat | null> {
    await this.gate;
    return super.stat(path);
  }
}
const FILES = { 'a.ts': 'export const a = 1;\n', 'b.ts': 'export const b = 1;\n' };
const open = (folder: MemoryFolder, data: MemoryFolder) =>
  new OpenProject(
    {
      id: 'test',
      root: null,
      isSample: false,
      folder,
      data,
      readGraph: readHere(folder),
      hide: () => [],
      trash: async () => {},
    },
    new Emitter(),
  );
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

it('shows a big project while the timeline still reads it, and holds every change until it has', async () => {
  const folder = new SlowFolder('test', FILES);
  const project = open(folder, new MemoryFolder('data'));
  const { caughtUp } = await project.begin();
  expect(await project.files.all()).toEqual(['a.ts', 'b.ts']);

  const baseHash = await sha256(toBytes(FILES['a.ts']));
  const saving = project.files.save({ path: 'a.ts', text: 'export const a = 2;\n', baseHash });
  let turnBegan = false;
  const actor = { kind: 'agent', agentId: 'a', sessionId: 's', name: 'Ada' } as const;
  const turn = project.history.beginTurn({ sessionId: 's', actor, title: 'Work' }).then(() => {
    turnBegan = true;
  });
  await settled();
  expect(await folder.read('a.ts')).toEqual(toBytes(FILES['a.ts']));
  expect(turnBegan).toBe(false);

  folder.go();
  await Promise.all([caughtUp, saving, turn]);
  expect((await saving).ok).toBe(true);
  const { moments } = await project.history.list({});
  const first = moments.at(-1);
  expect(first?.kind).toBe('start');
  expect((await project.history.fileAt(first?.id ?? '', 'a.ts', 'after')).text).toBe(FILES['a.ts']);
  await project.stop();
});

it('saves without the names of functions when the code reader is stuck', async () => {
  const folder = new MemoryFolder('test', FILES);
  const here = readHere(folder);
  const project = new OpenProject(
    {
      id: 'test',
      root: null,
      isSample: false,
      folder,
      data: new MemoryFolder('data'),
      readGraph: (...input) => Object.assign(here(...input), { touched: () => new Promise(() => {}) }),
      hide: () => [],
      trash: async () => {},
    },
    new Emitter(),
  );
  await project.start();
  const baseHash = await sha256(toBytes(FILES['a.ts']));
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  let saved = false;
  void project.files.save({ path: 'a.ts', text: 'export const a = 2;\n', baseHash }).then(() => {
    saved = true;
  });
  await vi.waitFor(() => expect(saved).toBe(true), { timeout: 10_000, interval: 100 });
  vi.useRealTimers();
  const [newest] = (await project.history.list({})).moments;
  expect(newest?.files[0]).toMatchObject({ path: 'a.ts', plus: 1, minus: 1, symbols: [] });
  await project.stop();
});

it('starts over next time when it was closed before everything was read', async () => {
  const data = new MemoryFolder('data');
  const slow = new SlowFolder('test', FILES);
  const project = open(slow, data);
  await project.begin();
  const closing = project.stop();
  slow.go();
  await closing;
  await expect(project.history.record(['a.ts'], { kind: 'you' })).rejects.toMatchObject({
    code: 'no-timeline',
  });

  const again = open(new MemoryFolder('test', FILES), data);
  await again.start();
  const { moments } = await again.history.list({});
  expect(moments.map((m) => m.kind)).toEqual(['start']);
  expect(await again.history.treeAt(moments[0]?.id ?? '', 'after')).toEqual(['a.ts', 'b.ts']);
  await again.stop();
});

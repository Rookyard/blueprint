import { describe, expect, test, vi } from 'vitest';
import type { Actor, Moment, Settings } from '../../shared';
import { GraphService } from '../analysis/service';
import { ChangeAttribution } from '../attribution';
import { Emitter } from '../emitter';
import { type Folder, toBytes, toText } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { openMemoryProject } from '../testing/project';
import { HistoryService } from './service';

const you: Actor = { kind: 'you' };
const agent = (sessionId = 's1', name = 'Ada'): Actor => ({
  kind: 'agent',
  agentId: `a_${sessionId}`,
  sessionId,
  name,
});

/** A project folder, a data folder and a clock, without the rest of the app. */
async function open(
  files: Record<string, string>,
  more: {
    folder?: MemoryFolder;
    data?: Folder;
    settings?: Partial<Settings['history']>;
    now?: () => number;
  } = {},
) {
  const folder = more.folder ?? new MemoryFolder('test', files);
  const data = more.data ?? new MemoryFolder('data');
  const emitter = new Emitter();
  const clock = { now: Date.now() };
  const list = async () => folder.paths();
  const graph = new GraphService(folder, list, emitter);
  const events: Array<['added' | 'updated', Moment]> = [];
  emitter.on('history:added', (m) => events.push(['added', m]));
  emitter.on('history:updated', (m) => events.push(['updated', m]));
  const start = async () => {
    const history = new HistoryService(folder, data, list, emitter, {
      attribution: new ChangeAttribution(),
      settings: () => ({ keepDays: 90, maxSizeMb: 1000, maxFileMb: 5, ...more.settings }),
      symbols: (path, text) => graph.parseText(path, text),
      touched: (...change) => graph.touched(...change),
      now: more.now ?? (() => clock.now),
    });
    await history.start();
    return history;
  };
  const history = await start();
  const write = (path: string, text: string) => folder.write(path, toBytes(text));
  const read = async (path: string) => {
    const bytes = await folder.read(path);
    return bytes && toText(bytes);
  };
  return { folder, data, clock, history, reopen: start, write, read, events, graph, emitter };
}
type Opened = Awaited<ReturnType<typeof open>>;

const newest = async (history: HistoryService) => (await history.list({})).moments[0] as Moment;
const all = async (history: HistoryService) => (await history.list({ limit: 1e6 })).moments;
async function goBack(
  history: HistoryService,
  momentId: string,
  side: 'before' | 'after' = 'after',
  paths?: string[],
) {
  const plan = await history.planGoBack({
    momentId,
    side,
    scope: paths ? { kind: 'files', paths } : { kind: 'project' },
  });
  return { plan, moment: await history.goBack(plan.id) };
}
async function edit(t: Opened, path: string, text: string | null, actor: Actor = you, later = 200_000) {
  t.clock.now += later;
  if (text === null) await t.folder.remove(path);
  else await t.write(path, text);
  return (await t.history.record([path], actor)) as Moment;
}

describe('recording', () => {
  test('the first moment is the project as it was opened', async () => {
    const t = await open({ 'a.txt': 'one\n', 'src/b.txt': 'two\n' });
    const [start, ...rest] = await all(t.history);
    expect(rest).toEqual([]);
    expect(start).toMatchObject({ kind: 'start', actor: { kind: 'app' }, files: [], open: false });
    expect(await t.history.treeAt(start?.id ?? '', 'after')).toEqual(['a.txt', 'src/b.txt']);
  });

  test('hearing about the same change twice records it once', async () => {
    const t = await open({ 'a.txt': 'one\n' });
    await t.write('a.txt', 'two\n');
    const first = await t.history.record(['a.txt'], you);
    expect(first).toMatchObject({ kind: 'edit', title: 'Changed a.txt' });
    expect(first?.files).toMatchObject([{ path: 'a.txt', change: 'changed', plus: 1, minus: 1 }]);
    expect(await t.history.record(['a.txt'], { kind: 'outside' })).toBeNull();
    expect((await all(t.history)).length).toBe(2);
  });

  test('hand edits to one file join when they are close together, and only then', async () => {
    const t = await open({ 'a.txt': '1\n', 'b.txt': '1\n' });
    const one = await edit(t, 'a.txt', '2\n');
    const two = await edit(t, 'a.txt', '3\n', you, 60_000);
    expect(two.id).toBe(one.id);
    expect(two.files).toHaveLength(1);
    const other = await edit(t, 'b.txt', '2\n', you, 1000);
    expect(other.id).not.toBe(one.id);
    // Working on two files in turns still gives each its own moment.
    expect((await edit(t, 'a.txt', '4\n', you, 1000)).id).toBe(one.id);
    expect((await edit(t, 'a.txt', '5\n', you, 100_000)).id).not.toBe(one.id);
    expect((await t.history.fileAt(one.id, 'a.txt', 'before')).text).toBe('1\n');
    expect((await t.history.fileAt(one.id, 'a.txt', 'after')).text).toBe('4\n');
  });

  test('typing for a long time still leaves places to go back to', async () => {
    const t = await open({ 'a.txt': '0\n' });
    for (let i = 1; i <= 40; i++) await edit(t, 'a.txt', `${i}\n`, you, 30_000);
    const count = (await all(t.history)).length;
    expect(count).toBeGreaterThan(3);
    expect(count).toBeLessThan(10);
  });

  test('deleting a file right after editing it keeps the last version in reach', async () => {
    const t = await open({ 'a.txt': 'old\n' });
    const change = await edit(t, 'a.txt', 'precious\n');
    const gone = await edit(t, 'a.txt', null, you, 1000);
    expect(gone.id).not.toBe(change.id);
    expect(gone).toMatchObject({ title: 'Removed a.txt', files: [{ change: 'removed', minus: 1 }] });
    await goBack(t.history, gone.id, 'before');
    expect(await t.read('a.txt')).toBe('precious\n');
  });

  test('wiping out a file by accident does not join the edit before it', async () => {
    const t = await open({ 'a.txt': '1\n' });
    const typed = await edit(t, 'a.txt', 'a long evening of work\n'.repeat(20));
    const wiped = await edit(t, 'a.txt', '\n', you, 2000);
    expect(wiped.id).not.toBe(typed.id);
    await goBack(t.history, wiped.id, 'before');
    expect(await t.read('a.txt')).toContain('a long evening of work');
  });

  test('a file made and deleted right away can still be brought back', async () => {
    const t = await open({ 'a.txt': '1\n' });
    const made = await edit(t, 'n.txt', 'precious\n');
    const gone = await edit(t, 'n.txt', null, you, 500);
    expect(gone.id).not.toBe(made.id);
    await goBack(t.history, made.id);
    expect(await t.read('n.txt')).toBe('precious\n');
  });

  test('a saved moment is not added to anymore', async () => {
    const t = await open({ 'a.txt': '1\n' });
    const one = await edit(t, 'a.txt', '2\n');
    await t.history.pin(one.id, true, 'Works');
    expect((await edit(t, 'a.txt', '3\n', you, 1000)).id).not.toBe(one.id);
    const point = await t.history.checkpoint('Here');
    expect(point).toMatchObject({ kind: 'checkpoint', label: 'Here', pinned: true });
    const after = await edit(t, 'a.txt', '4\n', you, 1000);
    expect(after.files[0]).toMatchObject({ plus: 1, minus: 1 });
    expect((await t.history.fileAt(point.id, 'a.txt', 'after')).text).toBe('3\n');
  });

  test("an agent's turn is one open moment that grows and then closes", async () => {
    const t = await open({ 'a.ts': 'export const a = 1;\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Add b', detail: 'Please add b' });
    expect(t.events).toHaveLength(1);
    await t.write('b.ts', 'export function b() {}\n');
    expect(await t.history.record(['b.ts'], agent())).toMatchObject({ open: true, title: 'Add b' });
    t.clock.now += 400_000;
    await t.write('a.ts', 'export const a = 2;\n');
    await t.history.record(['a.ts'], agent());
    const done = await t.history.endTurn('s1');
    expect(done).toMatchObject({ open: false, kind: 'agent-turn', detail: 'Please add b', sessionId: 's1' });
    expect(done?.files.map((f) => [f.path, f.change])).toEqual([
      ['b.ts', 'added'],
      ['a.ts', 'changed'],
    ]);
    expect(done?.files[0]?.symbols).toEqual([{ id: 'b.ts#b', name: 'b', change: 'added' }]);
    expect(t.events.slice(1).map(([kind, m]) => [kind, m.files.length, m.open])).toEqual([
      ['added', 1, true],
      ['updated', 2, true],
      ['updated', 2, false],
    ]);
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Nothing' });
    expect(await t.history.endTurn('s1')).toBeNull();
  });

  test('your edit in the middle of an agent turn stays yours', async () => {
    const t = await open({ 'a.txt': 'a\nb\nc\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Work' });
    await edit(t, 'a.txt', 'A\nb\nc\n', agent());
    const mine = await edit(t, 'a.txt', 'A\nb\nmine\nmore\n');
    await edit(t, 'a.txt', 'A\nB\nmine\nmore\n', agent());
    const turn = (await t.history.endTurn('s1')) as Moment;
    expect(mine.files[0]).toMatchObject({ plus: 2, minus: 1 });
    expect(turn.files).toHaveLength(1);
    expect(turn.files[0]).toMatchObject({ plus: 2, minus: 2, runs: [{ plus: 1 }, { plus: 1 }] });
    expect((await t.history.fileAt(turn.id, 'a.txt', 'before', 1)).text).toBe('A\nb\nmine\nmore\n');
    expect((await t.history.fileAt(turn.id, 'a.txt', 'after', 0)).text).toBe('A\nb\nc\n');
    // Taking out the agent's work leaves yours.
    expect((await t.history.undoOnly(turn.id)).ok).toBe(true);
    expect(await t.read('a.txt')).toBe('a\nb\nmine\nmore\n');
  });

  test('two agents at once each get their own moment', async () => {
    const t = await open({ 'a.txt': '1\n', 'b.txt': '1\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent('s1'), title: 'One' });
    await t.history.beginTurn({ sessionId: 's2', actor: agent('s2'), title: 'Two' });
    await edit(t, 'a.txt', '2\n', agent('s1'));
    await edit(t, 'b.txt', '2\n', agent('s2'));
    await edit(t, 'a.txt', '3\n', agent('s1'));
    const one = await t.history.endTurn('s1');
    const two = await t.history.endTurn('s2');
    expect(one?.files.map((f) => f.path)).toEqual(['a.txt']);
    expect(two?.files.map((f) => f.path)).toEqual(['b.txt']);
  });

  test('a file an agent made and removed again is not listed', async () => {
    const t = await open({ 'a.txt': '1\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Work' });
    await edit(t, 'tmp.txt', 'x', agent());
    await edit(t, 'a.txt', '2\n', agent());
    await edit(t, 'tmp.txt', null, agent());
    expect((await t.history.endTurn('s1'))?.files.map((f) => f.path)).toEqual(['a.txt']);
  });

  test('moves are recognised, one file or a whole folder, in either order', async () => {
    const t = await open({ 'src/a.txt': 'a\n', 'src/b.txt': 'b\n', 'c.txt': 'c\n' });
    await t.folder.move('c.txt', 'd.txt');
    await t.history.record(['c.txt'], you);
    const one = await t.history.record(['d.txt'], you);
    expect(one).toMatchObject({ title: 'Renamed c.txt to d.txt' });
    expect(one?.files).toMatchObject([{ path: 'd.txt', from: 'c.txt', change: 'moved', plus: 0, minus: 0 }]);
    t.clock.now += 100_000;
    await t.folder.move('src', 'lib');
    await t.history.record(['src'], you);
    const folder = await t.history.record(['lib'], you);
    expect(folder?.files.map((f) => [f.from, f.path, f.change])).toEqual([
      ['src/a.txt', 'lib/a.txt', 'moved'],
      ['src/b.txt', 'lib/b.txt', 'moved'],
    ]);
    t.clock.now += 100_000;
    await t.folder.move('d.txt', 'lib/d.txt');
    await t.history.record(['lib/d.txt'], you);
    const late = await t.history.record(['d.txt'], you);
    expect(late?.title).toBe('Moved d.txt to lib');
    await goBack(t.history, folder?.id ?? '', 'before');
    expect(t.folder.paths()).toEqual(['d.txt', 'src/a.txt', 'src/b.txt']);
    // One moved file on its own goes back to its old place too.
    await t.folder.move('src/a.txt', 'src/z.txt');
    t.clock.now += 100_000;
    const moved = await t.history.record(['src/a.txt', 'src/z.txt'], you);
    await goBack(t.history, moved?.id ?? '', 'before', ['src/z.txt']);
    expect(t.folder.paths()).toEqual(['d.txt', 'src/a.txt', 'src/b.txt']);
  });

  test('deleting several files is one moment, and so is a checkout from outside', async () => {
    const t = await open({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' });
    await edit(t, 'a.txt', null);
    await edit(t, 'b.txt', null, you, 10);
    const gone = await edit(t, 'c.txt', null, you, 10);
    expect(gone.title).toBe('Removed a.txt and 2 more files');
    await edit(t, 'a.txt', 'x\n', { kind: 'outside' });
    const out = await edit(t, 'b.txt', 'y\n', { kind: 'outside' }, 50);
    expect(out.files).toHaveLength(2);
  });

  test('binary files, empty files, Windows line endings and odd names', async () => {
    const t = await open({ 'w.txt': 'a\r\nb\r\n' });
    await t.folder.write('pic.png', Uint8Array.of(1, 0, 2));
    await t.write('empty.txt', '');
    await t.write('constructor', 'x\n');
    await t.write('ordner/größe 100%.txt', 'ü\n');
    const paths = ['pic.png', 'empty.txt', 'constructor', 'ordner/größe 100%.txt'];
    const added = await t.history.record(paths, you);
    expect(added?.files.map((f) => [f.path, f.binary, f.plus])).toEqual([
      ['pic.png', true, 0],
      ['empty.txt', false, 0],
      ['constructor', false, 1],
      ['ordner/größe 100%.txt', false, 1],
    ]);
    const crlf = await edit(t, 'w.txt', 'a\r\nB\r\n');
    expect(crlf.files[0]).toMatchObject({ plus: 1, minus: 1 });
    await t.folder.write('pic.png', Uint8Array.of(9, 0, 9, 9));
    await t.history.record(['pic.png'], you);
    await goBack(t.history, crlf.id, 'before');
    expect(await t.read('w.txt')).toBe('a\r\nb\r\n');
    expect(await t.folder.read('pic.png')).toEqual(Uint8Array.of(1, 0, 2));
    await goBack(t.history, added?.id ?? '', 'before');
    expect(t.folder.paths()).toEqual(['w.txt']);
  });

  test('the git folder is never followed', async () => {
    const t = await open({ 'a.txt': '1\n' });
    await t.write('.git/HEAD', 'ref');
    expect(await t.history.record(['.git/HEAD', '.git'], { kind: 'outside' })).toBeNull();
  });

  test('ignored files are left alone, and a file that becomes ignored stays as it is', async () => {
    const { project, folder } = await openMemoryProject({ 'a.txt': '1\n', 'keep.txt': 'k\n' });
    await folder.write('node_modules/x/index.js', toBytes('x'));
    await project.changed([
      { path: 'node_modules/x/index.js', type: 'added', kind: 'file', actor: { kind: 'outside' } },
    ]);
    expect((await project.history.list({})).moments).toHaveLength(1);
  });

  test('names that differ only in letter case, on a disk that treats them as one', async () => {
    const t = await open(
      { 'src/cart.ts': 'one\n' },
      { folder: new WindowsFolder('test', { 'src/cart.ts': 'one\n' }) },
    );
    await t.folder.move('src/cart.ts', 'src/Cart.ts');
    const renamed = (await t.history.record(['src/cart.ts', 'src/Cart.ts'], you)) as Moment;
    expect(renamed.files).toMatchObject([{ change: 'moved', from: 'src/cart.ts', path: 'src/Cart.ts' }]);
    await goBack(t.history, renamed.id, 'before');
    expect(t.folder.paths()).toEqual(['src/cart.ts']);
    expect(await t.read('src/cart.ts')).toBe('one\n');
  });
});

/** Finds files whatever the letter case, like a Windows disk. */
class WindowsFolder extends MemoryFolder {
  private real(path: string) {
    return this.paths().find((p) => p.toLowerCase() === path.toLowerCase()) ?? path;
  }
  override stat(path: string) {
    return super.stat(this.real(path));
  }
  override read(path: string) {
    return super.read(this.real(path));
  }
  override write(path: string, bytes: Uint8Array) {
    return super.write(this.real(path), bytes);
  }
  override remove(path: string) {
    return super.remove(this.real(path));
  }
}

describe('going back', () => {
  test('restores the project and keeps what was there', async () => {
    const t = await open({ 'a.txt': 'one\n' });
    await edit(t, 'a.txt', 'two\n');
    const added = await edit(t, 'b.txt', 'new\n');
    const start = (await all(t.history)).at(-1) as Moment;
    const plan = await t.history.planGoBack({
      momentId: start.id,
      side: 'after',
      scope: { kind: 'project' },
    });
    expect(plan.files).toEqual([
      { path: 'a.txt', action: 'write', plus: 1, minus: 1 },
      { path: 'b.txt', action: 'remove', plus: 0, minus: 1 },
    ]);
    expect(plan.yourLaterEdits.map((e) => e.path)).toEqual(['b.txt', 'a.txt']);
    const went = await t.history.goBack(plan.id);
    expect(went).toMatchObject({ kind: 'went-back', actor: you, target: start.id });
    expect(t.folder.paths()).toEqual(['a.txt']);
    expect(await t.read('a.txt')).toBe('one\n');
    const safety = (await all(t.history)).find((m) => m.kind === 'safety') as Moment;
    expect((await t.history.fileAt(safety.id, 'a.txt', 'after')).text).toBe('two\n');
    // And back again.
    const undone = await goBack(t.history, went.id, 'before');
    expect(undone.moment.title).toBe('Undid going back');
    expect(await t.read('a.txt')).toBe('two\n');
    expect(await t.read('b.txt')).toBe('new\n');
    expect(added.files).toHaveLength(1);
  });

  test('a file the timeline never heard about is saved first', async () => {
    const t = await open({ 'a.txt': 'one\n' });
    const first = await edit(t, 'a.txt', 'two\n');
    await t.write('a.txt', 'unseen\n');
    await t.write('secret.txt', 'unseen too\n');
    const { moment } = await goBack(t.history, first.id, 'before');
    expect(await t.read('a.txt')).toBe('one\n');
    expect(await t.read('secret.txt')).toBeNull();
    await goBack(t.history, moment.id, 'before');
    expect(await t.read('a.txt')).toBe('unseen\n');
    expect(await t.read('secret.txt')).toBe('unseen too\n');
  });

  test('refuses when anything changed since the person looked', async () => {
    const t = await open({ 'a.txt': 'one\n', 'b.txt': 'b\n' });
    const first = await edit(t, 'a.txt', 'two\n');
    const input = { momentId: first.id, side: 'before' as const, scope: { kind: 'project' as const } };
    const plan = await t.history.planGoBack(input);
    await t.write('b.txt', 'changed meanwhile\n');
    await expect(t.history.goBack(plan.id)).rejects.toMatchObject({ code: 'plan-outdated' });
    expect(await t.read('a.txt')).toBe('two\n');
    // A plan is good for one answer.
    await expect(t.history.goBack(plan.id)).rejects.toMatchObject({ code: 'plan-outdated' });
    const again = await t.history.planGoBack(input);
    expect(again.files.map((f) => f.path)).toEqual(['a.txt', 'b.txt']);
    await t.history.goBack(again.id);
    expect(await t.read('b.txt')).toBe('b\n');
  });

  test('a point somebody asked to go back to stays the way they saw it', async () => {
    const t = await open({ 'a.txt': 'one\n', 'b.txt': 'b\n' });
    const seen = await edit(t, 'a.txt', 'two\n');
    await edit(t, 'b.txt', 'bb\n', agent(), 1000);
    const input = { momentId: seen.id, side: 'after', scope: { kind: 'project' } } as const;
    await t.history.planGoBack(input);
    // Saved a moment later, which would otherwise be the same edit as the one gone back to.
    const later = await edit(t, 'a.txt', 'three\n', you, 1000);
    expect(later.id).not.toBe(seen.id);
    await t.history.goBack((await t.history.planGoBack(input)).id);
    expect(await t.read('a.txt')).toBe('two\n');
    expect(await t.read('b.txt')).toBe('b\n');
  });
  test('refuses while an agent is working, unless told otherwise', async () => {
    const t = await open({ 'a.txt': 'one\n' });
    const first = await edit(t, 'a.txt', 'two\n');
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Work' });
    const plan = await t.history.planGoBack({
      momentId: first.id,
      side: 'before',
      scope: { kind: 'project' },
    });
    await expect(t.history.goBack(plan.id)).rejects.toMatchObject({
      code: 'agent-working',
      message: expect.stringContaining('Ada'),
    });
    await expect(t.history.undoOnly(first.id)).rejects.toMatchObject({ code: 'agent-working' });
    await t.history.goBack(plan.id, { evenIfAgentsWork: true });
    expect(await t.read('a.txt')).toBe('one\n');
  });

  test('only some files', async () => {
    const t = await open({ 'a.txt': '1\n', 'b.txt': '1\n' });
    await edit(t, 'a.txt', '2\n');
    const second = await edit(t, 'b.txt', '2\n');
    const start = (await all(t.history)).at(-1) as Moment;
    const { plan, moment } = await goBack(t.history, start.id, 'after', ['b.txt']);
    expect(plan.yourLaterEdits.map((e) => e.momentId)).toEqual([second.id]);
    expect(moment.title).toBe('Brought back b.txt from "Opened the project"');
    expect([await t.read('a.txt'), await t.read('b.txt')]).toEqual(['2\n', '1\n']);
  });

  test('only one function, comment and all', async () => {
    const before = [
      "import { x } from './x';",
      '',
      '/** Adds. */',
      'export function add(a: number, b: number) {',
      '  return a + b;',
      '}',
      '',
      'export function other() {',
      '  return 1;',
      '}',
      '',
    ];
    const t = await open({ 'm.ts': before.join('\n') });
    const after = before.map((l) => l.replace('a + b', 'a + b + 1').replace('Adds.', 'Adds and one.'));
    const change = await edit(t, 'm.ts', after.join('\n'));
    const mine = after.map((l) => l.replace('return 1', 'return 2')).join('\r\n');
    const later = await edit(t, 'm.ts', mine);
    const scope = { kind: 'symbol' as const, symbolId: 'm.ts#add' };
    const plan = await t.history.planGoBack({ momentId: change.id, side: 'before', scope });
    expect(plan.files).toEqual([{ path: 'm.ts', action: 'write', plus: 2, minus: 2 }]);
    expect(plan.yourLaterEdits.map((e) => e.momentId)).toEqual([change.id]);
    const went = await t.history.goBack(plan.id);
    expect(went.title).toBe('Brought back add from "Changed m.ts"');
    expect(await t.read('m.ts')).toBe(before.map((l) => l.replace('return 1', 'return 2')).join('\r\n'));

    // Reasons it can't be done.
    const ask = (symbolId: string, momentId: string, side: 'before' | 'after') =>
      t.history.planGoBack({ momentId, side, scope: { kind: 'symbol', symbolId } });
    await edit(t, 'm.ts', 'export function other() {}\n');
    await expect(ask('m.ts#add', change.id, 'before')).rejects.toMatchObject({
      code: 'cant-go-back',
      message: "add isn't in today's file anymore, so there's no place to put it.",
    });
    const fresh = await edit(t, 'm.ts', 'export function other() {}\nexport function fresh() {}\n');
    await expect(ask('m.ts#fresh', later.id, 'before')).rejects.toMatchObject({ code: 'cant-go-back' });
    await expect(ask('gone.ts#x', fresh.id, 'before')).rejects.toMatchObject({ code: 'cant-go-back' });
  });

  test('big files are listed but never overwritten or removed', async () => {
    const t = await open({ 'a.txt': '1\n' }, { settings: { maxFileMb: 0.0001 } });
    const big = await edit(t, 'big.bin', 'x'.repeat(400));
    expect(big.files).toMatchObject([{ path: 'big.bin', change: 'added', after: null, notKept: true }]);
    expect(await t.history.record(['big.bin'], you)).toBeNull();
    await edit(t, 'a.txt', '2\n');
    const { plan } = await goBack(t.history, big.id, 'before');
    expect(plan.skipped).toMatchObject([{ path: 'big.bin' }]);
    expect(await t.read('big.bin')).toBe('x'.repeat(400));
    expect(await t.read('a.txt')).toBe('1\n');
  });

  test('a file where a folder was, and the other way round', async () => {
    const t = await open({ 'x/one.txt': '1\n', y: 'file\n' });
    await t.folder.remove('x');
    await t.write('x', 'now a file\n');
    await t.folder.remove('y');
    await t.write('y/two.txt', 'now a folder\n');
    const swap = (await t.history.record(['x', 'x/one.txt', 'y', 'y/two.txt'], you)) as Moment;
    await goBack(t.history, swap.id, 'before');
    expect(t.folder.paths()).toEqual(['x/one.txt', 'y']);
    await goBack(t.history, swap.id, 'after');
    expect(t.folder.paths()).toEqual(['x', 'y/two.txt']);
    expect(await t.read('y/two.txt')).toBe('now a folder\n');
  });

  test('the rest of the app hears about it, and nothing is recorded twice', async () => {
    const { project } = await openMemoryProject({ 'a.txt': 'one\n' });
    const save = async (text: string) => {
      const { hash } = await project.files.read('a.txt');
      expect((await project.files.save({ path: 'a.txt', text, baseHash: hash })).ok).toBe(true);
    };
    await save('two\n');
    await save('three\n');
    const start = (await all(project.history)).at(-1) as Moment;
    await goBack(project.history, start.id);
    expect((await project.files.read('a.txt')).text).toBe('one\n');
    expect((await all(project.history)).map((m) => m.kind)).toEqual(['went-back', 'safety', 'edit', 'start']);
  });
});

test('hundreds of files at once never hold up everyone else for long', { timeout: 60_000 }, async () => {
  const paths = Array.from({ length: 200 }, (_, i) => `f${i}.txt`);
  const text = (word: string) => Array.from({ length: 240 }, (_, i) => `${word} ${i}\n`).join('');
  const t = await open(Object.fromEntries(paths.map((path) => [path, `${path}\n${text('old')}`])));
  for (const path of paths) await t.write(path, `${path}\n${text('new')}`);
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 5);
  await t.history.record(paths, you);
  const start = (await all(t.history)).at(-1) as Moment;
  await goBack(t.history, start.id);
  clearInterval(beat);
  expect(longest).toBeLessThan(300);
});

test('leaves no empty folders behind, and none that hold anything else', async () => {
  const t = await open({ 'a.txt': '1\n', 'kept/b.txt': '1\n' });
  const start = await newest(t.history);
  for (const path of ['new/deep/x.txt', 'new/y.txt', 'kept/z.txt']) await t.write(path, 'x\n');
  await t.history.record(['new/deep/x.txt', 'new/y.txt', 'kept/z.txt'], you);
  const { moment } = await goBack(t.history, start.id);
  expect((await t.folder.list('')).map((item) => item.name).sort()).toEqual(['a.txt', 'kept']);
  await goBack(t.history, moment.id, 'before');
  expect(t.folder.paths()).toEqual(['a.txt', 'kept/b.txt', 'kept/z.txt', 'new/deep/x.txt', 'new/y.txt']);
});

test('a folder in the way that holds something stays exactly as it is, empty folders in it too', async () => {
  const { project, folder } = await openMemoryProject({ '.gitignore': '*.key\n', spot: 'a file\n' });
  const start = await newest(project.history);
  await folder.remove('spot');
  await project.history.record(['spot'], you);
  await folder.makeFolder('spot/aa');
  await folder.write('spot/bb/my.key', toBytes('secret\n'));
  // In order of name, like a disk does it.
  const list = folder.list.bind(folder);
  folder.list = async (path) => (await list(path)).sort((a, b) => a.name.localeCompare(b.name));
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
  await expect(goBack(project.history, start.id)).rejects.toMatchObject({ code: 'write-failed' });
  expect((await folder.list('spot')).map((item) => item.name)).toEqual(['aa', 'bb']);
});

describe('taking out one change', () => {
  const base = 'a\nb\nc\nd\ne\nf\ng\nh\n';
  test('keeps everything after it', async () => {
    const t = await open({ 'a.txt': base });
    const change = await edit(t, 'a.txt', base.replace('b\n', 'B\n'));
    await edit(t, 'a.txt', base.replace('b\n', 'B\n').replace('g\n', 'G\nG2\n'));
    const result = await t.history.undoOnly(change.id);
    expect(result).toMatchObject({
      ok: true,
      moment: { undid: change.id, title: 'Took out "Changed a.txt"' },
    });
    expect(await t.read('a.txt')).toBe(base.replace('g\n', 'G\nG2\n'));
  });
  test('says no without touching anything when the same lines changed since', async () => {
    const t = await open({ 'a.txt': base, 'b.txt': '1\n' });
    await t.write('b.txt', '2\n');
    await t.write('a.txt', base.replace('b\n', 'B\n'));
    const change = (await t.history.record(['a.txt', 'b.txt'], { kind: 'outside' })) as Moment;
    await edit(t, 'a.txt', base.replace('b\n', 'BB\n'));
    const count = (await all(t.history)).length;
    expect(await t.history.undoOnly(change.id)).toEqual({
      ok: false,
      conflicts: [{ path: 'a.txt', reason: 'The same lines have been changed since.' }],
    });
    expect(await t.read('b.txt')).toBe('2\n');
    expect((await all(t.history)).length).toBe(count);
    expect((await t.history.undoOnly(change.id, ['b.txt'])).ok).toBe(true);
    expect(await t.read('b.txt')).toBe('1\n');
    expect((await t.history.undoOnly(change.id, ['b.txt'])).ok).toBe(false);
  });
  test('keeps every letter of a file in an old encoding, and the invisible mark', async () => {
    const latin = (text: string) => Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
    const marked = (text: string) => toBytes(`\ufeff${text}`);
    const t = await open({});
    for (const [path, write] of [
      ['latin.txt', latin],
      ['marked.txt', marked],
    ] as const) {
      const change = async (text: string) => {
        t.clock.now += 200_000;
        await t.folder.write(path, write(text));
        return (await t.history.record([path], you)) as Moment;
      };
      await change(`caf\u00e9\r\n${base}`);
      const middle = await change(`caf\u00e9\r\n${base.replace('b\n', 'B\n')}`);
      await change(`caf\u00e9\r\n${base.replace('b\n', 'B\n')}na\u00efve\r\n`);
      expect((await t.history.fileAt(middle.id, path, 'after')).text).toContain('caf\u00e9');
      expect((await t.history.undoOnly(middle.id)).ok).toBe(true);
      expect(await t.folder.read(path)).toEqual(write(`caf\u00e9\r\n${base}na\u00efve\r\n`));
    }
  });
  test('added, removed and moved files', async () => {
    const t = await open({ 'a.txt': 'a\nb\nc\nd\n' });
    const added = await edit(t, 'n.txt', 'n\n');
    const removed = await edit(t, 'a.txt', null);
    expect((await t.history.undoOnly(removed.id)).ok).toBe(true);
    expect(await t.read('a.txt')).toBe('a\nb\nc\nd\n');
    await edit(t, 'n.txt', 'more\n');
    expect(await t.history.undoOnly(added.id)).toMatchObject({ ok: false });
    await t.folder.move('a.txt', 'z.txt');
    t.clock.now += 100_000;
    const moved = (await t.history.record(['a.txt', 'z.txt'], you)) as Moment;
    await edit(t, 'z.txt', 'a\nb\nc\nD\n');
    expect((await t.history.undoOnly(moved.id)).ok).toBe(true);
    expect(await t.read('a.txt')).toBe('a\nb\nc\nD\n');
    expect(await t.read('z.txt')).toBeNull();
  });
  test('works across a change of line endings', async () => {
    const t = await open({ 'a.txt': base });
    const change = await edit(t, 'a.txt', base.replace('b\n', 'B\n'));
    await edit(t, 'a.txt', base.replace('b\n', 'B\n').replaceAll('\n', '\r\n'));
    expect((await t.history.undoOnly(change.id)).ok).toBe(true);
    expect(await t.read('a.txt')).toBe(base.replaceAll('\n', '\r\n'));
  });
});

describe('stopped in the middle of going back', () => {
  /** Starts going back to the first day, and then the power goes out before `path` was written. */
  const cutOff = async (path: string) => {
    const t = await open({ 'a.txt': '1\n', 'b.txt': '1\n', 'c.txt': '1\n' });
    for (const name of ['a.txt', 'b.txt', 'c.txt']) await t.write(name, '2\n');
    await t.history.record(['a.txt', 'b.txt', 'c.txt'], you);
    const start = (await all(t.history)).at(-1) as Moment;
    const plan = await t.history.planGoBack({
      momentId: start.id,
      side: 'after',
      scope: { kind: 'project' },
    });
    const write = t.folder.write.bind(t.folder);
    const reached = new Promise<void>((resolve) => {
      t.folder.write = (at, bytes, over) => {
        if (at !== path) return write(at, bytes, over);
        resolve();
        return new Promise(() => {});
      };
    });
    await Promise.race([reached, t.history.goBack(plan.id)]);
    await vi.waitFor(async () => expect(await t.read('a.txt')).toBe('1\n'));
    t.folder.write = write;
    return t;
  };
  test('says so, and can be undone', async () => {
    const t = await cutOff('b.txt');
    expect([await t.read('a.txt'), await t.read('b.txt')]).toEqual(['1\n', '2\n']);
    await t.write('c.txt', 'somebody else, while the app was closed\n');
    const history = await t.reopen();
    const [other, went, safety] = await all(history);
    expect(went).toMatchObject({ kind: 'went-back', halfway: true, title: 'Going back stopped halfway' });
    expect(went?.files.map((f) => f.path)).toEqual(['a.txt']);
    expect(other).toMatchObject({ kind: 'outside', files: [{ path: 'c.txt' }] });
    expect(safety?.kind).toBe('safety');
    await goBack(history, went?.id ?? '', 'before');
    expect([await t.read('a.txt'), await t.read('b.txt'), await t.read('c.txt')]).toEqual([
      '2\n',
      '2\n',
      '2\n',
    ]);
    // It's only said once.
    const again = await t.reopen();
    expect((await all(again)).filter((m) => m.halfway)).toHaveLength(1);
  });
  test('says nothing when it had not begun, or had just ended', async () => {
    const t = await cutOff('nothing.txt');
    const history = await t.reopen();
    expect((await all(history)).filter((m) => m.halfway)).toEqual([]);
    expect((await newest(history)).title).toBe('Went back to "Opened the project"');
  });
});

test('a file nobody could read on the first day is not taken for a new one', async () => {
  const folder = new MemoryFolder('test', { 'a.txt': '1\n', 'shop.db': 'rows\n' });
  const read = folder.read.bind(folder);
  folder.read = async (path) => {
    if (path === 'shop.db') throw new Error('EBUSY');
    return read(path);
  };
  const t = await open({}, { folder });
  folder.read = read;
  await edit(t, 'a.txt', '2\n');
  await edit(t, 'shop.db', 'more rows\n', { kind: 'outside' });
  for (const history of [t.history, await t.reopen()]) {
    const start = (await all(history)).at(-1) as Moment;
    const { plan } = await goBack(history, start.id);
    expect(plan.files.map((f) => f.path)).toEqual(['a.txt']);
    expect(plan.skipped).toEqual([
      { path: 'shop.db', reason: "It couldn't be read back then, so there's no copy of it." },
    ]);
    expect(await t.read('shop.db')).toBe('more rows\n');
    await edit(t, 'a.txt', '3\n');
  }
});

describe('after closing and opening again', () => {
  test('the order stays right when the clock was set back in between', async () => {
    const t = await open({ 'a.txt': '1\n' });
    await edit(t, 'a.txt', '2\n');
    const yesterday = await edit(t, 'a.txt', '3\n');
    await t.history.stop();
    t.clock.now -= 5 * 3_600_000;
    for (const text of ['4\n', '5\n']) {
      const history = await t.reopen();
      t.clock.now += 1000;
      await t.write('a.txt', text);
      await history.record(['a.txt'], you);
      await history.stop();
      t.clock.now += 600_000;
    }
    const history = await t.reopen();
    const texts = await Promise.all(
      (await all(history)).map(async (m) => (await history.fileAt(m.id, 'a.txt', 'after')).text),
    );
    expect(texts).toEqual(['5\n', '4\n', '3\n', '2\n', '1\n']);
    await goBack(history, yesterday.id);
    expect(await t.read('a.txt')).toBe('3\n');
  });
  test('everything is still there, and changes made meanwhile are one moment', async () => {
    const t = await open({ 'a.txt': '1\n', 'b.txt': '1\n', 'c.txt': '1\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Work', detail: 'All of it' });
    await edit(t, 'a.txt', '2\n', agent());
    await edit(t, 'a.txt', '3\n');
    await edit(t, 'a.txt', '4\n', agent());
    await t.history.endTurn('s1');
    const point = await t.history.checkpoint('Good');
    await t.history.pin(point.id, false, 'Better');
    const before = await all(t.history);
    await t.history.stop();
    await t.write('b.txt', '2\n');
    await t.folder.remove('c.txt');
    const history = await t.reopen();
    const [outside, ...rest] = await all(history);
    expect(rest).toEqual(before);
    expect(outside).toMatchObject({
      kind: 'outside',
      actor: { kind: 'outside' },
      title: 'Changed while Blueprint was closed',
      files: [{ path: 'b.txt' }, { path: 'c.txt', change: 'removed' }],
    });
    await goBack(history, before.at(-1)?.id ?? '');
    expect([await t.read('a.txt'), await t.read('b.txt'), await t.read('c.txt')]).toEqual([
      '1\n',
      '1\n',
      '1\n',
    ]);
  });

  test('a turn that was cut off by a crash is closed', async () => {
    const t = await open({ 'a.txt': '1\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Work' });
    await edit(t, 'a.txt', '2\n', agent());
    const history = await t.reopen();
    expect(await newest(history)).toMatchObject({ title: 'Work', open: false, files: [{ path: 'a.txt' }] });
  });

  test('only files that may have changed are read', async () => {
    const files = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}.txt`, `${i}\n`]));
    const t = await open(files);
    await new Promise((r) => setTimeout(r, 2100));
    await t.history.stop();
    // The first look was too soon after the files were written to trust their times.
    await (await t.reopen()).stop();
    await t.write('f7.txt', 'changed\n');
    const reads: string[] = [];
    const { read } = t.folder;
    t.folder.read = (path) => {
      reads.push(path);
      return read.call(t.folder, path);
    };
    expect((await newest(await t.reopen())).files.map((f) => f.path)).toEqual(['f7.txt']);
    expect(reads).toEqual(['f7.txt']);
  });
});

describe('comparing', () => {
  test('two moments, with everything in between as one change', async () => {
    const t = await open({ 'a.txt': '1\n', 'b.txt': '1\n', 'c.txt': 'c\n' });
    const one = await edit(t, 'a.txt', '2\n');
    await edit(t, 'b.txt', '2\n');
    await edit(t, 'b.txt', '1\n');
    await edit(t, 'n.txt', 'n\n');
    await t.folder.move('c.txt', 'd.txt');
    t.clock.now += 100_000;
    await t.history.record(['c.txt', 'd.txt'], you);
    const two = await edit(t, 'a.txt', '3\n4\n');
    const files = await t.history.compare(one.id, two.id);
    expect(files.map((f) => [f.path, f.change, f.plus, f.minus])).toEqual([
      ['a.txt', 'changed', 2, 1],
      ['d.txt', 'moved', 0, 0],
      ['n.txt', 'added', 1, 0],
    ]);
    expect(await t.history.compare(two.id, two.id)).toEqual([]);
  });
});

describe('finding', () => {
  test('filters, pages and text', async () => {
    const t = await open({ 'src/a.ts': 'export function one() {}\n', 'b.txt': '1\n' });
    await edit(t, 'src/a.ts', 'export function one() { return 1; }\n');
    await t.history.beginTurn({
      sessionId: 's1',
      actor: agent(),
      title: 'Add two',
      detail: 'the second thing',
    });
    await edit(t, 'src/a.ts', 'export function one() { return 1; }\nexport function two() {}\n', agent());
    await t.history.endTurn('s1');
    await edit(t, 'b.txt', '2\n', { kind: 'outside' });
    await t.history.checkpoint('Release');
    const titles = async (filter: Parameters<HistoryService['list']>[0]['filter']) =>
      (await t.history.list({ filter })).moments.map((m) => m.title);
    expect(await titles({ actor: 'you' })).toEqual(['Release', 'Changed a.ts']);
    expect(await titles({ actor: 'agents' })).toEqual(['Add two']);
    expect(await titles({ actor: { agentId: 'a_s1' } })).toEqual(['Add two']);
    expect(await titles({ actor: { agentId: 'nobody' } })).toEqual([]);
    expect(await titles({ actor: 'outside' })).toEqual(['Changed b.txt']);
    expect(await titles({ symbolId: 'src/a.ts#one' })).toEqual(['Changed a.ts']);
    expect(await titles({ path: 'src/a.ts' })).toEqual(['Add two', 'Changed a.ts']);
    expect(await titles({ pinnedOnly: true })).toEqual(['Release']);
    expect(await titles({ text: 'SECOND' })).toEqual(['Add two']);
    const first = await t.history.list({ limit: 2 });
    expect([first.moments.length, first.more]).toEqual([2, true]);
    const rest = await t.history.list({ limit: 9, before: first.moments.at(-1)?.seq });
    expect([rest.moments.length, rest.more]).toEqual([3, false]);
  });
});

test('knows after which points the project was like it is now', async () => {
  const t = await open({ 'a.txt': 'one\n' });
  const like = async () => {
    const ids = await t.history.likeNow();
    return (await all(t.history)).filter((m) => ids.includes(m.id)).map((m) => m.title);
  };
  expect(await like()).toEqual(['Opened the project']);
  await edit(t, 'a.txt', 'two\n', { kind: 'outside' });
  await t.history.checkpoint('Two');
  expect(await like()).toEqual(['Two', 'Changed a.txt']);
  await edit(t, 'b.txt', 'new\n');
  expect(await like()).toEqual(['Added b.txt']);
  const start = (await all(t.history)).at(-1) as Moment;
  await goBack(t.history, start.id);
  expect(await like()).toEqual(['Went back to "Opened the project"', 'Opened the project']);
});

test('says how far going back is, and always that it is over', async () => {
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}.txt`, 'one\n']));
  let now = Date.now();
  const t = await open(files, { now: () => (now += 20) });
  for (const path of Object.keys(files)) await t.write(path, 'two\n');
  await t.history.record(Object.keys(files), { kind: 'outside' });
  const heard: Array<{ done: number; total: number } | null> = [];
  t.emitter.on('history:going', (going) => heard.push(going));
  const start = (await all(t.history)).at(-1) as Moment;
  await goBack(t.history, start.id);
  expect(heard.at(-1)).toBeNull();
  const counts = heard.flatMap((going) => (going ? [going.done] : []));
  expect(counts.length).toBeGreaterThan(3);
  expect(counts).toEqual([...counts].sort((a, b) => a - b));
  expect(counts.at(-1)).toBeLessThanOrEqual(40);
  heard.length = 0;
  await expect(t.history.goBack('no such plan')).rejects.toMatchObject({ code: 'plan-outdated' });
  expect(heard).toEqual([null]);
});

describe('another program changing files on the person’s word', () => {
  test('keeps what nobody had noted yet, and says in one point what it did', async () => {
    const t = await open({ 'a.ts': 'one\n', 'b.ts': 'b\n' });
    await t.write('a.ts', 'mine\n');
    const { moment, before } = await t.history.carry(
      { title: 'Switched to branch menu', through: 'git', keep: { title: 'Before it' } },
      async () => {
        await t.write('a.ts', 'theirs\n');
        await t.folder.remove('b.ts');
      },
    );
    expect(moment).toMatchObject({ title: 'Switched to branch menu', through: 'git', actor: you });
    await goBack(t.history, before?.id as string);
    expect([await t.read('a.ts'), await t.read('b.ts')]).toEqual(['mine\n', 'b\n']);
    // A save right after it is work of its own.
    await t.write('a.ts', 'more\n');
    await t.history.record(['a.ts'], you);
    expect(await newest(t.history)).not.toMatchObject({ through: 'git' });
  });
  test('says what happened when it stopped halfway, so that can be undone too', async () => {
    const t = await open({ 'a.ts': 'one\n', 'b.ts': 'b\n' });
    const work = t.history.carry({ title: 'Merged', through: 'git' }, async () => {
      await t.write('a.ts', 'half\n');
      throw new Error('the power went');
    });
    await expect(work).rejects.toThrow('the power went');
    const last = await newest(t.history);
    expect(last).toMatchObject({ through: 'git', actor: you });
    expect(last.title).not.toBe('Merged');
    await goBack(t.history, last.id, 'before');
    expect(await t.read('a.ts')).toBe('one\n');
  });
  test('waits for no agent’s turn: it is refused while one works', async () => {
    const t = await open({ 'a.ts': 'one\n' });
    await t.history.beginTurn({ sessionId: 's1', actor: agent(), title: 'Work' });
    const work = vi.fn(async () => {});
    await expect(t.history.carry({ title: 'x', through: 'git' }, work)).rejects.toMatchObject({
      code: 'agent-working',
    });
    expect(work).not.toHaveBeenCalled();
  });
});

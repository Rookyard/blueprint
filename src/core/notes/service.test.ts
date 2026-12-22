import { afterEach, expect, test, vi } from 'vitest';
import type { Actor, ApiEvents, Moment, Note } from '../../shared';
import { toBytes, toText } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { openMemoryProject } from '../testing/project';
import { NotesBench } from './testing';

const claude: Actor = { kind: 'agent', agentId: 'a1', sessionId: 's1', name: 'Claude Code' };
const total = `export function total(items) {
  let sum = 0;
  for (const item of items) sum += item.price * item.count;
  return round(sum);
}
`;
const round = `function round(n) {
  const cents = Math.round(n * 100);
  return cents / 100;
}
`;
const inApp = 'notes.json';
const inProject = '.blueprint/notes.json';
const about = (name: string, path = 'cart.ts') => ({
  path,
  symbolId: `${path}#${name}`,
  title: `On ${name}`,
});
const only = async (bench: NotesBench): Promise<Note> => {
  const list = await bench.notes.list();
  expect(list).toHaveLength(1);
  return list[0] as Note;
};
/** The same folders opened again, as after a restart. */
const reopen = async (bench: NotesBench) => {
  await bench.notes.stop();
  const next = new NotesBench(bench.folder, bench.data, bench.keepIn);
  await next.start();
  return next;
};
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('notes are there after a restart, with everything in them', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  const note = await bench.notes.add(
    { ...about('total'), kind: 'careful', body: 'Prices are in cents.' },
    claude,
  );
  const next = await reopen(bench);
  expect(await only(next)).toEqual(note);
  expect(note).toMatchObject({ state: 'fresh', kind: 'careful', author: claude, symbolName: 'total' });
});

test('an edit makes a note older, and undoing the edit makes it fresh again', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add(about('total'));
  await bench.write({ 'cart.ts': total.replace('sum = 0', 'sum = 5') });
  expect((await only(bench)).state).toBe('older');
  await bench.write({ 'cart.ts': `// moved down\n\n${total}` });
  expect((await only(bench)).state).toBe('fresh');
});

test('a note goes along when its function gets a new name', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  await bench.notes.add(about('total'));
  await bench.write({ 'cart.ts': total.replaceAll('total', 'sumUp') + round });
  expect(await only(bench)).toMatchObject({ symbolId: 'cart.ts#sumUp', state: 'fresh' });
});

test('a new name and an edit at once: it goes along and says that the code changed', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  await bench.notes.add(about('total'));
  const next = total.replaceAll('total', 'sumUp').replace('sum = 0', 'sum = shipping');
  await bench.write({ 'cart.ts': next + round });
  expect(await only(bench)).toMatchObject({ symbolId: 'cart.ts#sumUp', state: 'older' });
});

test('a note goes along to another file, in whichever order the files are written', async () => {
  for (const order of [
    ['money.ts', 'cart.ts'],
    ['cart.ts', 'money.ts'],
  ]) {
    const bench = await NotesBench.open({ 'cart.ts': total + round });
    await bench.notes.add(about('round'));
    const next: Record<string, string> = { 'money.ts': `export ${round}`, 'cart.ts': total };
    for (const path of order) await bench.write({ [path]: next[path] ?? '' });
    expect(await only(bench)).toMatchObject({ path: 'money.ts', symbolId: 'money.ts#round', state: 'fresh' });
  }
});

test('two functions renamed in one go keep their own notes', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  await bench.notes.add(about('total'));
  await bench.notes.add(about('round'));
  await bench.write({
    'cart.ts': round.replace('round(n)', 'toCents(n)') + total.replace('total(', 'sumUp('),
  });
  const where = Object.fromEntries((await bench.notes.list()).map((n) => [n.title, n.symbolId]));
  expect(where).toEqual({ 'On total': 'cart.ts#sumUp', 'On round': 'cart.ts#toCents' });
});

test('a whole folder renamed takes its notes along, the ones about files too', async () => {
  const bench = await NotesBench.open({ 'lib/cart.ts': total, 'lib/readme.md': 'About carts' });
  await bench.notes.add(about('total', 'lib/cart.ts'));
  await bench.notes.add({ path: 'lib/cart.ts', title: 'The file' });
  await bench.notes.add({ path: 'lib/readme.md', title: 'The readme' });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await bench.write({
    'lib/cart.ts': null,
    'lib/readme.md': null,
    'shop/cart.ts': total,
    'shop/readme.md': 'About carts',
  });
  await vi.advanceTimersByTimeAsync(400);
  const paths = (await bench.notes.list()).map((n) => [n.title, n.path, n.state]);
  expect(paths).toEqual([
    ['On total', 'shop/cart.ts', 'fresh'],
    ['The file', 'shop/cart.ts', 'fresh'],
    ['The readme', 'shop/readme.md', 'fresh'],
  ]);
});

test('a function that is gone leaves a lost note, which comes back with the function', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  await bench.notes.add(about('round'));
  await bench.write({ 'cart.ts': total });
  expect(await only(bench)).toMatchObject({ state: 'lost', symbolId: 'cart.ts#round' });
  const next = await reopen(bench);
  expect((await only(next)).state).toBe('lost');
  await next.write({ 'cart.ts': total + round });
  expect((await only(next)).state).toBe('fresh');
});

test('a lost note is not handed to some other function', async () => {
  const save = 'function save(key) {\n  localStorage.setItem(key, JSON.stringify(state));\n}\n';
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  await bench.notes.add(about('round'));
  await bench.write({ 'cart.ts': total + save });
  expect((await only(bench)).state).toBe('lost');
  const tiny = await NotesBench.open({
    'a.ts': 'function a() { return 1 }\n',
    'b.ts': 'function b() { return 1 }\n',
  });
  await tiny.notes.add(about('a', 'a.ts'));
  await tiny.write({ 'a.ts': 'const x = 1;\n' });
  expect((await only(tiny)).state).toBe('lost');
});

test('a function renamed while the app was closed is found when it opens again', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  await bench.notes.add(about('total'));
  await bench.notes.stop();
  await bench.folder.write('cart.ts', toBytes(total.replaceAll('total', 'sumUp') + round));
  const next = new NotesBench(bench.folder, bench.data);
  await next.start();
  expect(await only(next)).toMatchObject({ symbolId: 'cart.ts#sumUp', state: 'fresh' });
});

test('a lost note can be attached somewhere else by hand', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total + round });
  const note = await bench.notes.add(about('round'));
  await bench.write({ 'cart.ts': total });
  const placed = await bench.notes.edit(note.id, { symbolId: 'cart.ts#total' });
  expect(placed).toMatchObject({
    state: 'fresh',
    symbolId: 'cart.ts#total',
    symbolName: 'total',
    updatedAt: note.updatedAt,
  });
  await bench.write({ 'cart.ts': total.replace('sum = 0', 'sum = 9') });
  expect((await only(bench)).state).toBe('older');
  expect((await bench.notes.edit(note.id, { body: 'Looked at it again.' })).state).toBe('fresh');
});

test('an agent may write a note before the blueprint knows the function', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  const note = await bench.notes.add(about('round'), claude);
  expect(note.state).toBe('fresh');
  await bench.write({ 'cart.ts': total + round });
  await bench.write({ 'cart.ts': total + round.replace('100', '1000') });
  expect((await only(bench)).state).toBe('older');

  const nearly = await NotesBench.open({ 'cart.ts': total });
  await nearly.notes.add(about('Money.round'), claude);
  await nearly.write({ 'cart.ts': total + round });
  expect((await only(nearly)).symbolId).toBe('cart.ts#round');

  vi.useFakeTimers();
  const other = await NotesBench.open({ 'cart.ts': total });
  await other.notes.add(about('neverThere'), claude);
  await vi.advanceTimersByTimeAsync(25_000);
  expect((await only(other)).state).toBe('lost');
});

test('sloppy names from agents still land in the right place', async () => {
  const bench = await NotesBench.open({ 'src/cart.ts': total + round });
  const place = async (path: string, symbolId?: string) => {
    const note = await bench.notes.add({ path, symbolId, title: `${path} ${symbolId}` }, claude);
    return note.symbolId ?? note.path;
  };
  expect(await place('.\\src\\cart.ts', 'round')).toBe('src/cart.ts#round');
  expect(await place('src/Cart.ts', 'src/Cart.ts#round(n)')).toBe('src/cart.ts#round');
  expect(await place('cart.ts', 'Money.round')).toBe('src/cart.ts#round');
  expect(await place('src/cart.ts')).toBe('src/cart.ts');
  await expect(place('../secrets.txt')).rejects.toMatchObject({ code: 'outside-project' });
  await expect(bench.notes.add({ path: 'src/cart.ts', title: '  ' })).rejects.toMatchObject({
    code: 'note-empty',
  });
});

test('a note without a title takes its first words as one', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  const add = async (title: string, body?: string) => {
    const note = await bench.notes.add({ path: 'cart.ts', title, body });
    return [note.title, note.body];
  };
  expect(await add('', 'Prices are in cents.')).toEqual(['Prices are in cents.', '']);
  expect(await add('', '## Prices\n\nThey are in cents.')).toEqual(['Prices', 'They are in cents.']);
  const story = 'word '.repeat(60).trim();
  const [title, body] = await add(story);
  expect(title?.length).toBeLessThan(90);
  expect(body).toBe(story);
});

test('an agent that says the same thing twice leaves one note', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add({ ...about('total'), body: 'First.' }, claude);
  await bench.notes.add({ ...about('total'), body: 'Better.' }, claude);
  expect((await only(bench)).body).toBe('Better.');
  await bench.notes.add(about('total'));
  await bench.notes.add(about('total'));
  expect(await bench.notes.list()).toHaveLength(3);
});

test('removing can be undone, and stays done after a restart', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  const note = await bench.notes.add(about('total'));
  await bench.notes.remove(note.id);
  expect(await bench.notes.list()).toEqual([]);
  expect(await bench.notes.restore(note.id)).toEqual(note);
  await bench.notes.remove(note.id);
  expect(await (await reopen(bench)).notes.list()).toEqual([]);
});

test('replies are kept under their note and leave the rest alone', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  const note = await bench.notes.add(about('total'), claude);
  await bench.notes.reply(note.id, ' Why not in the shop? ');
  await bench.notes.reply(note.id, 'It has no prices.', claude);
  await expect(bench.notes.reply(note.id, ' ')).rejects.toMatchObject({ code: 'note-empty' });
  const { replies, ...rest } = await only(await reopen(bench));
  expect(replies?.map((r) => [r.body, r.author.kind])).toEqual([
    ['Why not in the shop?', 'you'],
    ['It has no prices.', 'agent'],
  ]);
  expect(rest).toEqual(note);
});

test('two writers never lose a note, whoever writes last', async () => {
  const folder = new MemoryFolder('project', { 'cart.ts': total });
  const data = new MemoryFolder('data');
  const one = new NotesBench(folder, data);
  const two = new NotesBench(folder, data);
  await one.start();
  await two.start();
  await Promise.all([
    ...[1, 2, 3, 4, 5].map((n) => one.notes.add({ ...about('total'), title: `one ${n}` })),
    ...[1, 2, 3, 4, 5].map((n) => two.notes.add({ ...about('total'), title: `two ${n}` })),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 900));
  const saved = JSON.parse(toText((await data.read(inApp)) ?? new Uint8Array()));
  expect(saved.notes).toHaveLength(10);
});

test('a slow second writer that overwrites the file is noticed and repaired', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add({ ...about('total'), title: 'before' });
  const old = (await bench.data.read(inApp)) ?? new Uint8Array();
  await bench.notes.add({ ...about('total'), title: 'after' });
  await bench.data.write(inApp, old);
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(toText((await bench.data.read(inApp)) ?? new Uint8Array())).toContain('"after"');
});

test('a damaged file is kept aside and the notes come back from the copy', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add({ ...about('total'), title: 'one' });
  await bench.notes.add({ ...about('total'), title: 'two' });
  await bench.notes.stop();
  const text = toText((await bench.data.read(inApp)) ?? new Uint8Array());
  await bench.data.write(inApp, toBytes(text.slice(0, text.length / 2)));
  const next = new NotesBench(bench.folder, bench.data);
  await next.start();
  expect((await next.notes.list()).map((n) => n.title)).toEqual(['one', 'two']);
  expect(bench.data.paths().some((p) => p.startsWith('notes.damaged-'))).toBe(true);
});

test('when saving fails the note is not half there, and trying again works', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  const first = await bench.notes.add(about('total'));
  const write = vi.spyOn(bench.data, 'write').mockRejectedValue(new Error('EACCES'));
  await expect(bench.notes.add({ ...about('total'), title: 'second' })).rejects.toMatchObject({
    code: 'notes-not-saved',
  });
  await expect(bench.notes.edit(first.id, { title: 'other' })).rejects.toMatchObject({
    code: 'notes-not-saved',
  });
  await expect(bench.notes.remove(first.id)).rejects.toMatchObject({ code: 'notes-not-saved' });
  expect(await only(bench)).toEqual(first);
  write.mockRestore();
  await bench.notes.add({ ...about('total'), title: 'second' });
  expect(await (await reopen(bench)).notes.list()).toHaveLength(2);
});

test('notes that could not be read are never written over', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add({ ...about('total'), title: 'precious' });
  await bench.notes.stop();
  const read = vi.spyOn(bench.data, 'read').mockRejectedValue(new Error('EBUSY'));
  const next = new NotesBench(bench.folder, bench.data);
  await next.start();
  await expect(next.notes.add(about('total'))).rejects.toMatchObject({ code: 'notes-not-saved' });
  read.mockRestore();
  await next.notes.add({ ...about('total'), title: 'later' });
  expect((await next.notes.list()).map((n) => n.title).sort()).toEqual(['later', 'precious']);
});

const settings = (keepIn: 'app' | 'project') => ({ notes: { keepIn } }) as ApiEvents['settings:changed'];

test('notes move into the project and back when the setting changes', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add(about('total'));
  bench.emitter.emit('settings:changed', settings('project'));
  await bench.notes.list();
  expect(toText((await bench.folder.read(inProject)) ?? new Uint8Array())).toContain('On total');
  expect(await bench.data.read(inApp)).toBeNull();
  bench.emitter.emit('settings:changed', settings('app'));
  await bench.notes.list();
  expect(await bench.folder.stat('.blueprint')).toBeNull();
  expect(toText((await bench.data.read(inApp)) ?? new Uint8Array())).toContain('On total');
  expect(await only(bench)).toMatchObject({ title: 'On total', state: 'fresh' });
});

test('a notes file that the team keeps in git is copied, not taken away', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total, '.git/index': `DIRC ${inProject}` }, 'project');
  await bench.notes.add(about('total'));
  bench.emitter.emit('settings:changed', settings('app'));
  await bench.notes.list();
  expect(await bench.folder.stat(inProject)).not.toBeNull();
  expect(await bench.data.stat(inApp)).not.toBeNull();
});

test('changing the setting back and forth quickly ends where it was left', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add(about('total'));
  for (const keepIn of ['project', 'app', 'project', 'app'] as const) {
    bench.emitter.emit('settings:changed', settings(keepIn));
  }
  await bench.notes.list();
  expect(await bench.data.stat(inApp)).not.toBeNull();
  expect(await bench.folder.stat(inProject)).toBeNull();
});

test('a closed project says nothing more', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add(about('total'), claude);
  const said = vi.fn();
  bench.emitter.on('notes:changed', said);
  const looking = bench.write({ 'cart.ts': round });
  await bench.notes.stop();
  await looking;
  said.mockClear();
  await bench.write({ 'cart.ts': total });
  bench.emitter.emit('settings:changed', settings('project'));
  await bench.notes.list();
  expect(said).not.toHaveBeenCalled();
  expect(await bench.folder.stat(inProject)).toBeNull();
});

test('when the project cannot be written to, the notes stay where they are', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add(about('total'));
  vi.spyOn(bench.folder, 'write').mockRejectedValue(new Error('EROFS'));
  bench.emitter.emit('settings:changed', settings('project'));
  await bench.notes.list();
  expect(await bench.data.stat(inApp)).not.toBeNull();
  await bench.notes.add({ ...about('total'), title: 'still works' });
  expect(await bench.notes.list()).toHaveLength(2);
});

test("a teammate's notes arrive when git brings a new file, and leave with their branch", async () => {
  const mine = await NotesBench.open({ 'cart.ts': total }, 'project');
  await mine.notes.add({ ...about('total'), title: 'mine' });
  const before = (await mine.folder.read(inProject)) ?? new Uint8Array();
  const theirs = await NotesBench.open({ 'cart.ts': total }, 'project');
  await theirs.folder.write(inProject, before);
  await theirs.notes.changedOnDisk([inProject], { kind: 'outside' });
  await theirs.notes.add({ ...about('total'), title: 'theirs' });
  const seen: string[] = [];
  mine.emitter.on('notes:changed', ({ upserted }) => seen.push(...upserted.map((n) => n.title)));
  await mine.folder.write(inProject, (await theirs.folder.read(inProject)) ?? new Uint8Array());
  await mine.notes.changedOnDisk([inProject], { kind: 'outside' });
  expect(seen).toEqual(['theirs']);
  expect(await mine.notes.list()).toHaveLength(2);

  // Later on, back on a branch where that note doesn't exist.
  vi.useFakeTimers({ now: Date.now() + 60_000 });
  await mine.folder.write(inProject, before);
  await mine.notes.changedOnDisk([inProject], { kind: 'outside' });
  expect((await mine.notes.list()).map((n) => n.title)).toEqual(['mine']);
});

test('going back in time inside the app does not cost any notes', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total }, 'project');
  await bench.notes.add({ ...about('total'), title: 'one' });
  const before = (await bench.folder.read(inProject)) ?? new Uint8Array();
  await bench.notes.add({ ...about('total'), title: 'two' });
  vi.useFakeTimers({ now: Date.now() + 60_000 });
  await bench.folder.write(inProject, before);
  await bench.notes.changedOnDisk([inProject], { kind: 'app' });
  expect(await bench.notes.list()).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(toText((await bench.folder.read(inProject)) ?? new Uint8Array())).toContain('"two"');
});

test('notes from a turn are tied to the moment the turn becomes', async () => {
  const bench = await NotesBench.open({ 'cart.ts': total });
  await bench.notes.add(about('total'), claude);
  await bench.notes.add({ ...about('total'), title: 'mine' });
  const moment = { id: 'm1', open: true, actor: claude, sessionId: 's1' } as Moment;
  bench.emitter.emit('history:added', moment);
  bench.emitter.emit('history:updated', { ...moment, open: false });
  expect((await bench.notes.list()).map((n) => n.momentId)).toEqual(['m1', undefined]);
});

test('in a real project, notes kept inside it stay out of the timeline', async () => {
  const { project, folder } = await openMemoryProject({ 'cart.ts': total });
  await folder.write(inProject, toBytes('{"version":1,"notes":[],"removed":[]}'));
  const before = (await project.history.list({})).moments.length;
  await project.changed([{ path: inProject, type: 'added', kind: 'file', actor: { kind: 'outside' } }]);
  expect((await project.history.list({})).moments).toHaveLength(before);
  const note = await project.notes.add(about('total'), claude);
  expect(note).toMatchObject({ symbolId: 'cart.ts#total', state: 'fresh' });
  await project.stop();
});

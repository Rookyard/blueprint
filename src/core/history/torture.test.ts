/** Tries hard to make the timeline lose something. Every run is seeded, so a failure repeats. */
import { describe, expect, test, vi } from 'vitest';
import type { Actor, Moment, Settings } from '../../shared';
import { Emitter } from '../emitter';
import { type Folder, toBytes, toText } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { HistoryService } from './service';

function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    below: (n: number) => Math.floor(next() * n),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T,
    chance: (p: number) => next() < p,
  };
}
type Files = Record<string, string>;
const snapshot = async (folder: Folder & { paths(): string[] }): Promise<Files> => {
  const files: Files = {};
  for (const path of folder.paths()) files[path] = toText((await folder.read(path)) as Uint8Array);
  return files;
};
const you: Actor = { kind: 'you' };
const outside: Actor = { kind: 'outside' };
const agentOf = (n: number): Extract<Actor, { kind: 'agent' }> => ({
  kind: 'agent',
  agentId: `a${n}`,
  sessionId: `s${n}`,
  name: `Agent ${n}`,
});

/** What a moment's two sides must look like, written down when it happened. */
interface Remembered {
  before: Files;
  after: Files;
}

class World {
  folder = new MemoryFolder('project');
  data = new MemoryFolder('data');
  now = Date.UTC(2026, 0, 1);
  history!: HistoryService;
  settings: Settings['history'] = { keepDays: 90, maxSizeMb: 1000, maxFileMb: 5 };
  known = new Map<string, Remembered>();
  open = new Set<number>();
  emitter = new Emitter();
  /** Outside changes that catching up added to a moment from a few seconds ago. */
  grown = new Set<string>();

  constructor(files: Files) {
    this.folder = new MemoryFolder('project', files);
    this.emitter.on('history:updated', (m) => {
      if (m.kind === 'outside') this.grown.add(m.id);
    });
  }
  async start() {
    this.history = new HistoryService(this.folder, this.data, async () => this.folder.paths(), this.emitter, {
      settings: () => this.settings,
      now: () => this.now,
    });
    await this.history.start();
    // Cleaning runs behind the start. Everything after waits for it anyway.
    await this.history.endTurn('nobody');
  }
  async restart(crash: boolean) {
    if (!crash) await this.history.stop();
    this.open.clear();
    await this.start();
  }
  moments = async () => (await this.history.list({ limit: 1e6 })).moments;
}

const NAMES = [
  'a.txt',
  'b.txt',
  'src/c.txt',
  'src/d.txt',
  'src/deep/e.txt',
  'lib/f.txt',
  'g.txt',
  'src/h.txt',
];

async function life(seed: number, steps: number, cleaning: boolean) {
  const r = random(seed);
  const world = new World({ 'a.txt': 'a\n', 'src/c.txt': 'c1\nc2\nc3\nc4\nc5\nc6\n' });
  if (cleaning) world.settings = { keepDays: 1, maxSizeMb: 1000, maxFileMb: 5 };
  await world.start();
  const start = (await world.moments())[0] as Moment;
  world.known.set(start.id, { before: await snapshot(world.folder), after: await snapshot(world.folder) });
  let counter = 0;
  const lines = (text: string) => text.split('\n').slice(0, -1);

  /** One change to the disk. Returns the paths it touched. */
  const change = async (): Promise<string[]> => {
    const there = world.folder.paths();
    const kind = r.next();
    if (kind < 0.12 && there.length > 1) {
      const path = r.pick(there);
      await world.folder.remove(path);
      return [path];
    }
    if (kind < 0.22 && there.length > 0) {
      const from = r.pick(there);
      const free = NAMES.filter((n) => !there.includes(n));
      if (free.length > 0) {
        const to = r.pick(free);
        await world.folder.move(from, to);
        return r.chance(0.5) ? [from, to] : [to, from];
      }
    }
    const path = r.pick(NAMES);
    const now = await world.folder.read(path);
    const list = now ? lines(toText(now)) : [];
    const at = r.below(list.length + 1);
    if (list.length > 0 && r.chance(0.3)) list.splice(at, 1);
    else if (r.chance(0.5)) list.splice(at, 0, `new ${counter++}`);
    else list[at] = `line ${counter++}`;
    await world.folder.write(path, toBytes(list.map((l) => `${l}\n`).join('')));
    return [path];
  };
  /** The project as far as the timeline has heard: a change nobody told it about comes in later. */
  let heard = await snapshot(world.folder);
  const hear = async (paths?: string[]) => {
    const disk = await snapshot(world.folder);
    if (!paths) heard = disk;
    else {
      heard = { ...heard };
      for (const path of paths) {
        if (disk[path] === undefined) delete heard[path];
        else heard[path] = disk[path];
      }
    }
    grew(heard);
    return heard;
  };
  /** What the timeline caught up on by itself, just before it did what it was asked. */
  const grew = (files: Files) => {
    for (const id of world.grown) {
      const known = world.known.get(id);
      if (known) world.known.set(id, { ...known, after: files });
    }
    world.grown.clear();
  };
  let existing = new Set<string>();
  const remember = (before: Files, moment: Moment | null) => {
    if (!moment) return;
    const old = world.known.get(moment.id);
    // Started by the timeline catching up on its own: this test didn't see how it began.
    if (!old && existing.has(moment.id)) return;
    world.known.set(moment.id, { before: old?.before ?? before, after: heard });
  };

  for (let i = 0; i < steps; i++) {
    world.now += r.pick([500, 3000, 20_000, 80_000, 200_000, 3_600_000, cleaning ? 20_000_000 : 1000]);
    const before = await snapshot(world.folder);
    const what = r.next();
    existing = new Set((await world.moments()).map((m) => m.id));
    if (what < 0.62) {
      const n = r.below(3);
      const actor = what < 0.28 ? you : what < 0.5 ? agentOf(n) : outside;
      if (actor.kind === 'agent' && !world.open.has(n) && r.chance(0.8)) {
        await world.history.beginTurn({ sessionId: actor.sessionId, actor, title: `Turn ${i}` });
        world.open.add(n);
      }
      const paths = await change();
      const known = heard;
      const moment = await world.history.record(paths, actor);
      await hear(paths);
      remember(known, moment);
    } else if (what < 0.72) {
      const n = r.below(3);
      await world.history.endTurn(`s${n}`);
      world.open.delete(n);
    } else if (what < 0.76) {
      // A change nobody told the timeline about.
      await change();
    } else if (what < 0.79) {
      const saved = await world.history.checkpoint(`Point ${i}`);
      remember(await hear(), saved);
      const point = (await world.moments())[0] as Moment;
      if (r.chance(0.7)) await world.history.pin(point.id, false);
      world.grown.clear();
    } else if (what < 0.92) {
      const moments = await world.moments();
      const moment = r.pick(moments);
      const side = r.pick(['before', 'after'] as const);
      const everything = r.chance(0.6);
      const paths = [r.pick(NAMES), r.pick(NAMES)];
      const plan = await world.history.planGoBack({
        momentId: moment.id,
        side,
        scope: everything ? { kind: 'project' } : { kind: 'files', paths },
      });
      expect(await snapshot(world.folder), 'planning changes nothing').toEqual(before);
      await hear(everything ? undefined : paths);
      if (plan.files.length === 0) continue;
      if (r.chance(0.15)) {
        const touched = await change();
        const changed = await snapshot(world.folder);
        const matters = everything
          ? JSON.stringify(changed) !== JSON.stringify(before)
          : touched.some((p) => plan.files.some((f) => f.path === p) && changed[p] !== before[p]);
        if (matters) {
          await expect(world.history.goBack(plan.id, { evenIfAgentsWork: true })).rejects.toMatchObject({
            code: 'plan-outdated',
          });
          await hear();
          expect(await snapshot(world.folder), 'an outdated plan changes nothing').toEqual(changed);
          continue;
        }
      }
      const now = await snapshot(world.folder);
      const goal = world.known.get(moment.id)?.[side];
      const went = await world.history.goBack(plan.id, { evenIfAgentsWork: true });
      grew(now);
      const result = await snapshot(world.folder);
      if (everything && goal) expect(result, `step ${i}: the project as it was`).toEqual(goal);
      for (const path of Object.keys({ ...now, ...result })) {
        if (!plan.files.some((f) => f.path === path)) expect(result[path], path).toBe(now[path]);
      }
      await hear();
      remember(now, went);
      if (r.chance(0.5)) {
        const undo = await world.history.planGoBack({
          momentId: went.id,
          side: 'before',
          scope: { kind: 'project' },
        });
        const undone = await world.history.goBack(undo.id, { evenIfAgentsWork: true });
        grew(result);
        await hear();
        remember(result, undone);
        expect(await snapshot(world.folder), `step ${i}: undone`).toEqual(now);
      }
    } else if (what < 0.96) {
      const moment = r.pick(await world.moments());
      const result = await world.history.undoOnly(moment.id, undefined, { evenIfAgentsWork: true });
      grew(before);
      await hear();
      if (result.ok) remember(before, result.moment);
      else expect(await snapshot(world.folder), 'a conflict changes nothing').toEqual(before);
    } else {
      if (r.chance(0.4)) await change();
      await world.restart(r.chance(0.5));
      await hear();
    }
  }

  // Everything that's left on the timeline still shows exactly what was there.
  await world.restart(false);
  await world.restart(true);
  let checked = 0;
  for (const moment of await world.moments()) {
    const expected = world.known.get(moment.id);
    if (!expected) continue;
    for (const side of ['before', 'after'] as const) {
      const tree = await world.history.treeAt(moment.id, side);
      expect(tree, `${moment.title} ${side}`).toEqual(Object.keys(expected[side]).sort());
    }
    checked++;
    const own = new Set(moment.files.flatMap((f) => [f.path, f.from ?? f.path]));
    for (const [path, text] of Object.entries(expected.after)) {
      if (own.has(path)) continue;
      expect((await world.history.fileAt(moment.id, path, 'after')).text, `${moment.title} ${path}`).toBe(
        text,
      );
    }
  }
  return { world, checked };
}

describe('a long and messy life', () => {
  test.each([1, 2, 3, 4, 5, 6])('seed %i, nothing cleaned up', async (seed) => {
    const { checked } = await life(seed, 500, false);
    expect(checked).toBeGreaterThan(100);
  });
  test.each([11, 12, 13, 14])('seed %i, with old moments cleaned up all along', async (seed) => {
    const { world, checked } = await life(seed, 500, true);
    expect(checked).toBeGreaterThan(5);
    // Whatever is left can really be gone back to.
    for (const moment of (await world.moments()).slice(0, 40)) {
      const goal = world.known.get(moment.id);
      if (!goal) continue;
      const plan = await world.history.planGoBack({
        momentId: moment.id,
        side: 'after',
        scope: { kind: 'project' },
      });
      expect(plan.skipped).toEqual([]);
      if (plan.files.length === 0) continue;
      await world.history.goBack(plan.id);
      expect(await snapshot(world.folder)).toEqual(goal.after);
    }
  });
});

/** Lets everything through until step `n`, then fails that one call, or everything from there on. */
class FailingFolder implements Folder {
  label = 'failing';
  count = 0;
  failAt = Number.POSITIVE_INFINITY;
  keepsFailing = false;
  /** Half of what was meant to be added ends up on disk, like in a power cut. */
  tears = false;
  constructor(readonly inside: MemoryFolder) {}
  paths = () => this.inside.paths();
  private step() {
    this.count++;
    const fails = this.keepsFailing ? this.count >= this.failAt : this.count === this.failAt;
    if (fails) throw Object.assign(new Error('EPERM: not this time'), { code: 'EPERM' });
  }
  stat = async (path: string) => this.inside.stat(path);
  list = async (path: string) => this.inside.list(path);
  read = async (path: string) => {
    this.step();
    return this.inside.read(path);
  };
  write = async (path: string, bytes: Uint8Array, over?: Uint8Array | null) => {
    this.step();
    return this.inside.write(path, bytes, over);
  };
  append = async (path: string, bytes: Uint8Array) => {
    try {
      this.step();
    } catch (error) {
      if (this.tears) await this.inside.append(path, bytes.slice(0, bytes.length >> 1));
      throw error;
    }
    return this.inside.append(path, bytes);
  };
  makeFolder = async (path: string) => this.inside.makeFolder(path);
  removeEmpty = async (path: string) => this.inside.removeEmpty(path);
  move = async (from: string, to: string) => {
    this.step();
    return this.inside.move(from, to);
  };
  remove = async (path: string) => {
    this.step();
    return this.inside.remove(path);
  };
}

describe('failures at every single step', () => {
  const before: Files = { 'a.txt': 'a1\n', 'b.txt': 'b1\n', 'd/c.txt': 'c1\n', 'gone.txt': 'g\n' };
  const today: Files = {
    'a.txt': 'a2\n',
    'b.txt': 'b2\n',
    'd/c.txt': 'c1\n',
    'new.txt': 'n\n',
    'u.txt': 'unseen\n',
  };

  async function prepare() {
    const project = new FailingFolder(new MemoryFolder('project', before));
    const data = new FailingFolder(new MemoryFolder('data'));
    let now = Date.UTC(2026, 0, 1);
    const open = async (p: Folder = project, d: Folder = data) => {
      const history = new HistoryService(p, d, async () => project.paths(), new Emitter(), {
        now: () => now,
      });
      await history.start();
      return history;
    };
    const history = await open();
    for (const path of ['a.txt', 'b.txt', 'gone.txt', 'new.txt']) {
      now += 200_000;
      const text = today[path];
      if (text === undefined) await project.inside.remove(path);
      else await project.inside.write(path, toBytes(text));
      await history.record([path], you);
    }
    now += 200_000;
    await project.inside.write('u.txt', toBytes('unseen\n'));
    const start = (await history.list({})).moments.at(-1) as Moment;
    const plan = await history.planGoBack({ momentId: start.id, side: 'after', scope: { kind: 'project' } });
    project.count = 0;
    data.count = 0;
    return { project, data, history, plan, open };
  }

  /** A fresh copy of the app can still show, and bring back, everything as it was. */
  async function nothingIsLost(t: Awaited<ReturnType<typeof prepare>>) {
    t.project.failAt = t.data.failAt = Number.POSITIVE_INFINITY;
    const history = await t.open();
    const { moments } = await history.list({ limit: 1000 });
    const contents = new Set<string>();
    for (const moment of moments) {
      for (const path of await history.treeAt(moment.id, 'after')) {
        contents.add(`${path}\n${(await history.fileAt(moment.id, path, 'after')).text}`);
      }
    }
    for (const files of [before, today]) {
      for (const [path, text] of Object.entries(files)) expect(contents).toContain(`${path}\n${text}`);
    }
    const start = moments.at(-1) as Moment;
    const plan = await history.planGoBack({ momentId: start.id, side: 'after', scope: { kind: 'project' } });
    if (plan.files.length > 0) await history.goBack(plan.id);
    expect(await snapshot(t.project.inside)).toEqual(before);
  }

  test.each([
    ['project', false],
    ['project', true],
    ['data', false],
    ['data', true],
  ] as const)('in the %s folder, still broken afterwards: %s', async (which, keepsFailing) => {
    let failures = 0;
    for (let n = 1; n < 400; n++) {
      const t = await prepare();
      t[which].failAt = n;
      t[which].keepsFailing = keepsFailing;
      t.data.tears = true;
      const error = await t.history.goBack(t.plan.id).then(
        () => null,
        (e: { code: string }) => e,
      );
      const reached = t[which].count >= n;
      const files = await snapshot(t.project.inside);
      if (error === null) {
        expect(files, `step ${n}`).toEqual(before);
      } else {
        failures++;
        expect(error.code, `step ${n}`).toMatch(
          /^(plan-outdated|no-safety-copy|write-failed|stopped-halfway|copy-damaged)$/,
        );
        if (error.code !== 'stopped-halfway') expect(files, `step ${n}: ${error.code}`).toEqual(today);
        else expect(keepsFailing, `step ${n}`).toBe(true);
      }
      await nothingIsLost(t);
      if (!reached) break;
    }
    // One hiccup in the data folder is mostly made up for right away.
    expect(failures).toBeGreaterThan(which === 'data' && !keepsFailing ? 0 : 3);
  });

  test('a disk that refuses while working loses nothing once it works again', async () => {
    for (let n = 1; n < 60; n++) {
      const project = new MemoryFolder('project', { 'a.txt': '0\n' });
      const data = new FailingFolder(new MemoryFolder('data'));
      data.tears = true;
      let now = Date.UTC(2026, 0, 1);
      const open = async () => {
        const h = new HistoryService(project, data, async () => project.paths(), new Emitter(), {
          now: () => now,
        });
        await h.start();
        return h;
      };
      const history = await open();
      data.count = 0;
      data.failAt = n;
      for (let i = 1; i <= 8; i++) {
        now += 200_000;
        await project.write('a.txt', toBytes(`${i}\n`));
        expect(await history.record(['a.txt'], you), `step ${n}`).toMatchObject({
          files: [{ plus: 1, minus: 1 }],
        });
      }
      const reached = data.count >= n;
      await history.stop();
      const again = await open();
      const { moments } = await again.list({});
      expect(moments.map((m) => m.title)).toHaveLength(9);
      for (const [i, moment] of moments.entries()) {
        expect((await again.fileAt(moment.id, 'a.txt', 'after')).text).toBe(`${8 - i}\n`);
      }
      if (!reached) break;
    }
  });
});

describe('a full disk', () => {
  test('is said once, tried again, and nothing is missing afterwards', async () => {
    const world = new World({ 'a.txt': 'one\n' });
    const failing = new FailingFolder(world.data);
    world.data = failing as unknown as MemoryFolder;
    await world.start();
    const said: boolean[] = [];
    world.emitter.on('history:held', (held) => said.push(held));
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    failing.failAt = failing.count;
    failing.keepsFailing = true;
    for (const text of ['two\n', 'three\n']) {
      world.now += 200_000;
      await world.folder.write('a.txt', toBytes(text));
      await world.history.record(['a.txt'], you);
    }
    expect(said).toEqual([true]);
    expect(await world.history.writeHeld()).toBe(false);
    // Going back would write over things that aren't safely kept yet.
    const plan = await world.history.planGoBack({
      momentId: (await world.moments())[1]?.id ?? '',
      side: 'after',
      scope: { kind: 'project' },
    });
    await expect(world.history.goBack(plan.id)).rejects.toMatchObject({ code: 'no-safety-copy' });
    expect(await snapshot(world.folder)).toEqual({ 'a.txt': 'three\n' });
    failing.failAt = Number.POSITIVE_INFINITY;
    failing.keepsFailing = false;
    expect(await world.history.writeHeld()).toBe(true);
    expect(said).toEqual([true, false]);
    quiet.mockRestore();
    await world.restart(true);
    const [newest, middle] = await world.moments();
    expect((await world.history.fileAt(middle?.id ?? '', 'a.txt', 'after')).text).toBe('two\n');
    expect((await world.history.fileAt(newest?.id ?? '', 'a.txt', 'after')).text).toBe('three\n');
  });
});

describe('damage', () => {
  async function filled(count = 12) {
    const world = new World({ 'a.txt': '0\n', 'b.txt': 'b\n' });
    await world.start();
    for (let i = 1; i <= count; i++) {
      world.now += 200_000;
      await world.folder.write('a.txt', toBytes(`${i}\n`.repeat(200)));
      await world.history.record(['a.txt'], you);
    }
    return world;
  }
  const logOf = (world: World) => world.data.paths().find((p) => p.endsWith('.log')) as string;

  test('a log cut off anywhere keeps every whole line before the cut', async () => {
    const r = random(5);
    const world = await filled();
    const log = logOf(world);
    const bytes = (await world.data.read(log)) as Uint8Array;
    const wholeLines = (n: number) => bytes.slice(0, n).filter((b) => b === 10).length;
    for (let i = 0; i < 25; i++) {
      const cut = Math.floor(bytes.length * (0.2 + 0.8 * r.next()));
      const copy = new World({});
      copy.folder = world.folder;
      copy.now = world.now;
      for (const path of world.data.paths()) {
        await copy.data.write(path, (await world.data.read(path)) as Uint8Array);
      }
      await copy.data.write(log, bytes.slice(0, cut));
      await copy.start();
      const moments = await copy.moments();
      // The head line isn't a moment. What was cut off shows up as one change from outside.
      const kept = wholeLines(cut) - 1;
      expect(moments.filter((m) => m.kind === 'edit')).toHaveLength(Math.max(0, kept - 1));
      expect(moments.at(-1)?.kind).toBe('start');
      expect((await copy.history.fileAt(moments[0]?.id ?? '', 'a.txt', 'after')).text).toBe(
        toText((await world.folder.read('a.txt')) as Uint8Array),
      );
      await copy.history.stop();
    }
  });

  test('a damaged line in the middle, the first one included, never makes files disappear', async () => {
    for (let line = 0; line < 14; line++) {
      const world = await filled();
      await world.history.stop();
      const log = logOf(world);
      const lines = toText((await world.data.read(log)) as Uint8Array).split('\n');
      lines[line] = `${lines[line]?.slice(0, 40)}#${lines[line]?.slice(41)}`;
      await world.data.write(log, toBytes(lines.join('\n')));
      await world.start();
      const moments = await world.moments();
      expect(moments.length).toBeGreaterThanOrEqual(12);
      expect(moments.at(-1)?.kind).toBe('start');
      for (const moment of moments) {
        const plan = await world.history.planGoBack({
          momentId: moment.id,
          side: 'after',
          scope: { kind: 'project' },
        });
        expect(plan.files.filter((f) => f.action === 'remove')).toEqual([]);
      }
      // And it's whole again the next time.
      await world.restart(false);
      expect((await world.moments()).length).toBe(moments.length);
    }
  });

  test('a damaged saved copy is noticed, never written, and healed when the file is seen again', async () => {
    const world = await filled(3);
    const moments = await world.moments();
    await world.history.stop();
    const key = moments[1]?.files[0]?.after as string;
    const path = world.data.paths().find((p) => p.endsWith(key)) as string;
    const bytes = (await world.data.read(path)) as Uint8Array;
    bytes[bytes.length >> 1] = (bytes[bytes.length >> 1] ?? 0) ^ 0xff;
    await world.data.write(path, bytes);
    await world.start();
    const now = await snapshot(world.folder);
    const input = {
      momentId: moments[1]?.id ?? '',
      side: 'after' as const,
      scope: { kind: 'project' as const },
    };
    const plan = await world.history.planGoBack(input);
    expect(plan.files).toEqual([]);
    expect(plan.skipped).toEqual([{ path: 'a.txt', reason: 'The saved copy of that version is damaged.' }]);
    expect(await snapshot(world.folder)).toEqual(now);
    expect(await world.history.fileAt(input.momentId, 'a.txt', 'after')).toMatchObject({
      exists: true,
      text: null,
    });
    world.now += 200_000;
    await world.folder.write('a.txt', toBytes('2\n'.repeat(200)));
    await world.history.record(['a.txt'], you);
    world.now += 200_000;
    await world.folder.write('a.txt', toBytes('x\n'));
    await world.history.record(['a.txt'], you);
    const again = await world.history.planGoBack(input);
    expect(again.skipped).toEqual([]);
    await world.history.goBack(again.id);
    expect((await snapshot(world.folder))['a.txt']).toBe('2\n'.repeat(200));
  });
});

describe('two copies of the app at once', () => {
  test('both can write, nothing is mixed up, and everything is there afterwards', async () => {
    const world = new World({ 'a.txt': '0\n', 'b.txt': '0\n' });
    const other = new World({});
    other.folder = world.folder;
    other.data = world.data;
    await Promise.all([world.start(), other.start()]);
    for (let i = 1; i <= 30; i++) {
      world.now += 200_000;
      other.now = world.now;
      await Promise.all([
        world.folder.write('a.txt', toBytes(`a${i}\n`)).then(() => world.history.record(['a.txt'], you)),
        other.folder
          .write('b.txt', toBytes(`b${i}\n`))
          .then(() => other.history.record(['b.txt'], agentOf(1))),
      ]);
    }
    await world.history.stop();
    await other.history.stop();
    await world.start();
    const moments = await world.moments();
    const seen = new Set<string>();
    for (const moment of moments) {
      for (const f of moment.files)
        seen.add((await world.history.fileAt(moment.id, f.path, 'after')).text ?? '');
    }
    for (let i = 1; i <= 30; i++) {
      expect(seen).toContain(`a${i}\n`);
      expect(seen).toContain(`b${i}\n`);
    }
    expect(moments.filter((m) => m.kind === 'start')).toHaveLength(1);
    const start = moments.at(-1) as Moment;
    const plan = await world.history.planGoBack({
      momentId: start.id,
      side: 'after',
      scope: { kind: 'project' },
    });
    await world.history.goBack(plan.id);
    expect(await snapshot(world.folder)).toEqual({ 'a.txt': '0\n', 'b.txt': '0\n' });
  });

  test('nothing is cleaned up while another copy is open', async () => {
    const world = new World({ 'a.txt': '0\n' });
    await world.start();
    for (let i = 1; i <= 5; i++) {
      world.now += 86_400_000;
      await world.folder.write('a.txt', toBytes(`${i}\n`));
      await world.history.record(['a.txt'], you);
    }
    const other = new World({});
    Object.assign(other, { folder: world.folder, data: world.data, now: world.now });
    other.settings = { ...other.settings, keepDays: 2 };
    // The first copy says it's there every minute.
    await world.history.pin((await world.moments())[0]?.id ?? '', false);
    await (world.history as unknown as { log: { beat(cleaning: boolean): Promise<void> } }).log.beat(false);
    await other.start();
    expect(await other.moments()).toHaveLength(6);
    await other.history.stop();
    await world.history.stop();
    await other.start();
    expect((await other.moments()).length).toBeLessThan(6);
  });
});

describe('cleaning up', () => {
  const DAY = 86_400_000;
  test('by age: pinned moments, the first one and recent safety moments stay and still work', async () => {
    const world = new World({ 'a.txt': '0\n' });
    await world.start();
    const edit = async (text: string) => {
      world.now += DAY;
      await world.folder.write('a.txt', toBytes(text));
      return (await world.history.record(['a.txt'], you)) as Moment;
    };
    for (let i = 1; i <= 10; i++) await edit(`${i}\n`);
    const pinned = await edit('pinned\n');
    await world.history.pin(pinned.id, true, 'Keep me');
    await edit('before going back\n');
    const plan = await world.history.planGoBack({
      momentId: pinned.id,
      side: 'after',
      scope: { kind: 'project' },
    });
    await world.history.goBack(plan.id);
    const safety = (await world.moments()).find((m) => m.kind === 'safety') as Moment;
    for (let i = 20; i <= 40; i++) await edit(`${i}\n`);
    world.settings = { ...world.settings, keepDays: 5 };
    await world.restart(false);
    const kinds = (await world.moments()).map((m) => m.kind);
    expect(kinds.at(-1)).toBe('start');
    expect(kinds.length).toBeLessThan(12);
    for (const [moment, text] of [
      [pinned, 'pinned\n'],
      [safety, 'before going back\n'],
    ] as const) {
      const back = await world.history.planGoBack({
        momentId: moment.id,
        side: 'after',
        scope: { kind: 'project' },
      });
      await world.history.goBack(back.id);
      expect(await snapshot(world.folder)).toEqual({ 'a.txt': text });
    }
    // A month later the safety moment may go too.
    world.now += 40 * DAY;
    await world.restart(false);
    expect((await world.moments()).some((m) => m.id === safety.id)).toBe(false);
    expect((await world.moments()).some((m) => m.id === pinned.id)).toBe(true);
  });

  test('by size: gets below the limit and what is left works', async () => {
    const r = random(9);
    const world = new World({ 'a.txt': 'start\n' });
    await world.start();
    const noise = () => Array.from({ length: 60 }, () => r.next().toString(36).repeat(30)).join('\n');
    const texts = new Map<string, string>();
    for (let i = 0; i < 90; i++) {
      world.now += DAY / 4;
      const text = noise();
      await world.folder.write('a.txt', toBytes(text));
      const moment = (await world.history.record(['a.txt'], you)) as Moment;
      texts.set(moment.id, text);
    }
    const full = await world.history.storage();
    world.settings = { ...world.settings, maxSizeMb: (full.bytes * 0.7) / 1024 / 1024 };
    await world.restart(false);
    const after = await world.history.storage();
    expect(after.bytes).toBeLessThan(full.bytes * 0.7);
    expect(after.moments).toBeGreaterThan(50);
    expect(after.moments).toBeLessThan(full.moments);
    for (const moment of (await world.moments()).filter((m) => texts.has(m.id))) {
      expect((await world.history.fileAt(moment.id, 'a.txt', 'after')).text).toBe(texts.get(moment.id));
    }
  });
});

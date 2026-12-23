/**
 * Git for the browser preview, which has no programs to run: a small story about the practice project, kept
 * in memory. It answers like the real one, so every screen can be used, tested and photographed without it.
 */
import { type StructuredPatchHunk, structuredPatch } from 'diff';
import type { Emitter } from '../core/emitter';
import type { OpenProject } from '../core/project';
import {
  AppError,
  type GitApi,
  type GitBranch,
  type GitBusy,
  type GitChange,
  type GitCommit,
  type GitFile,
  type GitMark,
  type GitPiece,
  type GitReady,
  type GitState,
  type ProjectPath,
} from '../shared';

/** Where the story starts. `ready` has chosen and open changes, `clash` is in the middle of a merge. */
export type GitStory =
  'ready' | 'clean' | 'clash' | 'many' | 'nameless' | 'held' | 'reading' | 'no-repository' | 'no-program';

type Tree = ReadonlyMap<ProjectPath, string>;
interface Stored {
  id: string;
  parents: string[];
  title: string;
  body?: string;
  author: string;
  email: string;
  at: string;
  tree: Tree;
}
interface Shelved {
  id: string;
  title: string;
  at: string;
  tree: Tree;
  base: Tree;
}

const ME = { name: 'Sam', email: 'sam@example.com' };
const NOOR = { name: 'Noor', email: 'noor@example.com' };
const SERVER = 'origin';
const HOUR = 3_600_000;

/** Looks like git's own ids and is the same every time. */
function idOf(text: string): string {
  let id = '';
  for (let part = 0; part < 5; part++) {
    let hash = 2166136261 ^ (part * 40503);
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    id += (hash >>> 0).toString(16).padStart(8, '0');
  }
  return id;
}

export function piecesOf(before: string | null, after: string | null): GitPiece[] {
  if (before === after) return [];
  const { hunks } = structuredPatch('a', 'b', before ?? '', after ?? '', '', '', { context: 3 });
  return hunks.map(toPiece);
}
function toPiece(hunk: StructuredPatchHunk): GitPiece {
  let old = hunk.oldStart;
  let now = hunk.newStart;
  const lines: GitPiece['lines'] = [];
  for (const line of hunk.lines) {
    const text = line.slice(1);
    if (line.startsWith('+')) lines.push({ kind: 'added', text, new: now++ });
    else if (line.startsWith('-')) lines.push({ kind: 'removed', text, old: old++ });
    else if (line.startsWith('\\')) {
      const last = lines.at(-1);
      if (last) last.bare = true;
    } else lines.push({ kind: 'same', text, old: old++, new: now++ });
  }
  const { oldStart, oldLines, newStart, newLines } = hunk;
  return { id: idOf(hunk.lines.join('\n')).slice(0, 12), oldStart, oldLines, newStart, newLines, lines };
}

/** The first text with some of the changes in it. `take` says which. */
export function takeSome(
  before: string,
  pieces: GitPiece[],
  take: (piece: GitPiece, line: number) => boolean,
): string {
  const source = before.split('\n');
  const out: string[] = [];
  let at = 1;
  for (const piece of pieces) {
    // A piece that only adds says after which line, one that has lines of its own says from where.
    const start = piece.oldLines === 0 ? piece.oldStart + 1 : piece.oldStart;
    while (at < start && at <= source.length) out.push(source[at++ - 1] ?? '');
    piece.lines.forEach((line, index) => {
      if (line.kind === 'added') {
        if (take(piece, index)) out.push(line.text);
        return;
      }
      if (line.kind === 'same' || !take(piece, index)) out.push(line.text);
      at++;
    });
  }
  while (at <= source.length) out.push(source[at++ - 1] ?? '');
  return out.join('\n');
}

const markOf = (before: string | undefined, after: string | undefined): GitMark | null =>
  before === after ? null : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';

const edit = (tree: Tree, changes: Record<ProjectPath, ((text: string) => string) | string | null>): Tree => {
  const next = new Map(tree);
  for (const [path, change] of Object.entries(changes)) {
    const old = next.get(path);
    if (change === null) next.delete(path);
    else if (typeof change === 'string') next.set(path, change);
    else if (old !== undefined) next.set(path, change(old));
  }
  return next;
};
const without = (text: string, from: string, to: string) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  return start === -1 || end === -1 ? text : text.slice(0, start) + text.slice(end);
};

const steep = 'src/lib/steep.ts';
const brews = 'src/lib/brews.ts';
const log = 'src/components/BrewLog.tsx';
const styles = 'src/styles.css';
const teas = 'src/data/teas.ts';

/** The project as it is now is the end of the story, so everything before is told backwards. */
function tell(now: Tree, today: number) {
  const oneCup = (text: string) =>
    without(text, '/** Each cup after', 'function roundToFive')
      .replace('tea: Tea, cup = 1', 'tea: Tea')
      .replace('base + extraForCup(cup)', 'base')
      .replace('strong: 1.2,', 'strong: 1.25,');
  const head = edit(now, {
    [steep]: oneCup,
    [brews]: (t) =>
      without(t, 'export function countToday', 'function isBrew').replace('KEEP = 20', 'KEEP = 10'),
    [log]: (t) =>
      t.replace('type Brew, countToday', 'type Brew').replace('{countToday(brews)} today', 'Lately'),
    [styles]: (t) => t.replace('gap: 0.5rem', 'gap: 0.75rem').replace('#2f7d5b', '#3b8f6a'),
    'src/lib/beep.ts':
      "/** One short beep, from before there was a chime. */\nexport const beep = () => '\\u0007';\n",
    'tools/import_teas.py': null,
  });
  const beforeTimes = edit(head, {
    'src/lib/clock.ts': (t) => without(t, '/** "Today, 4:05 PM"', 'function twoDigits'),
    [log]: (t) =>
      t
        .replace("import { formatWhen } from '../lib/clock';\n", '')
        .replace('{formatWhen(brew.at)}', '{brew.at}'),
  });
  const beforeRound = edit(beforeTimes, {
    [steep]: (t) =>
      without(`${t}\0`, '\nfunction roundToFive', '\0')
        .replace('\0', '')
        .replace('roundToFive(base)', 'base'),
  });
  const beforeChime = edit(beforeRound, {
    'src/lib/chime.ts': null,
    'src/lib/announce.ts': (t) =>
      t.replace("import { playChime } from './chime';\n\n", '').replace('  playChime();\n', ''),
  });
  const beforeTell = edit(beforeChime, {
    'src/lib/announce.ts': null,
    'src/App.tsx': (t) =>
      t
        .replace("import { announce } from './lib/announce';\n", '')
        .replace(`    announce(\`\${tea.name} is ready\`);\n`, ''),
  });
  const beforeBrews = edit(beforeTell, {
    [brews]: null,
    [log]: null,
    'src/lib/store.ts': null,
    'src/App.tsx': (t) =>
      t
        .replace("import { BrewLog } from './components/BrewLog';\n", '')
        .replace("import { addBrew, loadBrews } from './lib/brews';\n", '')
        .replace('      <BrewLog brews={brews} />\n', ''),
  });
  const beforeShelf = edit(beforeBrews, { 'src/components/TeaShelf.tsx': null });
  const favorite = edit(beforeTimes, {
    [teas]: (t) => t.replace('  strength: Strength;\n', '  strength: Strength;\n  favorite?: boolean;\n'),
    'src/lib/favorites.ts':
      "import type { Tea } from '../data/teas';\nimport { readStore, writeStore } from './store';\n\nconst KEY = 'kettle.favorite';\n\nexport function favoriteTea(): string | null {\n  return readStore<string | null>(KEY, null);\n}\n\nexport function setFavorite(tea: Tea): void {\n  writeStore(KEY, tea.id);\n}\n",
  });
  const stronger = edit(favorite, { [steep]: (t) => t.replace('strong: 1.25,', 'strong: 1.4,') });
  const spelling = edit(beforeTimes, {
    'README.md': (t) => t.replace('A small tea timer.', 'A small timer for tea.'),
  });

  const commits = new Map<string, Stored>();
  const add = (
    title: string,
    tree: Tree,
    hoursAgo: number,
    parents: string[],
    by: { name: string; email: string } = ME,
    body?: string,
  ) => {
    const id = idOf(title);
    const at = new Date(today - hoursAgo * HOUR).toISOString();
    commits.set(id, { id, parents, title, body, author: by.name, email: by.email, at, tree });
    return id;
  };
  const c1 = add('A timer that counts down', beforeShelf, 24 * 12, []);
  const c2 = add('Pick a tea from a shelf', beforeBrews, 24 * 11, [c1]);
  const c3 = add('Remember what was brewed', beforeTell, 24 * 9, [c2]);
  const c4 = add('Say when the tea is ready', beforeChime, 24 * 8, [c3], NOOR);
  const c5 = add('Three soft notes instead of a beep', beforeRound, 24 * 7, [c4], NOOR);
  const c6 = add(
    'Round steeping times to five seconds',
    edit(beforeTimes, onlyIn(beforeTell, beforeTimes)),
    24 * 6,
    [c3],
  );
  const c7 = add('Merge branch chime', beforeTimes, 24 * 5, [c6, c5]);
  const c8 = add(
    'Keep a favorite tea',
    favorite,
    30,
    [c7],
    NOOR,
    'It stays in the browser, next to the list of brews.\nNothing shows it yet.',
  );
  const c9 = add('A stronger strong', stronger, 27, [c8], NOOR);
  const c10 = add('Say it is a timer for tea', spelling, 25, [c7], NOOR);
  const lighter = edit(head, { [styles]: (t) => t.replace('#3b8f6a', '#4fa37e') });
  const c11 = add('Show when each tea was brewed', lighter, 5, [c7]);
  const c12 = add(
    'A darker green for the ring',
    head,
    3,
    [c11],
    ME,
    'It was hard to see in a bright kitchen.',
  );
  return {
    commits,
    local: new Map([
      ['main', c12],
      ['favorite-tea', c9],
      ['chime', c5],
    ]),
    remote: new Map([
      ['main', c10],
      ['favorite-tea', c8],
      ['bigger-dial', c7],
    ]),
    tags: new Map([['v0.9', c7]]),
    head,
    // Part of one file is chosen and part of it isn't, which is what single lines are for.
    index: edit(head, {
      [brews]: now.get(brews) ?? null,
      [log]: now.get(log) ?? null,
      [steep]: (t) => t.replace('strong: 1.25,', 'strong: 1.2,'),
    }),
  };
}
/** Files that only the second one has, taken out. */
const onlyIn = (first: Tree, second: Tree): Record<ProjectPath, null> =>
  Object.fromEntries([...second.keys()].filter((p) => !first.has(p)).map((p) => [p, null]));

export function pretendGit(
  emitter: Emitter,
  project: () => OpenProject | null,
  story: GitStory = 'ready',
): GitApi {
  let of: OpenProject | null = null;
  let commits = new Map<string, Stored>();
  let local = new Map<string, string>();
  let remote = new Map<string, string>();
  let tags = new Map<string, string>();
  let branch = 'main';
  let index: Tree = new Map();
  let clashes = new Map<ProjectPath, { ours: string; theirs: string }>();
  let merging: string | null = null;
  let shelf: Shelved[] = [];
  let remotes: GitReady['remotes'] = [];
  let me: GitReady['me'];
  let stage: 'told' | 'no-repository' | 'held' | 'reading' | 'no-program' = 'told';
  let version = 0;
  let stopped = false;
  let starting: Promise<void> | null = null;

  const need = () => {
    const open = project();
    if (!open) throw new AppError('no-project', 'Open a project first.');
    return open;
  };
  const work = async (): Promise<Tree> => {
    const { folder, files } = need();
    const tree = new Map<ProjectPath, string>();
    for (const path of await files.all()) {
      const bytes = await folder.read(path);
      if (bytes) tree.set(path, new TextDecoder().decode(bytes));
    }
    return tree;
  };
  /** Puts files on the disk and tells the rest of the app, the way git changing them would. */
  const put = async (next: Tree) => {
    const open = need();
    const now = await work();
    const changes: Parameters<OpenProject['changed']>[0] = [];
    const actor = { kind: 'you' as const };
    for (const path of new Set([...now.keys(), ...next.keys()])) {
      const text = next.get(path);
      const mark = markOf(now.get(path), text);
      if (!mark) continue;
      if (text === undefined) await open.folder.remove(path);
      else await open.folder.write(path, new TextEncoder().encode(text));
      changes.push({
        path,
        kind: 'file',
        type: mark === 'moved' || mark === 'kind-changed' ? 'changed' : mark,
        actor,
      });
    }
    if (changes.length > 0) await open.changed(changes);
  };

  const headId = () => local.get(branch) ?? null;
  const headTree = (): Tree => commits.get(headId() ?? '')?.tree ?? new Map();
  const above = (from: string | null | undefined) => {
    const seen = new Set<string>();
    const queue = from ? [from] : [];
    while (queue.length > 0) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(commits.get(id)?.parents ?? []));
    }
    return seen;
  };
  const apart = (a: string | null | undefined, b: string | null | undefined) => {
    const [mine, theirs] = [above(a), above(b)];
    return {
      ahead: [...mine].filter((id) => !theirs.has(id)).length,
      behind: [...theirs].filter((id) => !mine.has(id)).length,
    };
  };

  async function state(): Promise<GitState> {
    if (!project()) return { kind: 'no-project' };
    await start();
    if (stage === 'held') {
      return {
        kind: 'held',
        why: ['core.fsmonitor = tools/watch.sh', 'filter.tidy.clean = node tools/tidy.mjs'],
      };
    }
    if (stage !== 'told') return { kind: stage };
    const [head, now] = [headTree(), await work()];
    const files: GitFile[] = [];
    for (const path of [...new Set([...head.keys(), ...index.keys(), ...now.keys()])].sort()) {
      const [a, b, c] = [head.get(path), index.get(path), now.get(path)];
      const chosen = markOf(a, b);
      const open = b === undefined && c !== undefined ? 'new' : markOf(b, c);
      const clash = clashes.has(path) ? ('both-changed' as const) : undefined;
      if (!chosen && !open && !clash) continue;
      const lines = [...piecesOf(a ?? null, b ?? null), ...piecesOf(b ?? null, c ?? null)].flatMap(
        (p) => p.lines,
      );
      files.push({
        path,
        chosen: clash ? null : chosen,
        open: clash ? 'changed' : open,
        ...(clash ? { clash } : {}),
        plus: lines.filter((l) => l.kind === 'added').length,
        minus: lines.filter((l) => l.kind === 'removed').length,
      });
    }
    const made = story === 'many' ? 400 : 0;
    for (let i = 0; i < made; i++) {
      files.push({
        path: `generated/part-${String(i).padStart(3, '0')}.ts`,
        chosen: null,
        open: 'new',
        plus: 12,
        minus: 0,
      });
    }
    const upstream = remote.has(branch) ? `${SERVER}/${branch}` : undefined;
    return {
      kind: 'ready',
      version,
      branch,
      head: headId(),
      upstream,
      ...(upstream ? apart(headId(), remote.get(branch)) : { ahead: 0, behind: 0 }),
      files,
      ...(made > 0 ? { more: 2_600 } : {}),
      ...(merging ? { middle: { of: 'merge' as const, theirs: merging } } : {}),
      remotes,
      shelf: shelf.map(({ id, title, at, tree, base }) => ({
        id,
        title,
        at,
        files: [...new Set([...tree.keys(), ...base.keys()])].filter((p) => tree.get(p) !== base.get(p))
          .length,
      })),
      me,
    };
  }
  async function start() {
    const open = project();
    if (!open || of === open) return starting ?? undefined;
    of = open;
    starting = (async () => {
      const now = await work();
      const told = tell(now, Date.now());
      ({ commits, local, remote, tags, index } = told);
      branch = 'main';
      clashes = new Map();
      merging = null;
      remotes = [
        {
          name: SERVER,
          address: 'https://example.com/tea/kettle.git',
          page: 'https://example.com/tea/kettle',
        },
      ];
      me = story === 'nameless' ? undefined : ME;
      stage = ['held', 'reading', 'no-repository', 'no-program'].includes(story)
        ? (story as typeof stage)
        : 'told';
      shelf = [
        {
          id: 'shelf-1',
          title: 'Trying a bigger dial',
          at: new Date(Date.now() - 26 * HOUR).toISOString(),
          base: told.head,
          tree: edit(told.head, { [styles]: (t) => t.replace('font-size: 3rem', 'font-size: 4rem') }),
        },
      ];
      if (story === 'clean' || story === 'clash') {
        index = told.head;
        await put(told.head);
      }
      if (story === 'clash') {
        // Both sides chose another number for the same line.
        const ours = edit(told.head, { [steep]: (t) => t.replace('strong: 1.25,', 'strong: 1.3,') });
        const id = idOf('A stronger cup');
        commits.set(id, {
          id,
          parents: [local.get('main')!],
          title: 'A little stronger',
          author: ME.name,
          email: ME.email,
          at: new Date(Date.now() - HOUR).toISOString(),
          tree: ours,
        });
        local.set('main', id);
        index = ours;
        await put(ours);
        await bring('favorite-tea');
      }
    })();
    await starting;
  }
  let soon: ReturnType<typeof setTimeout> | undefined;
  emitter.on('files:changed', () => {
    clearTimeout(soon);
    // The project can be closed before the answer is there.
    soon = setTimeout(() => void (project() && of ? changed().catch(() => {}) : undefined), 60);
  });
  const changed = async () => {
    version++;
    const next = await state();
    emitter.emit('git:changed', next);
    return next;
  };
  /** Runs something that takes a moment, with a line that says how far it is. */
  const slowly = async <T>(doing: GitBusy['doing'], words: string[], run: () => Promise<T>): Promise<T> => {
    stopped = false;
    try {
      for (const one of words) {
        emitter.emit('git:busy', { doing, words: one, mayStop: true });
        await new Promise((resolve) => setTimeout(resolve, 260));
        if (stopped) throw new AppError('stopped', 'Stopped. Nothing was changed.');
      }
      return await run();
    } finally {
      emitter.emit('git:busy', null);
      await changed();
    }
  };

  const baseOf = (a: string, b: string): Tree => {
    const [mine, theirs] = [above(a), above(b)];
    const shared = [...mine].filter((id) => theirs.has(id));
    const newest = shared.sort((x, y) =>
      (commits.get(y)?.at ?? '').localeCompare(commits.get(x)?.at ?? ''),
    )[0];
    return commits.get(newest ?? '')?.tree ?? new Map();
  };
  const commitNow = (
    title: string,
    body: string | undefined,
    tree: Tree,
    parents: string[],
    by = me ?? ME,
  ) => {
    const id = idOf(`${title}${commits.size}${Date.now()}`);
    commits.set(id, {
      id,
      parents,
      title,
      body,
      author: by.name,
      email: by.email,
      at: new Date().toISOString(),
      tree,
    });
    local.set(branch, id);
    return id;
  };
  /** Whole files are enough for a story: a file that both changed is a clash. */
  async function bring(name: string): Promise<{ clashes: ProjectPath[] }> {
    const theirsId = local.get(name) ?? remote.get(name.replace(`${SERVER}/`, ''));
    const oursId = headId();
    if (!theirsId || !oursId) throw new AppError('no-branch', `There's no branch called ${name}.`);
    if (above(oursId).has(theirsId)) return { clashes: [] };
    const [ours, theirs, base] = [headTree(), commits.get(theirsId)!.tree, baseOf(oursId, theirsId)];
    const now = await work();
    const next = new Map(ours);
    clashes = new Map();
    for (const path of new Set([...theirs.keys(), ...base.keys()])) {
      const [a, o, b] = [ours.get(path), base.get(path), theirs.get(path)];
      if (b === o || a === b) continue;
      if (a !== o && a !== undefined && b !== undefined) clashes.set(path, { ours: a, theirs: b });
      else if (b === undefined) next.delete(path);
      else next.set(path, b);
    }
    // What was open before stays open.
    const disk = new Map(next);
    for (const path of new Set([...now.keys(), ...ours.keys()])) {
      const mine = now.get(path);
      if (mine === ours.get(path)) continue;
      if (mine === undefined) disk.delete(path);
      else disk.set(path, mine);
    }
    for (const [path, { ours: a, theirs: b }] of clashes) disk.set(path, marked(a, b, branch, name));
    index = next;
    if (clashes.size > 0) merging = name;
    else if (above(theirsId).has(oursId)) local.set(branch, theirsId);
    else commitNow(`Merge branch ${name}`, undefined, next, [oursId, theirsId]);
    await put(disk);
    return { clashes: [...clashes.keys()] };
  }

  const toCommit = (c: Stored): GitCommit => {
    const { tree: _tree, ...rest } = c;
    const shared = [...remote.values()].some((id) => above(id).has(c.id));
    const names = [
      ...[...local].filter(([, id]) => id === c.id).map(([name]) => name),
      ...[...remote].filter(([, id]) => id === c.id).map(([name]) => `${SERVER}/${name}`),
    ];
    return {
      ...rest,
      branches: names,
      tags: [...tags].filter(([, id]) => id === c.id).map(([n]) => n),
      shared,
    };
  };
  const theCommit = (id: string) => {
    const found = commits.get(id) ?? [...commits.values()].find((c) => c.id.startsWith(id));
    if (!found) throw new AppError('no-commit', "That commit isn't here.");
    return found;
  };
  const between = (path: ProjectPath, a: string | undefined, b: string | undefined): GitChange => ({
    path,
    before: a ?? null,
    after: b ?? null,
    pieces: piecesOf(a ?? null, b ?? null),
  });
  /** Newest first, and never a commit before the ones that follow it. */
  const inOrder = (from: Iterable<string>) => {
    const wanted = new Set([...from].flatMap((id) => [...above(id)]));
    const waiting = new Map<string, number>();
    for (const id of wanted)
      for (const p of commits.get(id)?.parents ?? []) waiting.set(p, (waiting.get(p) ?? 0) + 1);
    const ready = [...wanted].filter((id) => !waiting.get(id)).map((id) => commits.get(id)!);
    const out: Stored[] = [];
    while (ready.length > 0) {
      ready.sort((a, b) => a.at.localeCompare(b.at));
      const next = ready.pop()!;
      out.push(next);
      for (const p of next.parents) {
        const left = (waiting.get(p) ?? 1) - 1;
        waiting.set(p, left);
        if (left === 0) ready.push(commits.get(p)!);
      }
    }
    return out;
  };
  const safely = async (label: string) => {
    const moment = await need()
      .history.checkpoint(label)
      .catch(() => null);
    return { momentId: moment?.id ?? null };
  };
  const setIndex = (path: ProjectPath, text: string | undefined) => {
    const next = new Map(index);
    if (text === undefined) next.delete(path);
    else next.set(path, text);
    index = next;
  };
  const isTaken = (piece: string, lines?: number[]) => (p: GitPiece, i: number) =>
    p.id === piece && (!lines || lines.includes(i));

  return {
    state,
    refresh: changed,
    trust: async () => {
      stage = 'told';
      return changed();
    },
    init: async () => {
      await start();
      stage = 'told';
      commits = new Map();
      local = new Map();
      remote = new Map();
      tags = new Map();
      index = new Map();
      shelf = [];
      remotes = [];
      return changed();
    },
    setMe: async ({ name, email }) => {
      me = { name, email };
      await changed();
    },
    change: async (path, side) =>
      side === 'chosen'
        ? between(path, headTree().get(path), index.get(path))
        : between(path, index.get(path), (await work()).get(path)),
    choose: async (paths) => {
      const now = await work();
      for (const path of paths) setIndex(path, now.get(path));
      await changed();
    },
    unchoose: async (paths) => {
      for (const path of paths) setIndex(path, headTree().get(path));
      await changed();
    },
    choosePart: async (path, side, { piece, lines }) => {
      const taken = isTaken(piece, lines);
      if (side === 'open') {
        const before = index.get(path) ?? '';
        setIndex(path, takeSome(before, piecesOf(before, (await work()).get(path) ?? ''), taken));
      } else {
        const before = headTree().get(path) ?? '';
        const left = takeSome(before, piecesOf(before, index.get(path) ?? ''), (p, i) => !taken(p, i));
        setIndex(path, left === '' && !headTree().has(path) ? undefined : left);
      }
      await changed();
    },
    drop: async (paths) => {
      const kept = await safely('Before throwing changes away');
      const next = new Map(await work());
      for (const path of paths) {
        const text = index.get(path);
        if (text === undefined) next.delete(path);
        else next.set(path, text);
      }
      await put(next);
      await changed();
      return kept;
    },
    dropPart: async (path, { piece, lines }) => {
      const kept = await safely('Before throwing changes away');
      const now = await work();
      const before = index.get(path) ?? '';
      const taken = isTaken(piece, lines);
      const text = takeSome(before, piecesOf(before, now.get(path) ?? ''), (p, i) => !taken(p, i));
      await put(new Map(now).set(path, text));
      await changed();
      return kept;
    },
    commit: async ({ message, again, all }) => {
      if (!me) throw new AppError('no-name', "Git doesn't know who you are yet.");
      if (clashes.size > 0) throw new AppError('clashes', 'Settle the files both sides changed first.');
      const [title = '', ...rest] = message.trim().split('\n');
      if (!title) throw new AppError('no-message', 'A commit needs a message.');
      if (all) index = await work();
      const last = commits.get(headId() ?? '');
      const parents = again ? (last?.parents ?? []) : headId() ? [headId()!] : [];
      const id = commitNow(title, rest.join('\n').trim() || undefined, index, parents);
      await changed();
      return toCommit(commits.get(id)!);
    },
    uncommit: async () => {
      const parent = commits.get(headId() ?? '')?.parents[0];
      if (!parent) throw new AppError('first', "This is the first commit, so there's nothing before it.");
      local.set(branch, parent);
      await changed();
    },
    suggestMessage: async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        message:
          'Count the cups of today\n\nThe log says how many teas there were today, and keeps the last 20.',
      };
    },
    branches: async () => {
      await start();
      const list = [...local].map(([name, id]): GitBranch => {
        const c = commits.get(id)!;
        const there = remote.get(name);
        const gone = name === 'chime';
        return {
          name,
          current: name === branch,
          ...(there ? { upstream: `${SERVER}/${name}`, ...apart(id, there) } : {}),
          ...(gone ? { upstream: `${SERVER}/${name}`, gone } : {}),
          id,
          title: c.title,
          at: c.at,
        };
      });
      const others = [...remote]
        .filter(([name]) => !local.has(name))
        .map(([name, id]): GitBranch => {
          const c = commits.get(id)!;
          return { name: `${SERVER}/${name}`, current: false, remote: true, id, title: c.title, at: c.at };
        });
      return [...list, ...others].sort((a, b) => b.at.localeCompare(a.at));
    },
    switchTo: async (name, options = {}) =>
      slowly('switch', [`Switching to ${name}`], async () => {
        const short = name.replace(`${SERVER}/`, '');
        if (options.create) {
          if (local.has(name)) throw new AppError('taken', `There's a branch called ${name} already.`);
          const from = options.from ? (local.get(options.from) ?? theCommit(options.from).id) : headId();
          if (from) local.set(name, from);
        } else if (!local.has(short) && remote.has(short)) local.set(short, remote.get(short)!);
        const target = commits.get(local.get(short) ?? '')?.tree;
        if (!target) throw new AppError('no-branch', `There's no branch called ${name}.`);
        const [now, head] = [await work(), headTree()];
        const open = [...new Set([...now.keys(), ...head.keys()])].filter((p) => now.get(p) !== head.get(p));
        const next = new Map(target);
        if (options.open === 'shelve' && open.length > 0) {
          shelf = [
            {
              id: `shelf-${Date.now()}`,
              title: `Open changes on ${branch}`,
              at: new Date().toISOString(),
              tree: now,
              base: head,
            },
            ...shelf,
          ];
        } else {
          for (const path of open) {
            const mine = now.get(path);
            if (mine === undefined) next.delete(path);
            else next.set(path, mine);
          }
        }
        branch = short;
        index = target;
        await put(next);
      }),
    renameBranch: async (from, to) => {
      const id = local.get(from);
      if (!id) return;
      if (local.has(to)) throw new AppError('taken', `There's a branch called ${to} already.`);
      local.delete(from);
      local.set(to, id);
      if (branch === from) branch = to;
      await changed();
    },
    removeBranch: async (name, force) => {
      const others = [...local].filter(([n]) => n !== name).map(([, id]) => id);
      const kept = new Set([...others, ...remote.values()].flatMap((id) => [...above(id)]));
      if (!force && !kept.has(local.get(name) ?? '')) {
        throw new AppError('not-merged', `${name} has commits that are nowhere else.`);
      }
      local.delete(name);
      await changed();
    },
    merge: (name) => slowly('merge', [`Bringing in ${name}`], () => bring(name)),
    settle: async (path, how) => {
      const both = clashes.get(path);
      if (!both) return;
      const now = await work();
      const text = how === 'by-hand' ? (now.get(path) ?? '') : both[how];
      await put(new Map(now).set(path, text));
      clashes.delete(path);
      setIndex(path, text);
      await changed();
    },
    finish: async (how) => {
      if (how === 'give-up') {
        index = headTree();
        await put(headTree());
      } else {
        if (clashes.size > 0) throw new AppError('clashes', 'Settle the files both sides changed first.');
        const theirs = local.get(merging ?? '');
        commitNow(`Merge branch ${merging}`, undefined, index, [headId()!, ...(theirs ? [theirs] : [])]);
      }
      clashes = new Map();
      merging = null;
      await changed();
      return { clashes: [] };
    },
    fetch: () => slowly('fetch', ['Asking the server', 'Reading what is new'], async () => {}),
    pull: () =>
      slowly('pull', ['Asking the server', 'Getting 1 commit'], async () => {
        const answer = await bring(`${SERVER}/${branch}`);
        return answer;
      }),
    push: (options) =>
      slowly('push', ['Packing 2 commits', 'Sending 35%', 'Sending 80%'], async () => {
        if (remotes.length === 0) throw new AppError('no-server', 'Add a server first.');
        const there = remote.get(branch);
        if (there && !options?.replace && !above(headId()).has(there)) {
          throw new AppError(
            'behind',
            "The server has commits you don't have yet.",
            'Get them first, then send yours.',
          );
        }
        remote.set(branch, headId()!);
      }),
    addRemote: async (name, address) => {
      remotes = [...remotes, { name, address }];
      await changed();
    },
    removeRemote: async (name) => {
      remotes = remotes.filter((r) => r.name !== name);
      await changed();
    },
    cancel: async () => {
      stopped = true;
    },
    log: async (query = {}) => {
      await start();
      const tips = query.of
        ? [
            local.get(query.of) ??
              remote.get(query.of.replace(`${SERVER}/`, '')) ??
              tags.get(query.of) ??
              query.of,
          ]
        : [...local.values(), ...remote.values(), ...tags.values()];
      const words = query.text?.toLowerCase();
      let list = inOrder(tips).filter(
        (c) =>
          (!words || `${c.title} ${c.body ?? ''} ${c.author} ${c.id}`.toLowerCase().includes(words)) &&
          (!query.path || c.tree.get(query.path) !== commits.get(c.parents[0] ?? '')?.tree.get(query.path)),
      );
      if (query.before) list = list.slice(list.findIndex((c) => c.id === query.before) + 1);
      const limit = query.limit ?? 200;
      return { commits: list.slice(0, limit).map(toCommit), more: list.length > limit };
    },
    show: async (id) => {
      const c = theCommit(id);
      const before = commits.get(c.parents[0] ?? '')?.tree ?? new Map<string, string>();
      const files = [...new Set([...before.keys(), ...c.tree.keys()])].sort().flatMap((path) => {
        const mark = markOf(before.get(path), c.tree.get(path));
        if (!mark) return [];
        const lines = piecesOf(before.get(path) ?? null, c.tree.get(path) ?? null).flatMap((p) => p.lines);
        const count = (kind: string) => lines.filter((l) => l.kind === kind).length;
        return [{ path, mark, plus: count('added'), minus: count('removed') }];
      });
      return { ...toCommit(c), files, symbols: [] };
    },
    changeIn: async (id, path) => {
      const c = theCommit(id);
      return between(path, commits.get(c.parents[0] ?? '')?.tree.get(path), c.tree.get(path));
    },
    revert: async (id) => {
      const c = theCommit(id);
      const before = commits.get(c.parents[0] ?? '')?.tree ?? new Map<string, string>();
      const [head, now] = [headTree(), await work()];
      const next = new Map(head);
      const disk = new Map(now);
      for (const path of new Set([...before.keys(), ...c.tree.keys()])) {
        const [a, b] = [before.get(path), c.tree.get(path)];
        if (a === b) continue;
        if (head.get(path) !== b || now.get(path) !== b) {
          throw new AppError(
            'later-changes',
            "Later changes are in the way, so this commit can't be taken out by itself.",
          );
        }
        for (const tree of [next, disk]) {
          if (a === undefined) tree.delete(path);
          else tree.set(path, a);
        }
      }
      commitNow(`Take out "${c.title}"`, `This takes out commit ${c.id.slice(0, 7)}.`, next, [headId()!]);
      index = next;
      await put(disk);
      await changed();
      return { clashes: [] };
    },
    tag: async (name, id) => {
      if (tags.has(name)) throw new AppError('taken', `There's a tag called ${name} already.`);
      tags.set(name, id);
      await changed();
    },
    blame: async (path) => {
      const committed = headTree().get(path)?.split('\n');
      const text = (await work()).get(path);
      if (text === undefined || !committed) return [];
      // The first commit from the top in which a line was new, one line at a time.
      const line = [...above(headId())]
        .map((id) => commits.get(id)!)
        .sort((a, b) => a.at.localeCompare(b.at));
      // Lines that aren't in a commit yet are nobody's.
      return text.split('\n').flatMap((words, i) => {
        if (!committed.includes(words)) return [];
        const by = line.find((c) => c.tree.get(path)?.split('\n').includes(words)) ?? line.at(-1)!;
        return [{ line: i + 1, lines: 1, id: by.id, title: by.title, author: by.author, at: by.at }];
      });
    },
    shelve: async (title) => {
      const [now, head] = [await work(), headTree()];
      shelf = [
        {
          id: `shelf-${Date.now()}`,
          title: title || `Open changes on ${branch}`,
          at: new Date().toISOString(),
          tree: now,
          base: head,
        },
        ...shelf,
      ];
      index = head;
      await put(head);
      await changed();
    },
    unshelve: async (id) => {
      const one = shelf.find((s) => s.id === id);
      if (!one) return { clashes: [] };
      const next = new Map(await work());
      for (const path of new Set([...one.tree.keys(), ...one.base.keys()])) {
        const mine = one.tree.get(path);
        if (mine === one.base.get(path)) continue;
        if (mine === undefined) next.delete(path);
        else next.set(path, mine);
      }
      shelf = shelf.filter((s) => s !== one);
      await put(next);
      await changed();
      return { clashes: [] };
    },
    dropShelf: async (id) => {
      shelf = shelf.filter((s) => s.id !== id);
      await changed();
    },
  };
}

/** Two versions of one file the way git writes them, with only the lines that differ between the marks. */
function marked(ours: string, theirs: string, here: string, there: string): string {
  const [a, b] = [ours.split('\n'), theirs.split('\n')];
  let start = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return [
    ...a.slice(0, start),
    `<<<<<<< ${here}`,
    ...a.slice(start, a.length - end),
    '=======',
    ...b.slice(start, b.length - end),
    `>>>>>>> ${there}`,
    ...a.slice(a.length - end),
  ].join('\n');
}

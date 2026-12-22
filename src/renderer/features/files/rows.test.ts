import { describe, expect, it } from 'vitest';
import type { Actor, FileEntry, Focus, Moment } from '../../../shared';
import { folderOf } from '../../../shared';
import { fileKind } from './icons';
import { liveIn, newsAt } from './marks';
import {
  areaRows,
  checkTyped,
  findRows,
  friendlyName,
  lastChanges,
  placesOf,
  type Row,
  recentRows,
  stemLength,
  treeRows,
} from './rows';
import { piecesOf, resultRows } from './searchState';

/** `a/b.ts`, `a/` for a folder, and `!` in front for ignored. */
function listing(...paths: string[]): Record<string, FileEntry[]> {
  const folders: Record<string, FileEntry[]> = { '': [] };
  const put = (path: string, kind: FileEntry['kind'], ignored: boolean) => {
    const folder = folderOf(path);
    if (folder !== '' && !folders[folder]) put(folder, 'folder', false);
    if (kind === 'folder') folders[path] ??= [];
    if (folders[folder]?.some((entry) => entry.path === path)) return;
    const name = path.slice(path.lastIndexOf('/') + 1);
    folders[folder]?.push({ path, name, kind, size: 0, modifiedAt: 0, ignored, isLink: false });
  };
  for (const typed of paths) {
    const ignored = typed.startsWith('!');
    const path = typed.replace(/^!/, '').replace(/\/$/, '');
    put(path, typed.endsWith('/') ? 'folder' : 'file', ignored);
  }
  return folders;
}
const show = (rows: Row[]) =>
  rows.map((r) => `${'  '.repeat(r.depth)}${r.kind === 'group' ? '# ' : ''}${r.names.join(' / ')}`);
const base = { open: new Set<string>(), showIgnored: false, exception: null, naming: null };

describe('folders', () => {
  it('shows what is open and leaves ignored files out', () => {
    const folders = listing('src/a.ts', 'src/b/c.ts', '!dist/', '!.env', 'z.ts');
    expect(show(treeRows({ ...base, folders, open: new Set(['src']) }))).toEqual([
      'src',
      '  a.ts',
      '  b',
      'z.ts',
    ]);
    expect(show(treeRows({ ...base, folders, showIgnored: true }))).toEqual(['src', 'dist', '.env', 'z.ts']);
    expect(show(treeRows({ ...base, folders, exception: '.env' }))).toEqual(['src', '.env', 'z.ts']);
  });
  it('joins folders that hold nothing but one folder', () => {
    const folders = listing('a/b/c/x.ts', 'a/b/c/y.ts', '!a/b/ignored.log');
    const rows = treeRows({ ...base, folders, open: new Set(['a/b/c']) });
    expect(show(rows)).toEqual(['a / b / c', '  x.ts', '  y.ts']);
    expect(rows[0]).toMatchObject({ key: 'a/b/c', open: true });
    expect(show(treeRows({ ...base, folders, showIgnored: true }))).toEqual(['a / b']);
  });
  it('takes a joined row apart where something new is being named', () => {
    const folders = listing('a/b/x.ts');
    const naming = { kind: 'new-file' as const, folder: 'a' };
    const rows = treeRows({ ...base, folders, open: new Set(['a']), naming });
    expect(rows.map((r) => [r.kind, r.path, r.depth])).toEqual([
      ['folder', 'a', 0],
      ['naming', 'a', 1],
      ['folder', 'a/b', 1],
    ]);
  });
  it('counts brothers and sisters', () => {
    const rows = treeRows({ ...base, folders: listing('a/x.ts', 'a/y.ts', 'b.ts'), open: new Set(['a']) });
    expect(placesOf(rows).map(({ place, of }) => `${place}/${of}`)).toEqual(['1/2', '1/2', '2/2', '2/2']);
  });
  it('stays quick with 20,000 open files', () => {
    const paths = Array.from({ length: 20_000 }, (_, i) => `d${i % 200}/f${i}.ts`);
    const folders: Record<string, FileEntry[]> = { '': [] };
    const entry = { size: 0, modifiedAt: 0, ignored: false, isLink: false };
    for (const path of paths) {
      const folder = folderOf(path);
      if (!folders[folder]) {
        folders[folder] = [];
        folders['']?.push({ ...entry, path: folder, name: folder, kind: 'folder' });
      }
      folders[folder]?.push({ ...entry, path, name: path.slice(folder.length + 1), kind: 'file' });
    }
    const started = performance.now();
    expect(treeRows({ ...base, folders, open: new Set(Object.keys(folders)) })).toHaveLength(20_200);
    expect(findRows('f1234', paths)[0]?.path).toBe('d34/f1234.ts');
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('by what they are', () => {
  const files = [
    'src/components/A.tsx',
    'src/components/deep/B.tsx',
    'src/lib/c.ts',
    'README.md',
    'a.test.ts',
  ];
  const area = (name: string, folder: string) => ({
    id: folder,
    name,
    folder,
    files: files.filter((f) => f.startsWith(folder)),
  });
  it('uses the parts of the blueprint, then what the files are for', () => {
    const areas = [area('components', 'src/components'), area('Little helpers', 'src/lib')];
    const rows = areaRows(areas, files, new Set());
    expect(show(rows)).toEqual([
      ...['# Components', '  A.tsx', '  B.tsx', '# Little helpers', '  c.ts'],
      ...['# Tests', '  a.test.ts', '# Reading', '  README.md'],
    ]);
    expect(rows[0]?.hint).toBe('2');
    expect(rows[2]?.hint).toBe('deep');
    expect(show(areaRows(areas, files, new Set(['group:Components'])))[1]).toBe('# Little helpers');
  });
  it('leaves out files of a part that are gone, and never shows a file twice', () => {
    const twice = [area('one', 'src'), area('two', 'src')];
    expect(show(areaRows(twice, ['src/lib/c.ts'], new Set()))).toEqual(['# one', '  c.ts']);
  });
  it('turns folder names into words', () => {
    expect(friendlyName({ name: 'lib', folder: 'src/lib' })).toBe('Helpers');
    expect(friendlyName({ name: 'userProfile-page', folder: 'src/userProfile-page' })).toBe(
      'User profile page',
    );
    expect(friendlyName({ name: 'Screens', folder: 'src/views' })).toBe('Screens');
  });
});

const you: Actor = { kind: 'you' };
const agent: Actor = { kind: 'agent', agentId: 'a1', sessionId: 's1', name: 'Claude Code' };
let seq = 0;
const moment = (
  at: string,
  actor: Actor,
  files: Array<Partial<Moment['files'][number]> & { path: string }>,
): Moment => ({
  id: `m${++seq}`,
  seq,
  at,
  open: false,
  kind: 'edit',
  actor,
  title: '',
  pinned: false,
  files: files.map((f) => ({
    ...{ change: 'changed', before: null, after: null, plus: 0, minus: 0, binary: false, symbols: [] },
    ...f,
  })),
});
const now = new Date(2026, 11, 22, 15, 0);
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('recently changed', () => {
  const moments = [
    moment(ago(3), agent, [{ path: 'src/a.ts' }, { path: 'gone.ts', change: 'removed' }]),
    moment(ago(50), you, [{ path: 'src/a.ts' }, { path: 'new.ts', change: 'moved', from: 'old.ts' }]),
    moment(ago(60 * 5), you, [{ path: 'b.ts' }]),
    moment(ago(60 * 20), you, [{ path: 'c.ts' }]),
  ];
  const changes = lastChanges(moments);
  it('puts the newest first, in groups by when', () => {
    const files = new Set(['src/a.ts', 'new.ts', 'b.ts', 'c.ts']);
    const rows = recentRows(changes, files, new Set(), now);
    expect(show(rows)).toEqual([
      ...['# In the last hour', '  a.ts', '  gone.ts', '  new.ts'],
      ...['# Earlier today', '  b.ts', '# Yesterday', '  c.ts'],
    ]);
    expect(rows[2]?.removed).toEqual({ momentId: moments[0]?.id });
    expect(rows[0]?.hint).toBe('3');
  });
  it('marks folders with the newest change inside', () => {
    const news = newsAt(changes, now.getTime());
    expect(news.get('src')?.actor).toBe(agent);
    expect(news.has('b.ts')).toBe(false);
  });
  it('knows where agents are', () => {
    const focus: Focus = {
      ...{ sessionId: 's1', agentId: 'a1', at: ago(0), doing: 'edit', title: '' },
      path: 'src/lib/a.ts',
    };
    const live = liveIn({ s1: focus, s2: { ...focus, sessionId: 's2', doing: 'run' } });
    expect([...live.keys()]).toEqual(['src/lib/a.ts', 'src/lib', 'src']);
    expect(live.get('src')).toHaveLength(1);
  });
});

describe('finding by name', () => {
  const files = [
    'src/lib/clock.ts',
    'src/components/TimerDial.tsx',
    'docs/clock/other.md',
    'src/hooks/useCountdown.ts',
  ];
  it('matches names first, then folders', () => {
    const found = findRows('clock', files);
    expect(found.map((r) => r.path)).toEqual(['src/lib/clock.ts', 'docs/clock/other.md']);
    expect(found[0]?.hits).toEqual([0, 1, 2, 3, 4]);
    expect(findRows('td', files)[0]?.path).toBe('src/components/TimerDial.tsx');
    expect(findRows('lib/cl', files)[0]?.path).toBe('src/lib/clock.ts');
    expect(findRows(' ', files)).toEqual([]);
  });
});

describe('typing a name', () => {
  const siblings = [
    { name: 'a.ts', kind: 'file' as const },
    { name: 'lib', kind: 'folder' as const },
  ];
  it('says what is wrong before Enter does', () => {
    expect(checkTyped('b.ts', siblings)).toBeNull();
    expect(checkTyped('A.ts', siblings)).toBe("There's already something called a.ts here.");
    expect(checkTyped('A.ts', siblings, 'a.ts')).toBeNull();
    expect(checkTyped('lib/b.ts', siblings)).toBeNull();
    expect(checkTyped('lib/', siblings)).toBe("There's already something called lib here.");
    expect(checkTyped('a.ts/b.ts', siblings)).toBe('a.ts is a file, so nothing can go inside it.');
    expect(checkTyped('con', siblings)).toBe('Windows keeps the name con for itself.');
    expect(checkTyped('x/y', siblings, 'a.ts')).toMatch(/drag/);
  });
  it('selects the part people change', () => {
    expect(stemLength('steep.test.ts', false)).toBe(5);
    expect(stemLength('.env', false)).toBe(4);
    expect(stemLength('v1.2', true)).toBe(4);
  });
});

describe('icons', () => {
  it('goes by what a file is for', () => {
    const kinds = {
      'src/App.tsx': 'screen',
      'src/a.ts': 'code',
      'src/a.test.ts': 'test',
      'tools/test_a.py': 'test',
      'tools/a.py': 'script',
      'vite.config.ts': 'setup',
      'src/config.ts': 'code',
      '.env.local': 'secret',
      '.gitignore': 'git',
      '.prettierrc': 'setup',
      'package.json': 'package',
      'data/teas.json': 'data',
      LICENSE: 'words',
      constructor: 'other',
      'a.weird': 'other',
    };
    for (const [path, kind] of Object.entries(kinds)) expect(fileKind(path), path).toBe(kind);
  });
});

describe('search results', () => {
  const hit = (path: string, line: number, column: number, text: string, more = {}) => ({
    path,
    line: text,
    range: { start: { line, column }, end: { line, column: column + 3 } },
    ...more,
  });
  const none = new Set<string>();
  const hits = [
    hit('a.ts', 1, 2, '  tea and tea'),
    hit('a.ts', 1, 10, '  tea and tea'),
    hit('a.ts', 4, 0, 'tea'),
    hit('b.ts', 2, 0, 'tea'),
  ];
  it('puts matches on one line together', () => {
    const rows = resultRows({ hits, closed: none, leftOut: none });
    expect(rows.map((r) => r.key)).toEqual(['a.ts', 'a.ts:1', 'a.ts:4', 'b.ts', 'b.ts:2']);
    expect(rows[0]).toMatchObject({ count: 3 });
    expect(resultRows({ hits, closed: new Set(['a.ts']), leftOut: none })).toHaveLength(3);
    expect(resultRows({ hits, closed: none, leftOut: new Set(['a.ts:1', 'b.ts']) })).toHaveLength(2);
  });
  it('cuts a line into pieces around its matches', () => {
    expect(piecesOf(hits.slice(0, 2))).toEqual([
      { text: 'tea', hit: true },
      { text: ' and ' },
      { text: 'tea', hit: true },
    ]);
    const far = `${'x'.repeat(100)}tea!`;
    expect(piecesOf([hit('a.ts', 1, 100, far, { becomes: 'cup' })])).toEqual([
      { text: '…' },
      { text: 'x'.repeat(50) },
      { text: 'tea', hit: true, becomes: 'cup' },
      { text: '!' },
    ]);
  });
});

/** Turns what's known about the project into the rows on screen. No React, no api: easy to test. */
import fuzzysort from 'fuzzysort';
import { problemWithName, splitName } from '../../../core/files/names';
import type { Actor, Area, FileEdit, FileEntry, IsoTime, Moment, ProjectPath } from '../../../shared';
import { baseName, folderOf, isInside } from '../../../shared';
import { type FileKind, fileKind } from './icons';

export type Arrange = 'folders' | 'areas' | 'recent';

export interface Row {
  /** A file's or folder's path, or `group:...` for a heading. */
  key: string;
  kind: 'folder' | 'file' | 'group' | 'naming';
  path: ProjectPath;
  /** More than one when folders with nothing but one folder in them share a row. */
  names: string[];
  depth: number;
  open?: boolean;
  ignored?: boolean;
  isLink?: boolean;
  /** Quiet words after the name: the folder it's in, or how many files a group has. */
  hint?: string;
  /** Which letters matched, when finding. Indexes into the only name. */
  hits?: readonly number[];
  removed?: { momentId: string };
  at?: IsoTime;
}

export type Naming =
  { kind: 'new-file' | 'new-folder'; folder: ProjectPath } | { kind: 'rename'; path: ProjectPath };

// Folders

export interface TreeInput {
  folders: Readonly<Record<ProjectPath, FileEntry[]>>;
  open: ReadonlySet<ProjectPath>;
  showIgnored: boolean;
  /** An ignored file that was asked for by name shows anyway. */
  exception: ProjectPath | null;
  naming: Naming | null;
}
export const isVisible = (
  entry: Pick<FileEntry, 'path' | 'ignored'>,
  { showIgnored, exception }: Pick<TreeInput, 'showIgnored' | 'exception'>,
): boolean => !entry.ignored || showIgnored || (exception !== null && isInside(exception, entry.path));

export function treeRows(input: TreeInput): Row[] {
  const { folders, open, naming } = input;
  const rows: Row[] = [];
  const inside = (folder: ProjectPath) => folders[folder]?.filter((entry) => isVisible(entry, input));
  const visit = (folder: ProjectPath, depth: number) => {
    if (naming && naming.kind !== 'rename' && naming.folder === folder) {
      rows.push({ key: 'naming', kind: 'naming', path: folder, names: [''], depth });
    }
    for (const first of inside(folder) ?? []) {
      let entry = first;
      const names = [entry.name];
      if (entry.kind === 'folder') {
        // One folder inside another with nothing beside it is one step for a person.
        while (!entry.isLink && !(naming && naming.kind !== 'rename' && naming.folder === entry.path)) {
          const [only, ...others] = inside(entry.path) ?? [];
          if (!only || others.length > 0 || only.kind !== 'folder' || only.isLink) break;
          entry = only;
          names.push(entry.name);
        }
      }
      const isOpen = entry.kind === 'folder' && open.has(entry.path);
      rows.push({
        key: entry.path,
        kind: entry.kind,
        path: entry.path,
        names,
        depth,
        ignored: entry.ignored,
        isLink: entry.isLink,
        ...(entry.kind === 'folder' ? { open: isOpen } : {}),
      });
      if (isOpen) visit(entry.path, depth + 1);
    }
  };
  visit('', 0);
  return rows;
}

// By what they are

/** Folder names people know, in the words of someone explaining the project. */
const FRIENDLY: Record<string, string> = {
  src: 'Main code',
  app: 'App',
  components: 'Components',
  ui: 'Interface',
  pages: 'Pages',
  views: 'Screens',
  screens: 'Screens',
  routes: 'Pages',
  hooks: 'Hooks',
  lib: 'Helpers',
  libs: 'Helpers',
  utils: 'Helpers',
  util: 'Helpers',
  helpers: 'Helpers',
  api: 'API',
  server: 'Server',
  services: 'Services',
  store: 'State',
  stores: 'State',
  state: 'State',
  data: 'Data',
  db: 'Database',
  models: 'Data shapes',
  types: 'Types',
  styles: 'Styles',
  assets: 'Pictures and sounds',
  public: 'Public files',
  tests: 'Tests',
  test: 'Tests',
  __tests__: 'Tests',
  e2e: 'Tests',
  scripts: 'Scripts',
  tools: 'Tools',
  docs: 'Documents',
  config: 'Settings',
};
export function friendlyName(area: Pick<Area, 'name' | 'folder'>): string {
  const folder = baseName(area.folder);
  // The blueprint may already have a better name than the folder's.
  if (area.name !== folder && area.name !== area.folder) return area.name;
  const known = FRIENDLY[folder.toLowerCase()];
  if (known) return known;
  const words = folder
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase();
  return words === '' ? 'Main files' : (words[0] ?? '').toUpperCase() + words.slice(1);
}
/** Where a file goes that isn't in any part of the blueprint. */
const SHELVES: Array<{ name: string; kinds: FileKind[] }> = [
  { name: 'Tests', kinds: ['test'] },
  { name: 'Styles', kinds: ['style', 'font'] },
  { name: 'Pictures and sounds', kinds: ['picture', 'sound', 'video'] },
  { name: 'Data', kinds: ['data', 'table', 'database'] },
  { name: 'Reading', kinds: ['words', 'pdf'] },
  { name: 'Setup', kinds: ['setup', 'package', 'lock', 'git', 'secret', 'shell', 'markup'] },
  { name: 'Other code', kinds: ['screen', 'code', 'script'] },
  { name: 'Everything else', kinds: ['archive', 'other'] },
];
const shelfOf = new Map(SHELVES.flatMap(({ name, kinds }) => kinds.map((kind) => [kind, name] as const)));
export function areaRows(
  areas: readonly Area[],
  files: readonly ProjectPath[],
  closed: ReadonlySet<string>,
): Row[] {
  const left = new Set(files);
  const groups = new Map<string, ProjectPath[]>();
  const put = (name: string, path: ProjectPath) => {
    left.delete(path);
    const group = groups.get(name);
    if (group) group.push(path);
    else groups.set(name, [path]);
  };
  for (const area of areas) for (const path of area.files) if (left.has(path)) put(friendlyName(area), path);
  const shelves = new Map<string, ProjectPath[]>(SHELVES.map(({ name }) => [name, []]));
  for (const path of left) shelves.get(shelfOf.get(fileKind(path)) ?? 'Everything else')?.push(path);
  for (const [name, paths] of shelves) {
    if (paths.length > 0) groups.set(name, [...(groups.get(name) ?? []), ...paths]);
  }
  const rows: Row[] = [];
  for (const [name, paths] of groups) {
    const key = `group:${name}`;
    const open = !closed.has(key);
    rows.push({ key, kind: 'group', path: '', names: [name], depth: 0, open, hint: `${paths.length}` });
    if (!open) continue;
    const shared = commonFolder(paths);
    for (const path of paths) {
      const folder = folderOf(path);
      const hint = shared === '' ? folder : folder.slice(shared.length + 1);
      rows.push({ key: path, kind: 'file', path, names: [baseName(path)], depth: 1, ...(hint && { hint }) });
    }
  }
  return rows;
}
function commonFolder(paths: readonly ProjectPath[]): ProjectPath {
  let shared = folderOf(paths[0] ?? '');
  for (const path of paths) while (!isInside(path, shared)) shared = folderOf(shared);
  return shared;
}

// Recently changed

export interface LastChange {
  momentId: string;
  at: IsoTime;
  actor: Actor;
  change: FileEdit['change'];
}
/** The latest change to every file on the part of the timeline that's loaded, newest first. */
export function lastChanges(moments: readonly Moment[]): Map<ProjectPath, LastChange> {
  const last = new Map<ProjectPath, LastChange>();
  for (const moment of moments) {
    for (const file of moment.files) {
      const { id: momentId, at, actor } = moment;
      if (!last.has(file.path)) last.set(file.path, { momentId, at, actor, change: file.change });
      // The old name of a file that moved isn't a file that was removed.
      if (file.from && !last.has(file.from)) last.set(file.from, { momentId, at, actor, change: 'moved' });
    }
  }
  return last;
}
const HOUR = 3_600_000;
const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const dayAndMonth = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' });
function periodOf(at: IsoTime, now: Date): string {
  const date = new Date(at);
  if (now.getTime() - date.getTime() < HOUR) return 'In the last hour';
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight - date.getTime()) / (24 * HOUR));
  if (days <= 0) return 'Earlier today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? dayName.format(date) : dayAndMonth.format(date);
}
export function recentRows(
  changes: ReadonlyMap<ProjectPath, LastChange>,
  files: ReadonlySet<ProjectPath> | null,
  closed: ReadonlySet<string>,
  now: Date,
): Row[] {
  const rows: Row[] = [];
  let group: Row | undefined;
  let count = 0;
  for (const [path, { momentId, at, change }] of changes) {
    const there = files?.has(path) ?? change !== 'removed';
    if (!there && change !== 'removed') continue;
    const name = periodOf(at, now);
    if (group?.names[0] !== name) {
      const key: string = `group:${name}`;
      group = { key, kind: 'group', path: '', names: [name], depth: 0, open: !closed.has(key) };
      rows.push(group);
      count = 0;
    }
    group.hint = `${++count}`;
    if (!group.open) continue;
    const hint = folderOf(path);
    rows.push({
      key: path,
      kind: 'file',
      path,
      names: [baseName(path)],
      depth: 1,
      at,
      ...(hint && { hint }),
      ...(there ? {} : { removed: { momentId } }),
    });
  }
  return rows;
}

/** Which one of its brothers and sisters each row is, for people who hear the tree read aloud. */
export function placesOf(rows: readonly Row[]): Array<{ place: number; of: number }> {
  const places = rows.map(() => ({ place: 1, of: 1 }));
  const families: number[][] = [];
  const settle = (depth: number) => {
    for (const family of families.splice(depth)) {
      for (const [i, row] of family.entries()) places[row] = { place: i + 1, of: family.length };
    }
  };
  for (const [i, { depth }] of rows.entries()) {
    settle(depth + 1);
    const family = families[depth];
    if (family) family.push(i);
    else families[depth] = [i];
  }
  settle(0);
  return places;
}

// Finding by name

const MOST_FOUND = 200;
export function findRows(typed: string, files: readonly ProjectPath[]): Row[] {
  const wanted = typed.trim().replace(/\\/g, '/');
  if (wanted === '') return [];
  // Letters are matched in the name first. A slash means the folders count too.
  const byName = wanted.includes('/')
    ? []
    : fuzzysort.go(wanted, files, { key: baseName, limit: MOST_FOUND, threshold: 0.2 });
  const found = new Map<ProjectPath, readonly number[] | undefined>();
  for (const result of byName) found.set(result.obj, result.indexes);
  if (found.size < MOST_FOUND) {
    const byPath = fuzzysort.go(wanted, files as ProjectPath[], { limit: MOST_FOUND, threshold: 0.4 });
    for (const result of byPath) {
      if (found.size >= MOST_FOUND) break;
      const start = result.target.length - baseName(result.target).length;
      const inName = result.indexes.filter((i) => i >= start).map((i) => i - start);
      if (!found.has(result.target)) found.set(result.target, inName);
    }
  }
  return [...found].map(([path, hits]) => {
    const hint = folderOf(path);
    return { key: path, kind: 'file', path, names: [baseName(path)], depth: 0, hits, ...(hint && { hint }) };
  });
}

// Names while typing

/** What's wrong with a name while it's being typed, or null. `a/b.ts` makes the folder too. */
export function checkTyped(
  typed: string,
  siblings: readonly Pick<FileEntry, 'name' | 'kind'>[],
  renaming?: string,
): string | null {
  const parts = typed.replace(/\\/g, '/').split('/');
  if (renaming !== undefined && parts.length > 1) return 'To move it, drag it to another folder.';
  if (parts.length > 1 && parts.at(-1) === '') parts.pop();
  for (const part of parts) {
    const problem = problemWithName(part);
    if (problem) return problem;
  }
  const [first = ''] = parts;
  const twin = siblings.find(({ name }) => name.toLowerCase() === first.toLowerCase() && name !== renaming);
  if (!twin || (parts.length > 1 && twin.kind === 'folder')) return null;
  return parts.length > 1
    ? `${twin.name} is a file, so nothing can go inside it.`
    : `There's already something called ${twin.name} here.`;
}
/** How much of a name is selected when renaming: everything but the ending. */
export const stemLength = (name: string, isFolder: boolean): number =>
  isFolder ? name.length : splitName(name).stem.length;

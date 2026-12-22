/** What the organizer knows and remembers: folders that were read, which are open, what's selected. */
import { create } from 'zustand';
import { RULES_FILE } from '../../../core/files/ignore';
import type { FileChange, FileEntry, ProjectPath, SymbolId } from '../../../shared';
import { AppError, baseName, folderOf, isInside, pathOfSymbol, placeAfter } from '../../../shared';
import { api } from '../../api';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { toastError } from '../../ui';
import { type Tab, useWorkspace } from '../../workspace/store';
import { type Arrange, isVisible, type Naming } from './rows';
import { forgetSearch } from './searchState';

interface TreeState {
  arrange: Arrange;
  /** What's directly in each folder that was read so far. */
  folders: Record<ProjectPath, FileEntry[]>;
  open: ReadonlySet<ProjectPath>;
  closedGroups: ReadonlySet<string>;
  /** Every file by name, read when a view needs it and kept up to date from then on. */
  files: ProjectPath[] | null;
  /** Keys of rows. */
  selected: ReadonlySet<string>;
  /** The row that the keyboard is on. */
  focus: string | null;
  /** Where a selection with Shift starts. */
  anchor: string | null;
  held: { paths: ProjectPath[]; cut: boolean } | null;
  naming: Naming | null;
  /** Null when not finding. */
  finding: string | null;
  /** Where things were when finding began, to go back to. */
  before: Pick<TreeState, 'focus' | 'selected' | 'anchor'> | null;
  exception: ProjectPath | null;
  /** A row to bring into view and mark for a moment. */
  shown: { path: ProjectPath } | null;
  /** Goes up to put the keyboard on the focused row. */
  asked: number;
  /** Set when the project's folder can't be read. */
  problem: { message: string; hint?: string } | null;
}
const nothing = new Set<string>();
const fresh = (): TreeState => ({
  arrange: 'folders',
  folders: {},
  open: nothing,
  closedGroups: nothing,
  files: null,
  selected: nothing,
  focus: null,
  anchor: null,
  held: null,
  naming: null,
  finding: null,
  before: null,
  exception: null,
  shown: null,
  asked: 0,
  problem: null,
});
export const useTree = create<TreeState>(fresh);
const { getState: get, setState: set } = useTree;

// Reading folders

/** Children of a folder are read ahead, so opening one never waits. More than this many is too many. */
const AHEAD = 120;
/** Which reading of a folder is the latest, so that a slow old answer never replaces a new one. */
const latest = new Map<ProjectPath, number>();
let readings = 0;

/** Reads folders again and puts them all on screen in one go. */
async function refresh(paths: Iterable<ProjectPath>): Promise<void> {
  const found: Record<ProjectPath, FileEntry[] | null> = {};
  const showIgnored = useSettings.getState().files.showIgnored;
  const look = async (folder: ProjectPath, ahead: boolean): Promise<void> => {
    if (folder in found) return;
    found[folder] = null;
    const reading = ++readings;
    latest.set(folder, reading);
    const entries = await api.files.list(folder).catch((error) => {
      if (folder === '') throw error;
      return [];
    });
    if (latest.get(folder) === reading) found[folder] = entries;
    const seen = entries.filter((entry) => isVisible(entry, { showIgnored, exception: get().exception }));
    const next = seen.filter((entry) => entry.kind === 'folder' && !entry.isLink && !entry.ignored);
    const only = seen.length === 1;
    if (!(ahead || only) || next.length > AHEAD) return;
    await Promise.all(next.map((entry) => look(entry.path, false)));
  };
  try {
    await Promise.all([...new Set(paths)].map((folder) => look(folder, true)));
  } catch (error) {
    const known = error instanceof AppError;
    set({
      problem: {
        message: error instanceof Error ? error.message : "The project's folder can't be read.",
        hint: known ? error.hint : undefined,
      },
    });
    return;
  }
  set((s) => {
    const folders = { ...s.folders };
    for (const [folder, entries] of Object.entries(found)) if (entries) folders[folder] = entries;
    return { folders, problem: null };
  });
}
const parents = (path: ProjectPath): ProjectPath[] => {
  const list: ProjectPath[] = [];
  for (let at = folderOf(path); at !== ''; at = folderOf(at)) list.unshift(at);
  return ['', ...list];
};

export async function lookAgain(): Promise<void> {
  await refresh(['', ...Object.keys(get().folders)]);
}
export async function readFiles(): Promise<void> {
  const files = await api.files.all().catch(() => null);
  if (files) set({ files });
}

// Following what happens on disk

let changed = new Set<ProjectPath>();
let everythingChanged = false;
let waiting = false;

function noticed(changes: FileChange[]): void {
  const { folders, files } = get();
  const list = files ? new Set(files) : null;
  const gone: ProjectPath[] = [];
  const moved = new Map<ProjectPath, ProjectPath>();
  for (const { path, type, kind, ignored, from } of changes) {
    if (path === '' || baseName(path) === RULES_FILE) everythingChanged = true;
    if (type === 'changed') continue;
    if (folderOf(path) in folders) changed.add(folderOf(path));
    if (kind === 'folder' && type === 'removed') gone.push(path);
    if (list && kind === 'file' && !ignored) {
      if (type === 'added') list.add(path);
      else list.delete(path);
    }
    if (from && type === 'added') moved.set(from, path);
  }
  if (gone.length > 0) dropFolders(gone);
  if (moved.size > 0) follow(moved);
  if (list && files && (list.size !== files.length || files.some((path) => !list.has(path)))) {
    set({ files: [...list] });
  }
  if (changed.size === 0 && !everythingChanged) return;
  // A checkout touches many folders in a row. Reading each of them once is enough.
  if (waiting) return;
  waiting = true;
  setTimeout(() => {
    waiting = false;
    const paths = everythingChanged ? ['', ...Object.keys(get().folders)] : changed;
    if (everythingChanged && get().files) void readFiles();
    changed = new Set();
    everythingChanged = false;
    void refresh(paths);
  }, 30);
}
function dropFolders(gone: ProjectPath[]): void {
  set((s) => {
    const left = Object.entries(s.folders).filter(([path]) => !gone.some((folder) => isInside(path, folder)));
    return { folders: Object.fromEntries(left) };
  });
}
/** Things that moved stay open, stay selected and keep their tab. */
function follow(moved: ReadonlyMap<ProjectPath, ProjectPath>): void {
  const swap = (path: string) => placeAfter(path, moved);
  const swapAll = (paths: ReadonlySet<string>) =>
    [...paths].some((path) => swap(path) !== path) ? new Set([...paths].map(swap)) : paths;
  set((s) => ({
    open: swapAll(s.open),
    selected: swapAll(s.selected),
    focus: s.focus && swap(s.focus),
    anchor: s.anchor && swap(s.anchor),
  }));
  const { tabs } = useWorkspace.getState();
  const next: Record<string, Tab> = {};
  let changes = false;
  for (const [id, tab] of Object.entries(tabs)) {
    next[id] = movedTab(tab, swap);
    changes ||= next[id] !== tab;
  }
  if (changes) useWorkspace.setState({ tabs: next });
}

/** An open file, or one that's taken apart, under its new name. */
function movedTab(tab: Tab, swap: (path: ProjectPath) => ProjectPath): Tab {
  const params = tab.params as { path?: ProjectPath; symbolId?: SymbolId } | null;
  // Text that isn't saved goes along: the editor puts it down for the new name first.
  if (tab.type === 'editor' && params?.path) {
    const path = swap(params.path);
    if (path !== params.path) return { ...tab, params: { ...params, path }, key: `editor:${path}` };
  }
  if (tab.type === 'parts' && params?.symbolId) {
    const from = pathOfSymbol(params.symbolId);
    const symbolId = swap(from) + params.symbolId.slice(from.length);
    if (symbolId !== params.symbolId) {
      return { ...tab, params: { ...params, symbolId }, key: `parts:${symbolId}` };
    }
  }
  return tab;
}

// Opening, closing, arranging

export async function openFolder(path: ProjectPath): Promise<void> {
  set((s) => ({ open: new Set([...s.open, path]) }));
  // Shown right away from what was read ahead, then read again in case something was missed.
  await refresh([path]);
  // Something keeps it shut when it's a link: say what.
  if (entryAt(path)?.isLink && !get().folders[path]?.length) await api.files.list(path).catch(toastError);
}
export function closeFolder(path: ProjectPath): void {
  set((s) => ({ open: new Set([...s.open].filter((open) => open !== path)) }));
}
export function toggle(key: string): void {
  if (key.startsWith('group:')) {
    set((s) => {
      const closedGroups = new Set(s.closedGroups);
      if (!closedGroups.delete(key)) closedGroups.add(key);
      return { closedGroups };
    });
  } else if (get().open.has(key)) closeFolder(key);
  else void openFolder(key);
}
export function collapseAll(groups: readonly string[]): void {
  set((s) =>
    s.arrange === 'folders' ? { open: nothing } : { closedGroups: new Set([...s.closedGroups, ...groups]) },
  );
}
export function arrangeBy(arrange: Arrange): void {
  set({ arrange, finding: null, before: null, naming: null });
  if (arrange !== 'folders' && !get().files) void readFiles();
}
/** The best match gets the focus as soon as it's known. */
export function find(finding: string): void {
  set((s) => ({
    finding,
    naming: null,
    before: s.before ?? { focus: s.focus, selected: s.selected, anchor: s.anchor },
    focus: null,
  }));
  if (!get().files) void readFiles();
}
/** Everything goes back to how it was before. */
export function stopFinding(): void {
  set((s) => ({ ...s.before, finding: null, before: null }));
}

// Selecting

/** Puts the keyboard back on the tree, for example after a name was typed. */
export const askForFocus = (): void => set((s) => ({ asked: s.asked + 1 }));

export function selectOnly(key: string | null): void {
  set({ selected: key === null ? nothing : new Set([key]), focus: key, anchor: key });
}
export function toggleSelected(key: string): void {
  set((s) => {
    const selected = new Set(s.selected);
    if (!selected.delete(key)) selected.add(key);
    return { selected, focus: key, anchor: key };
  });
}
export function selectTo(key: string, keys: readonly string[]): void {
  set((s) => {
    const anchor = s.anchor !== null && keys.includes(s.anchor) ? s.anchor : key;
    const [a, b] = [keys.indexOf(anchor), keys.indexOf(key)].sort((x, y) => x - y);
    return { selected: new Set(keys.slice(a, (b ?? 0) + 1)), focus: key, anchor };
  });
}

/** Opens the folders above a file, brings it into view and marks it for a moment. */
export async function revealInTree(path: ProjectPath): Promise<void> {
  useWorkspace.setState((s) => ({ sidebar: { ...s.sidebar, open: true } }));
  const above = parents(path);
  await refresh(above);
  const shown = { path };
  set((s) => {
    const entry = s.folders[folderOf(path)]?.find((e) => e.path === path);
    return {
      arrange: 'folders',
      finding: null,
      before: null,
      naming: null,
      open: new Set([...s.open, ...above.filter((folder) => folder !== '')]),
      exception: entry?.ignored ? path : s.exception,
      selected: new Set([path]),
      focus: path,
      anchor: path,
      shown,
    };
  });
  setTimeout(() => set((s) => (s.shown === shown ? { shown: null } : s)), 1500);
}

// Naming

export async function startNew(kind: 'new-file' | 'new-folder', folder: ProjectPath): Promise<void> {
  set({ arrange: 'folders', finding: null, before: null });
  const above = folder === '' ? [''] : [...parents(folder), folder];
  await refresh(above);
  set((s) => ({
    open: new Set([...s.open, ...above.filter((path) => path !== '')]),
    naming: { kind, folder },
  }));
}
export const startRename = (path: ProjectPath): void => set({ naming: { kind: 'rename', path } });
export const stopNaming = (): void => set({ naming: null });
/** Where a new file goes: into the folder the keyboard is on, or next to the file it's on. */
export function placeForNew(): ProjectPath {
  const { focus, folders, arrange } = get();
  if (!focus || focus.startsWith('group:') || arrange !== 'folders') return '';
  const entry = folders[folderOf(focus)]?.find((e) => e.path === focus);
  if (!entry) return '';
  return entry.kind === 'folder' ? entry.path : folderOf(entry.path);
}
export const entryAt = (path: ProjectPath): FileEntry | undefined =>
  get().folders[folderOf(path)]?.find((entry) => entry.path === path);

// Remembering

const memoryOf = (project: string) => `files:${project}`;
interface Remembered {
  arrange: Arrange;
  open: ProjectPath[];
  closedGroups: string[];
}
function remembered(project: string): Partial<Remembered> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(memoryOf(project)) ?? '{}');
    const { arrange, open, closedGroups } = (saved ?? {}) as Record<string, unknown>;
    const texts = (list: unknown) =>
      Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
    return {
      arrange: arrange === 'areas' || arrange === 'recent' ? arrange : 'folders',
      open: texts(open),
      closedGroups: texts(closedGroups),
    };
  } catch {
    return {};
  }
}

let stopTree: (() => void) | null = null;
/** Safe to call every time the organizer shows. Hiding the sidebar doesn't forget anything. */
export function keepTree(): void {
  stopTree ??= startTree();
}
/** For tests, which start over each time. */
export function dropTree(): void {
  stopTree?.();
  stopTree = null;
}
/** Starts following the open project. Gives back how to stop. */
function startTree(): () => void {
  let project: string | null = null;
  const begin = async (id: string | null) => {
    if (id === project) return;
    project = id;
    set(fresh(), true);
    forgetSearch();
    if (id === null) return;
    const { arrange = 'folders', open = [], closedGroups = [] } = remembered(id);
    set({ arrange, open: new Set(open), closedGroups: new Set(closedGroups) });
    if (arrange !== 'folders') void readFiles();
    await refresh(['', ...open]);
    if (project !== id) return;
    // A project seen for the first time opens its main folder, so there's something to look at.
    if (localStorage.getItem(memoryOf(id)) === null && 'src' in get().folders) await openFolder('src');
  };
  void begin(useProject.getState().current?.id ?? null);
  const stops = [
    useProject.subscribe((s) => void begin(s.current?.id ?? null)),
    api.on('files:changed', noticed),
    // Nobody watches ignored folders, so look at them when the person comes back.
    api.on('app:window-state', ({ focused }) => {
      if (focused && project !== null && useSettings.getState().files.showIgnored) void lookAgain();
    }),
    useSettings.subscribe((now, before) => {
      if (JSON.stringify(now.files) === JSON.stringify(before.files) || project === null) return;
      set({ exception: null });
      void lookAgain();
      if (get().files) void readFiles();
    }),
    useTree.subscribe((now, before) => {
      if (project === null || now.problem) return;
      if (
        now.arrange === before.arrange &&
        now.open === before.open &&
        now.closedGroups === before.closedGroups
      )
        return;
      const memory: Remembered = {
        arrange: now.arrange,
        open: [...now.open].slice(0, 2000),
        closedGroups: [...now.closedGroups],
      };
      try {
        localStorage.setItem(memoryOf(project), JSON.stringify(memory));
      } catch {
        // Not worth bothering anyone about: the folders are only closed next time.
      }
    }),
  ];
  return () => {
    project = null;
    for (const stop of stops) stop();
  };
}

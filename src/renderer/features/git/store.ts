/** What the Git screen is showing: which page, which file, which commit, and the message being written. */
import { create } from 'zustand';
import type { GitCommit, GitReady, ProjectPath, SymbolId } from '../../../shared';
import { api } from '../../api';
import { useGit } from '../../state/git';
import { toastError } from '../../ui';
import { openView } from '../../workspace/store';

export type Page = 'changes' | 'history' | 'branches';
export type Side = 'open' | 'chosen';
/** Where a difference comes from: what's open, what's chosen, or a commit by its id. */
export type Source = Side | (string & {});
export const isSide = (source: Source): source is Side => source === 'open' || source === 'chosen';

interface GitView {
  page: Page;
  /** The file in front, and in which of the two lists. */
  front: { path: ProjectPath; side: Side } | null;
  /** Rows picked together, as `side:path`. The one in front is always one of them. */
  picked: ReadonlySet<string>;
  /** The function to show in the file in front. Goes up in `asked` so the same one works twice. */
  symbol: SymbolId | null;
  asked: number;
  message: { title: string; body: string };
  /** The next commit takes the place of the last one. */
  again: boolean;

  commits: GitCommit[];
  more: boolean;
  status: 'idle' | 'reading' | 'ready';
  filter: { text?: string; path?: ProjectPath; of?: string };
  commit: string | null;
  commitPath: ProjectPath | null;
  /** The picture of what's touched, above the lines. */
  map: boolean;
}
const initial = (): GitView => ({
  page: 'changes',
  front: null,
  picked: new Set(),
  symbol: null,
  asked: 0,
  message: { title: '', body: '' },
  again: false,
  commits: [],
  more: false,
  status: 'idle',
  filter: {},
  commit: null,
  commitPath: null,
  map: true,
});
export const useGitView = create<GitView>(initial);
const { getState: get, setState: set } = useGitView;

export const readyGit = (): GitReady | null => {
  const { git } = useGit.getState();
  return git.kind === 'ready' ? git : null;
};
export const useReadyGit = (): GitReady | null => useGit((s) => (s.git.kind === 'ready' ? s.git : null));

export const keyOf = (side: Side, path: ProjectPath) => `${side}:${path}`;
export const pathOfKey = (key: string): { side: Side; path: ProjectPath } => {
  const at = key.indexOf(':');
  return { side: key.slice(0, at) as Side, path: key.slice(at + 1) };
};

export function showPage(page: Page): void {
  set({ page });
  openView('git', {});
}
export function showFile(path: ProjectPath, side: Side, symbol: SymbolId | null = null): void {
  set((s) => ({ front: { path, side }, picked: new Set([keyOf(side, path)]), symbol, asked: s.asked + 1 }));
}
export function showCommit(id: string, path: ProjectPath | null = null): void {
  set((s) => ({
    page: 'history',
    commit: id,
    commitPath: path,
    symbol: null,
    filter: {},
    asked: s.asked + 1,
  }));
  openView('git', {});
  void loadLog();
}
export const lookAtSymbol = (path: ProjectPath, symbol: SymbolId, source: Source) =>
  set((s) => ({
    symbol,
    asked: s.asked + 1,
    ...(isSide(source)
      ? { front: { path, side: source }, picked: new Set([keyOf(source, path)]) }
      : { commitPath: path }),
  }));

const PAGE = 200;
let round = 0;
let paging = false;
export async function loadLog(): Promise<void> {
  const mine = ++round;
  paging = false;
  if (get().status === 'idle') set({ status: 'reading' });
  try {
    const page = await api.git.log({ ...get().filter, limit: PAGE });
    if (mine === round) set({ ...page, status: 'ready' });
  } catch (error) {
    if (mine !== round) return;
    set({ commits: [], more: false, status: 'ready' });
    toastError(error);
  }
}
export async function loadOlder(): Promise<void> {
  const { more, commits, filter } = get();
  const last = commits.at(-1);
  if (paging || !more || !last) return;
  paging = true;
  const mine = round;
  try {
    const page = await api.git.log({ ...filter, before: last.id, limit: PAGE });
    if (mine !== round) return;
    const known = new Set(get().commits.map((c) => c.id));
    set((s) => ({
      commits: [...s.commits, ...page.commits.filter((c) => !known.has(c.id))],
      more: page.more && page.commits.length > 0,
    }));
  } catch (error) {
    if (mine === round) set({ more: false });
    toastError(error);
  } finally {
    if (mine === round) paging = false;
  }
}
export function setFilter(patch: GitView['filter']): void {
  const filter = Object.fromEntries(Object.entries({ ...get().filter, ...patch }).filter(([, v]) => v));
  set({ filter });
  void loadLog();
}

/** Keeps the file in front one that's there: after a commit, or when it moved to the other list. */
export function settleFront(git: GitReady): void {
  const { front, picked } = get();
  const inList = ({ path, side }: { path: ProjectPath; side: Side }) => {
    const file = git.files.find((f) => f.path === path);
    return file
      ? side === 'open'
        ? file.open !== null || Boolean(file.clash)
        : file.chosen !== null
      : false;
  };
  if (front && inList(front)) {
    const left = [...picked].filter((key) => inList(pathOfKey(key)));
    if (left.length !== picked.size) set({ picked: new Set(left) });
    return;
  }
  const other = front && {
    path: front.path,
    side: front.side === 'open' ? ('chosen' as const) : ('open' as const),
  };
  const clash = git.files.find((f) => f.clash);
  const open = git.files.find((f) => f.open);
  const chosen = git.files.find((f) => f.chosen);
  const next =
    other && inList(other)
      ? other
      : clash
        ? { path: clash.path, side: 'open' as const }
        : chosen
          ? { path: chosen.path, side: 'chosen' as const }
          : open
            ? { path: open.path, side: 'open' as const }
            : null;
  set({ front: next, picked: new Set(next ? [keyOf(next.side, next.path)] : []), symbol: null });
}

let watching = false;
/** Starts following git's state the first time the screen is shown. */
export function startGitView(): void {
  if (watching) return;
  watching = true;
  let heads = '';
  const follow = () => {
    if (useGit.getState().git.kind === 'no-project') {
      heads = '';
      round++;
      set(initial(), true);
      return;
    }
    const git = readyGit();
    if (!git) return;
    settleFront(git);
    // The line of commits only changes when a commit, a branch or the server did.
    const now = [git.head, git.branch, git.ahead, git.behind, git.names].join(' ');
    if (now !== heads) {
      heads = now;
      if (get().status !== 'idle') void loadLog();
    }
  };
  useGit.subscribe((now, before) => now.git !== before.git && follow());
  follow();
}

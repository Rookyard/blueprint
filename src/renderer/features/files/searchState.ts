/** Searching in files: what's asked, what came back, and which results are left out of replacing. */
import { create } from 'zustand';
import {
  AppError,
  baseName,
  folderOf,
  type ProjectPath,
  type SearchHit,
  type SearchQuery,
} from '../../../shared';
import { api } from '../../api';
import { useHistory } from '../../state/history';
import { toast, toastError } from '../../ui';
import { goTo, openView } from '../../workspace/store';
import { refusesUnsaved, undoMoment } from './actions';

export interface Asked {
  text: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  include: string;
  exclude: string;
  /** Null while only searching. */
  replacement: string | null;
}
interface SearchState extends Asked {
  hits: SearchHit[];
  more: boolean;
  busy: boolean;
  /** Something came back for what's typed now. */
  answered: boolean;
  /** What's wrong with the pattern. */
  problem: string | null;
  closed: ReadonlySet<ProjectPath>;
  /** Lines and files taken out of the results. */
  leftOut: ReadonlySet<string>;
  /** Key of the row that the keyboard is on. */
  focus: string | null;
  replacing: boolean;
  /** Goes up to put the keyboard in the search field. */
  asked: number;
}
const nothing = new Set<string>();
const empty = { hits: [], more: false, busy: false, answered: false, problem: null };
const start = (): SearchState => ({
  text: '',
  regex: false,
  caseSensitive: false,
  wholeWord: false,
  include: '',
  exclude: '',
  replacement: null,
  ...empty,
  closed: nothing,
  leftOut: nothing,
  focus: null,
  replacing: false,
  asked: 0,
});
export const useSearch = create<SearchState>(start);
const { getState: get, setState: set } = useSearch;

export const MOST_HITS = 2000;
/** Long enough to finish a word, short enough to feel live. */
const PAUSE = 140;
let timer: ReturnType<typeof setTimeout> | undefined;
let turn = 0;

/** Opens the search view with the keyboard in it. */
export function openSearch(params: { text?: string; include?: string } = {}): void {
  openView('search', params);
  set((s) => ({ asked: s.asked + 1 }));
}
const queryNow = (): SearchQuery => {
  const { text, regex, caseSensitive, wholeWord, include, exclude, replacement } = get();
  return {
    ...{ text, regex, caseSensitive, wholeWord, include, exclude, limit: MOST_HITS },
    ...(replacement === null ? {} : { replacement }),
  };
};
export function ask(change: Partial<Asked>): void {
  set({ ...change, leftOut: nothing });
  searchSoon(PAUSE);
}
export function searchSoon(pause: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void searchNow(), pause);
}
export async function searchNow(): Promise<void> {
  clearTimeout(timer);
  const mine = ++turn;
  const query = queryNow();
  if (query.text === '') return set({ ...empty, focus: null });
  set({ busy: true });
  try {
    const { hits, more } = await api.files.search(query);
    if (mine !== turn) return;
    set({ hits, more, busy: false, answered: true, problem: null });
  } catch (error) {
    if (mine !== turn || (error instanceof AppError && error.code === 'search-replaced')) return;
    // Results stay while a pattern is being typed, so the screen doesn't flash at every bracket.
    if (error instanceof AppError && error.code === 'bad-pattern') {
      set({ busy: false, problem: error.message });
    } else {
      set({ busy: false });
      toastError(error);
    }
  }
}

// Rows

export type ResultRow =
  | {
      key: ProjectPath;
      kind: 'file';
      path: ProjectPath;
      name: string;
      folder: string;
      count: number;
      open: boolean;
    }
  | { key: string; kind: 'line'; path: ProjectPath; line: number; hits: SearchHit[] };

/** Matches on one line share a row, and files that were closed show only their name. */
export function resultRows({
  hits,
  closed,
  leftOut,
}: Pick<SearchState, 'hits' | 'closed' | 'leftOut'>): ResultRow[] {
  const rows: ResultRow[] = [];
  let file: Extract<ResultRow, { kind: 'file' }> | undefined;
  let line: Extract<ResultRow, { kind: 'line' }> | undefined;
  for (const hit of hits) {
    const { path } = hit;
    const key = `${path}:${hit.range.start.line}`;
    if (leftOut.has(path) || leftOut.has(key)) continue;
    if (file?.path !== path) {
      const open = !closed.has(path);
      file = { key: path, kind: 'file', path, name: baseName(path), folder: folderOf(path), count: 0, open };
      rows.push(file);
    }
    file.count++;
    if (!file.open) continue;
    if (line?.key === key) line.hits.push(hit);
    else {
      line = { key, kind: 'line', path, line: hit.range.start.line, hits: [hit] };
      rows.push(line);
    }
  }
  return rows;
}
export const countOf = (rows: readonly ResultRow[]) => {
  const files = rows.filter((row) => row.kind === 'file');
  return { files: files.length, matches: files.reduce((sum, row) => sum + row.count, 0) };
};
export interface Piece {
  text: string;
  hit?: boolean;
  becomes?: string;
}
/** A line in pieces, starting close enough to its first match to see it. */
export function piecesOf(hits: readonly SearchHit[]): Piece[] {
  const [first] = hits;
  if (!first) return [];
  const { line, from = 0 } = first;
  const columns = hits
    .filter((hit) => (hit.from ?? 0) === from)
    .map((hit) => ({
      start: hit.range.start.column - from,
      end: hit.range.end.line === hit.range.start.line ? hit.range.end.column - from : line.length,
      becomes: hit.becomes,
    }));
  const indent = line.length - line.trimStart().length;
  const lead = columns[0]?.start ?? 0;
  let at = Math.min(indent, lead);
  const pieces: Piece[] = [];
  if (lead - at > 60 || (from > 0 && at === 0)) {
    at = Math.max(at, lead - 50);
    pieces.push({ text: '…' });
  }
  for (const { start, end, becomes } of columns) {
    if (start > at) pieces.push({ text: line.slice(at, start) });
    pieces.push({ text: line.slice(start, end), hit: true, ...(becomes === undefined ? {} : { becomes }) });
    at = end;
  }
  if (at < line.length) pieces.push({ text: line.slice(at) });
  return pieces;
}

// Moving through results

export function jumpTo(row: ResultRow, how: 'glance' | 'stay' | 'beside' = 'glance'): void {
  set({ focus: row.key });
  const range = row.kind === 'line' ? row.hits[0]?.range : undefined;
  goTo({ path: row.path, range, saved: true }, { preview: how === 'glance', beside: how === 'beside' });
}
/** Goes to the next or previous result from anywhere in the app. */
export function step(by: 1 | -1): void {
  const lines = resultRows({ ...get(), closed: nothing }).filter((row) => row.kind === 'line');
  if (lines.length === 0) return;
  const at = lines.findIndex((row) => row.key === get().focus);
  const next = lines[at === -1 ? (by === 1 ? 0 : lines.length - 1) : (at + by + lines.length) % lines.length];
  if (next) jumpTo(next);
}
export function toggleFile(path: ProjectPath): void {
  set((s) => {
    const closed = new Set(s.closed);
    if (!closed.delete(path)) closed.add(path);
    return { closed };
  });
}
export const leaveOut = (key: string): void => set((s) => ({ leftOut: new Set([...s.leftOut, key]) }));

// Replacing

export async function replaceAll(): Promise<void> {
  const query = queryNow();
  const { replacement } = query;
  if (replacement === undefined || get().replacing) return;
  const places = new Map<ProjectPath, SearchHit['range']['start'][]>();
  for (const row of resultRows({ ...get(), closed: nothing })) {
    if (row.kind !== 'line') continue;
    const starts = places.get(row.path) ?? [];
    starts.push(...row.hits.map((hit) => hit.range.start));
    places.set(row.path, starts);
  }
  if (places.size === 0 || refusesUnsaved([...places.keys()])) return;
  set({ replacing: true });
  try {
    const before = useHistory.getState().moments[0]?.id;
    const result = await api.files.replace?.({
      query: { ...query, replacement },
      places: [...places].map(([path, starts]) => ({ path, starts })),
    });
    if (!result) return;
    const { replaced, files, skipped } = result;
    if (replaced > 0) {
      const moment = useHistory.getState().moments[0];
      const made = moment && moment.id !== before ? moment.id : undefined;
      toast(`Replaced ${amount(replaced, 'match', 'matches')} in ${amount(files.length, 'file', 'files')}.`, {
        action: made ? { label: 'Undo', run: () => void undoMoment(made, files) } : undefined,
      });
    }
    const [first] = skipped;
    if (first) {
      const what = skipped.length === 1 ? baseName(first.path) : `${skipped.length} files`;
      toast(`${what} ${skipped.length === 1 ? 'was' : 'were'} left as before.`, {
        tone: 'problem',
        hint: first.reason,
      });
    }
    await searchNow();
  } catch (error) {
    toastError(error);
  } finally {
    set({ replacing: false });
  }
}
export const amount = (count: number, one: string, many: string): string =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Keeps results true while files change, for as long as someone is looking. Gives back how to stop. */
export function keepFresh(): () => void {
  // Something may have changed while nobody was looking.
  if (get().answered) searchSoon(0);
  return api.on('files:changed', () => {
    if (get().text !== '' && !get().replacing) searchSoon(500);
  });
}
export function forgetSearch(): void {
  turn++;
  clearTimeout(timer);
  set(start(), true);
}

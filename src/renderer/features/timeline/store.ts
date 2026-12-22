/** What the timeline shows: a filter, the moments it lets through, and the one that's picked. */
import { create } from 'zustand';
import { matches } from '../../../core/history/filter';
import type { HistoryFilter, Moment } from '../../../shared';
import { api } from '../../api';
import { toastError } from '../../ui';

interface TimelineState {
  filter: HistoryFilter;
  /** Newest first. */
  moments: Moment[];
  more: boolean;
  status: 'idle' | 'loading' | 'ready';
  /** Null follows the newest stop as new ones arrive. */
  picked: string | null;
  /** The other end, when two points are compared. */
  against: string | null;
  /** The file being looked at. It's kept while moving through time, as long as it's there. */
  path: string | null;
  symbolId: string | null;
  /** Points where the project was just like it is now, so there's nothing to go back to. */
  likeNow: ReadonlySet<string>;
}
const initial = (): TimelineState => ({
  filter: {},
  moments: [],
  more: false,
  status: 'idle',
  picked: null,
  against: null,
  path: null,
  symbolId: null,
  likeNow: new Set(),
});
export const useTimeline = create<TimelineState>(initial);
const { getState: get, setState: set } = useTimeline;

const PAGE = 300;
let round = 0;
let paging: Promise<void> | null = null;

async function load(): Promise<void> {
  const mine = ++round;
  paging = null;
  set({ status: 'loading' });
  try {
    const page = await api.history.list({ filter: get().filter, limit: PAGE });
    if (mine === round) set({ ...page, status: 'ready' });
  } catch (error) {
    if (mine !== round) return;
    set({ moments: [], more: false, status: 'ready' });
    toastError(error);
  }
}
export function loadMore(): Promise<void> {
  const mine = round;
  paging ??= (async () => {
    const { moments, more, filter } = get();
    const oldest = moments.at(-1);
    if (!more || !oldest) return;
    const page = await api.history.list({ filter, before: oldest.seq, limit: PAGE });
    if (mine !== round) return;
    const known = new Set(get().moments.map((m) => m.id));
    set((s) => ({
      moments: [...s.moments, ...page.moments.filter((m) => !known.has(m.id))],
      more: page.more,
    }));
  })()
    .catch(toastError)
    .finally(() => {
      if (mine === round) paging = null;
    });
  return paging;
}

export function setFilter(patch: Partial<HistoryFilter>): void {
  const filter = { ...get().filter, ...patch };
  for (const key of Object.keys(filter) as Array<keyof HistoryFilter>) {
    if (filter[key] === undefined || filter[key] === '' || filter[key] === false) delete filter[key];
  }
  set({ filter });
  void load();
}
export const clearFilter = () => {
  set({ filter: {} });
  void load();
};
export const isFiltered = (filter: HistoryFilter) => Object.keys(filter).length > 0;

export const pick = (id: string | null) => set({ picked: id, against: null });
export const compareWith = (id: string) => {
  const from = pickedMoment(get())?.id ?? null;
  set({ picked: from, against: id === from ? null : id });
};
let looking = 0;
export async function findLikeNow(): Promise<void> {
  const mine = ++looking;
  const ids = await api.history.likeNow?.().catch(() => []);
  if (ids && mine === looking) set({ likeNow: new Set(ids) });
}
export const lookAt = (path: string | null, symbolId: string | null = null) => set({ path, symbolId });

/** The picked moment, or the newest one worth looking at. */
export function pickedMoment(state: TimelineState): Moment | null {
  if (state.picked !== null) {
    const found = state.moments.find((m) => m.id === state.picked);
    if (found) return found;
  }
  return state.moments.find((m) => m.kind !== 'safety') ?? state.moments[0] ?? null;
}

/** Shows one moment, loading as far back as it takes. */
export async function showMoment(id: string): Promise<void> {
  const moment = await api.history.get(id);
  if (!moment) {
    toastError(new Error("That point isn't on the timeline anymore."));
    return;
  }
  if (!matches(moment, get().filter)) set({ filter: {} });
  if (get().status !== 'ready' || !get().moments.some((m) => m.seq <= moment.seq)) await load();
  while (get().more && (get().moments.at(-1)?.seq ?? 0) > moment.seq) {
    const before = get().moments.length;
    await loadMore();
    if (get().moments.length === before) break;
  }
  set({ picked: id, against: null });
}

/** Two points at once. The newest may not fit the filter, and then the filter goes. */
export function compare(picked: string, against: string): void {
  if (!get().moments.some((m) => m.id === against)) {
    void showMoment(picked).then(() => set({ picked, against }));
  } else set({ picked, against });
}

let watching = false;
/** Starts listening the first time a timeline is shown. */
export function startTimeline(): void {
  if (watching) return;
  watching = true;
  api.on('history:added', (moment) => {
    if (get().status === 'idle' || !matches(moment, get().filter)) return;
    set((s) => ({ moments: [moment, ...s.moments.filter((m) => m.id !== moment.id)] }));
  });
  api.on('history:updated', (moment) => {
    set((s) => {
      const index = s.moments.findIndex((m) => m.id === moment.id);
      const fits = matches(moment, s.filter);
      if (index === -1) {
        // A turn can start to match later, for example when it reaches the file being looked for.
        if (!fits || s.status !== 'ready' || (s.more && moment.seq < (s.moments.at(-1)?.seq ?? 0))) return s;
        const moments = [...s.moments, moment].sort((a, b) => b.seq - a.seq);
        return { moments };
      }
      const moments = [...s.moments];
      if (fits) moments[index] = moment;
      else moments.splice(index, 1);
      return { moments };
    });
  });
  api.on('projects:opened', () => {
    set(initial(), true);
    void load();
  });
  api.on('projects:closed', () => set(initial(), true));
  void load();
}

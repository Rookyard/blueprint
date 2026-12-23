/**
 * Which tabs, sides and panels are open, and the one way to jump anywhere (`goTo`).
 * Remembering all of it per project lives in `remember.ts`.
 */
import { create } from 'zustand';
import type { ProjectPath, Range, SymbolId } from '../../shared';
import { newId, pathOfSymbol } from '../../shared';
import { useGraph } from '../state/graph';
import { viewType } from './registry';

export interface Tab {
  id: string;
  type: string;
  params: unknown;
  key: string;
  /** Opened by a single click: the next one replaces it. Shown in italics. */
  preview: boolean;
  dirty: boolean;
}
export interface Pane {
  id: string;
  tabs: string[];
  active: string | null;
}
export interface Reveal {
  range: Range;
  /** What is there. With changes that aren't saved yet it may have moved, and the editor knows where to. */
  symbolId?: SymbolId;
  /** The range is a place in the file as it was saved. */
  saved?: boolean;
  /** Goes up each time, so asking for the same place twice works. */
  count: number;
  /** Put the cursor there, or only show it. */
  select: boolean;
}
/** A stop on the way through the project, for going back and forward. */
export interface Place {
  type: string;
  params: unknown;
  key: string;
  range?: Range;
}
export interface ClosedTab {
  type: string;
  params: unknown;
  paneId: string;
  index: number;
}

export interface WorkspaceState {
  tabs: Record<string, Tab>;
  /** One, or two side by side. */
  panes: Pane[];
  activePane: string;
  reveals: Record<string, Reveal>;
  sidebar: {
    open: boolean;
    width: number;
    /** The tab list scrolls when it's taller than this. */
    tabsHeight?: number;
  };
  right: { open: boolean; panel: string; width: number };
  bottom: { open: boolean; panel: string; height: number };
  /** The left side's share of the room when there are two sides. */
  split: number;
  /** Tab ids, the one used last first. */
  recent: string[];
  /** Files opened lately, newest first, also after their tabs closed. */
  recentFiles: ProjectPath[];
  /** Tabs closed lately, newest last. */
  closed: ClosedTab[];
  /** Everything but the tab is put away. */
  focusMode: boolean;
  trail: { places: Place[]; at: number };
}

/** The panel on the right, until someone pulls at its edge. */
export const RIGHT_WIDTH = 380;
export const BOTTOM_HEIGHT = 260;
export const SIDEBAR_WIDTH = 264;
export const firstPane: Pane = { id: 'pane_1', tabs: [], active: null };
export const initialWorkspace = (): WorkspaceState => ({
  tabs: {},
  panes: [firstPane],
  activePane: firstPane.id,
  reveals: {},
  sidebar: { open: true, width: SIDEBAR_WIDTH },
  right: { open: true, panel: 'chat', width: RIGHT_WIDTH },
  bottom: { open: false, panel: 'terminal', height: BOTTOM_HEIGHT },
  split: 0.5,
  recent: [],
  recentFiles: [],
  closed: [],
  focusMode: false,
  trail: { places: [], at: -1 },
});
export const useWorkspace = create<WorkspaceState>(initialWorkspace);
const { getState: get, setState: set } = useWorkspace;

const MOST_PANES = 2;
const CLOSED_KEPT = 30;
const PLACES_KEPT = 80;
const RECENT_FILES_KEPT = 40;

/** The tab in front of the side that has the keyboard. */
export const activeTab = (s: WorkspaceState = get()): Tab | undefined => {
  const id = s.panes.find((p) => p.id === s.activePane)?.active;
  return id ? s.tabs[id] : undefined;
};
/** The file a tab shows, when it shows one. */
export const pathOfTab = (tab: Pick<Tab, 'params'> | undefined): ProjectPath | null => {
  const path = (tab?.params as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' ? path : null;
};

/** While going back or forward, arriving somewhere isn't a new stop. */
let retracing = false;
/** Where the cursor was last seen in a tab, so going back returns to the exact line. */
const cursors = new Map<string, Range>();
/** Editors may call this as the cursor moves. It draws nothing and saves nothing. */
export const noteCursor = (tabId: string, range: Range): void => void cursors.set(tabId, range);

/** One tab can be about several places: the blueprint of one box or another, this moment or that one. */
const sameParams = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
const samePlace = (a: Place | undefined, b: Place) =>
  a !== undefined &&
  a.key === b.key &&
  sameParams(a.params, b.params) &&
  (!b.range || a.range?.start.line === b.range.start.line);

/** Every change to tabs goes through here, so what follows from them is always right. */
function commit(patch: Partial<WorkspaceState>, range?: Range) {
  const before = get();
  const next = { ...before, ...patch };
  const now = activeTab(next);
  const old = activeTab(before);

  if (now && (next.recent[0] !== now.id || next.tabs !== before.tabs)) {
    next.recent = [now.id, ...next.recent.filter((id) => id !== now.id && next.tabs[id])];
  } else if (next.tabs !== before.tabs) {
    next.recent = next.recent.filter((id) => next.tabs[id]);
  }
  const path = pathOfTab(now);
  if (path && next.recentFiles[0] !== path) {
    next.recentFiles = [path, ...next.recentFiles.filter((p) => p !== path)].slice(0, RECENT_FILES_KEPT);
  }
  if (now && !retracing) {
    const place: Place = { type: now.type, params: now.params, key: now.key, range };
    let { places, at } = next.trail;
    if (places.length === 0 && old) {
      // This tab came back with the project, so nobody walked to it. It's still where we came from.
      places = [{ type: old.type, params: old.params, key: old.key }];
      at = 0;
    }
    const here = places[at];
    if (!samePlace(here, place)) {
      const left = old && here?.key === old.key ? cursors.get(old.id) : undefined;
      if (here && left) places = places.with(at, { ...here, range: left });
      places = [...places.slice(0, at + 1), place].slice(-PLACES_KEPT);
      next.trail = { places, at: places.length - 1 };
    }
  }
  set(next, true);
}

export interface OpenOptions {
  preview?: boolean;
  /** Open beside the current pane, making a second one when there's only one. */
  beside?: boolean;
  /** Keep the keyboard where it is. */
  quietly?: boolean;
}

export function openView(type: string, params: unknown, options: OpenOptions = {}): string | null {
  return open(type, params, options);
}
function open(type: string, params: unknown, options: OpenOptions, range?: Range): string | null {
  const view = viewType(type);
  if (!view) return null;
  const key = `${type}:${view.key(params)}`;
  const state = get();
  const panes = [...state.panes];
  const current = panes.find((p) => p.id === state.activePane) ?? panes[0] ?? firstPane;
  let pane = current;
  // Beside nothing is just here.
  if (options.beside && current.tabs.length > 0) {
    pane = panes.find((p) => p.id !== current.id) ?? { id: newId('pane'), tabs: [], active: null };
    if (!panes.includes(pane)) panes.push(pane);
  }
  const inPane = (p: Pane) => p.tabs.find((id) => state.tabs[id]?.key === key);
  const other = options.beside ? undefined : panes.find((p) => p !== pane && inPane(p));
  const found = inPane(pane) ?? (other && inPane(other));
  const existing = found ? state.tabs[found] : undefined;
  if (existing) {
    const home = inPane(pane) ? pane : (other ?? pane);
    commit(
      {
        tabs: {
          ...state.tabs,
          [existing.id]: { ...existing, params, preview: existing.preview && Boolean(options.preview) },
        },
        panes: panes.map((p) => (p.id === home.id ? { ...p, active: existing.id } : p)),
        activePane: options.quietly ? state.activePane : home.id,
      },
      range,
    );
    return existing.id;
  }

  const id = newId('tab');
  const tab: Tab = { id, type, params, key, preview: Boolean(options.preview), dirty: false };
  const tabs = { ...state.tabs, [id]: tab };
  const replace = tab.preview
    ? pane.tabs.find((t) => state.tabs[t]?.preview && !state.tabs[t]?.dirty)
    : undefined;
  if (replace) delete tabs[replace];
  const at = pane.tabs.indexOf(replace ?? pane.active ?? '');
  const list = pane.tabs.filter((t) => t !== replace);
  list.splice(replace ? at : at + 1, 0, id);
  const paneId = pane.id;
  commit(
    {
      tabs,
      panes: panes.map((p) => (p.id === paneId ? { ...p, tabs: list, active: id } : p)),
      activePane: options.quietly ? state.activePane : paneId,
    },
    range,
  );
  return id;
}

/** Closes right away. To ask about unsaved work first, use `closeTabsSafely` in `app/closing.ts`. */
export function closeTab(id: string) {
  closeTabs([id]);
}
export function closeTabs(ids: string[]) {
  const state = get();
  const going = new Set(ids.filter((id) => state.tabs[id]));
  if (going.size === 0) return;
  const tabs = { ...state.tabs };
  const reveals = { ...state.reveals };
  const closed: ClosedTab[] = [];
  const panes = state.panes.map((pane) => {
    if (!pane.tabs.some((id) => going.has(id))) return pane;
    pane.tabs.forEach((id, index) => {
      const tab = state.tabs[id];
      if (tab && going.has(id)) closed.push({ type: tab.type, params: tab.params, paneId: pane.id, index });
    });
    const list = pane.tabs.filter((id) => !going.has(id));
    if (!pane.active || !going.has(pane.active)) return { ...pane, tabs: list };
    // Go to the tab used before this one, or the nearest when none of them was.
    const index = pane.tabs.indexOf(pane.active);
    const next =
      state.recent.find((id) => list.includes(id)) ??
      pane.tabs.slice(index).find((id) => !going.has(id)) ??
      list.at(-1) ??
      null;
    return { ...pane, tabs: list, active: next };
  });
  for (const id of going) {
    delete tabs[id];
    delete reveals[id];
    cursors.delete(id);
  }
  commit({
    tabs,
    reveals,
    ...tidyPanes(panes, state.activePane),
    closed: [...state.closed, ...closed].slice(-CLOSED_KEPT),
  });
}
/** Drops a side with nothing in it, as long as one side is left. */
function tidyPanes(panes: Pane[], active: string): Pick<WorkspaceState, 'panes' | 'activePane'> {
  let kept = panes.filter((p) => p.tabs.length > 0);
  if (kept.length === 0) kept = [panes.find((p) => p.id === active) ?? panes[0] ?? firstPane];
  return {
    panes: kept,
    activePane: kept.some((p) => p.id === active) ? active : (kept[0]?.id ?? firstPane.id),
  };
}
export function reopenTab(): string | null {
  const state = get();
  const last = state.closed.at(-1);
  if (!last) return null;
  set({ closed: state.closed.slice(0, -1) });
  if (state.panes.some((p) => p.id === last.paneId)) set({ activePane: last.paneId });
  const id = openView(last.type, last.params);
  if (id) moveTab(id, last.paneId, last.index);
  return id ?? reopenTab();
}

export const showTab = (id: string) => {
  const s = get();
  const pane = s.panes.find((p) => p.tabs.includes(id));
  if (!pane) return;
  if (pane.active === id && s.activePane === pane.id && s.recent[0] === id) return;
  commit({
    activePane: pane.id,
    panes: s.panes.map((p) => (p === pane ? { ...p, active: id } : p)),
  });
};
export const showPane = (id: string) => {
  const s = get();
  if (s.activePane !== id && s.panes.some((p) => p.id === id)) commit({ activePane: id });
};
/**
 * Moves a tab within its side or to another one. `beside` makes the second side.
 * `index` counts the places in the list as it is now, before the tab leaves it.
 */
export function moveTab(id: string, to: string | { beside: 'left' | 'right' }, index?: number) {
  const s = get();
  const from = s.panes.find((p) => p.tabs.includes(id));
  if (!from || !s.tabs[id]) return;
  let panes = s.panes;
  let target: Pane | undefined;
  if (typeof to === 'string') target = panes.find((p) => p.id === to);
  else if (panes.length < MOST_PANES) {
    if (from.tabs.length < 2) return;
    target = { id: newId('pane'), tabs: [], active: null };
    panes = to.beside === 'left' ? [target, ...panes] : [...panes, target];
  } else target = to.beside === 'left' ? panes[0] : panes.at(-1);
  if (!target) return;

  const targetId = target.id;
  if (targetId === from.id) {
    const now = from.tabs.indexOf(id);
    const place = index ?? from.tabs.length;
    if (place === now || place === now + 1) return showTab(id);
    const list = from.tabs.filter((t) => t !== id);
    list.splice(place > now ? place - 1 : place, 0, id);
    commit({
      panes: panes.map((p) => (p === from ? { ...p, tabs: list, active: id } : p)),
      activePane: from.id,
    });
    return;
  }
  // The other side may already show the same thing: then keep that one.
  const key = s.tabs[id]?.key;
  const twin = target.tabs.find((t) => s.tabs[t]?.key === key);
  const tabs = { ...s.tabs };
  if (twin) delete tabs[twin];
  const list = target.tabs.filter((t) => t !== twin);
  list.splice(Math.min(index ?? list.length, list.length), 0, id);
  const left = from.tabs.filter((t) => t !== id);
  const next = left.length > 0 ? (s.recent.find((t) => left.includes(t)) ?? left[0] ?? null) : null;
  commit({
    tabs,
    ...tidyPanes(
      panes.map((p) => {
        if (p.id === targetId) return { ...p, tabs: list, active: id };
        if (p.id === from.id) return { ...p, tabs: left, active: p.active === id ? next : p.active };
        return p;
      }),
      targetId,
    ),
  });
}

export const patchTab = (id: string, patch: Partial<Pick<Tab, 'dirty' | 'preview' | 'params'>>) =>
  set((s) => {
    const tab = s.tabs[id];
    if (!tab) return s;
    const same = (Object.keys(patch) as Array<keyof typeof patch>).every((k) => tab[k] === patch[k]);
    if (same) return s;
    const next = { ...tab, ...patch };
    // A file that moved keeps its tab, under its new name.
    if ('params' in patch) next.key = `${tab.type}:${viewType(tab.type)?.key(next.params) ?? ''}`;
    return { tabs: { ...s.tabs, [id]: next } };
  });

/** Someone walked on inside a tab, for example into a box of the blueprint: a stop like any other. */
export function walkTo(tabId: string, params: unknown): void {
  const { tabs } = get();
  const tab = tabs[tabId];
  if (tab) commit({ tabs: { ...tabs, [tabId]: { ...tab, params } } });
}

/** Next or previous in the list, going around at the ends. */
export function stepTab(by: 1 | -1) {
  const s = get();
  const all = s.panes.flatMap((p) => p.tabs);
  const now = all.indexOf(activeTab(s)?.id ?? '');
  const next = all[(now + by + all.length) % all.length];
  if (next) showTab(next);
}
/** Moves the tab in front one place up or down in the list, across sides. */
export function nudgeTab(by: 1 | -1) {
  const s = get();
  const tab = activeTab(s);
  const at = s.panes.findIndex((p) => p.id === s.activePane);
  const pane = s.panes[at];
  if (!tab || !pane) return;
  const index = pane.tabs.indexOf(tab.id);
  const inside = by === 1 ? index < pane.tabs.length - 1 : index > 0;
  if (inside) return moveTab(tab.id, pane.id, by === 1 ? index + 2 : index - 1);
  const next = s.panes[at + by];
  if (next) moveTab(tab.id, next.id, by === 1 ? 0 : next.tabs.length);
}

export const togglePanel = (side: 'right' | 'bottom', panel?: string, open?: boolean) =>
  set((s) => {
    const now = s[side];
    const same = !panel || panel === now.panel;
    const next = open ?? (same ? !now.open || s.focusMode : true);
    return {
      [side]: { ...now, panel: panel ?? now.panel, open: next },
      // Asking for a panel ends focus mode, otherwise nothing would seem to happen.
      focusMode: s.focusMode && !next,
    } as Partial<WorkspaceState>;
  });
export const toggleSidebar = () =>
  set((s) => ({
    sidebar: { ...s.sidebar, open: s.focusMode ? true : !s.sidebar.open },
    focusMode: false,
  }));
/** For anything that's about to happen in the sidebar. Focus mode hides it, so that ends too. */
export const showSidebar = () => set((s) => ({ sidebar: { ...s.sidebar, open: true }, focusMode: false }));
export const toggleFocusMode = () => set((s) => ({ focusMode: !s.focusMode }));
export const resetWorkspace = () => {
  cursors.clear();
  set(initialWorkspace(), true);
};

export const canGoBack = (s: WorkspaceState = get()) => s.trail.at > 0;
export const canGoForward = (s: WorkspaceState = get()) => s.trail.at < s.trail.places.length - 1;
/** Back to where you were before the last jump, or forward again. */
export function retrace(by: 1 | -1) {
  const { places, at } = get().trail;
  const here = places[at];
  const next = places[at + by];
  if (!next) return;
  const tab = activeTab();
  const left = tab && here?.key === tab.key ? cursors.get(tab.id) : undefined;
  retracing = true;
  try {
    const id = open(next.type, next.params, {});
    if (id && next.range) reveal(id, next.range, true);
  } finally {
    retracing = false;
  }
  set({ trail: { places: here && left ? places.with(at, { ...here, range: left }) : places, at: at + by } });
}

function reveal(tab: string, range: Range, select: boolean, about: Pick<Reveal, 'symbolId' | 'saved'> = {}) {
  if (select) cursors.set(tab, range);
  set((s) => ({
    reveals: { ...s.reveals, [tab]: { ...about, range, select, count: (s.reveals[tab]?.count ?? 0) + 1 } },
  }));
}

/** "Click something, it takes you there." The one way to jump anywhere in the app. */
export type Target =
  | { symbolId: SymbolId }
  /** `saved` when the range comes from the file as it was saved, like everything the project knows. */
  | { path: ProjectPath; range?: Range; saved?: boolean }
  /** With what to look at in it, when that isn't simply the first file. */
  | { momentId: string; path?: ProjectPath; symbolId?: SymbolId }
  | { noteId: string }
  | { blueprint: SymbolId | ProjectPath | null };

export function goTo(target: Target, options: OpenOptions = {}): void {
  if ('blueprint' in target) {
    openView('blueprint', { focus: target.blueprint }, options);
    return;
  }
  if ('momentId' in target) {
    openView('timeline', { ...target }, options);
    return;
  }
  if ('noteId' in target) {
    openView('notes', { noteId: target.noteId }, options);
    return;
  }
  let path: ProjectPath;
  let range: Range | undefined;
  if ('symbolId' in target) {
    const symbol = useGraph.getState().graph.symbols[target.symbolId];
    path = symbol?.path ?? pathOfSymbol(target.symbolId);
    range = symbol?.kind === 'file' ? undefined : symbol?.nameRange;
  } else {
    path = target.path;
    range = target.range;
  }
  const tab = open('editor', { path }, options, range);
  const about = 'symbolId' in target ? { symbolId: target.symbolId } : { saved: target.saved };
  if (tab && range) reveal(tab, range, !options.quietly, about);
}

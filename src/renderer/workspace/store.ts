/** Which tabs and panels are open. v0, owned by the `workspace` area. */
import { create } from 'zustand';
import type { ProjectPath, Range, SymbolId } from '../../shared';
import { newId } from '../../shared';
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
  /** Goes up each time, so asking for the same place twice works. */
  count: number;
  /** Put the cursor there, or only show it. */
  select: boolean;
}

interface WorkspaceState {
  tabs: Record<string, Tab>;
  panes: Pane[];
  activePane: string;
  reveals: Record<string, Reveal>;
  sidebar: { open: boolean; width: number };
  right: { open: boolean; panel: string; width: number };
  bottom: { open: boolean; panel: string; height: number };
}

const firstPane: Pane = { id: 'pane_1', tabs: [], active: null };
const initial = (): WorkspaceState => ({
  tabs: {},
  panes: [firstPane],
  activePane: firstPane.id,
  reveals: {},
  sidebar: { open: true, width: 264 },
  right: { open: true, panel: 'chat', width: 380 },
  bottom: { open: false, panel: 'terminal', height: 260 },
});
export const useWorkspace = create<WorkspaceState>(initial);
const { getState: get, setState: set } = useWorkspace;

export interface OpenOptions {
  preview?: boolean;
  /** Open beside the current pane, making a second one when there's only one. */
  beside?: boolean;
  /** Keep the keyboard where it is. */
  quietly?: boolean;
}

export function openView(type: string, params: unknown, options: OpenOptions = {}): string | null {
  const view = viewType(type);
  if (!view) return null;
  const key = `${type}:${view.key(params)}`;
  const state = get();
  const panes = [...state.panes];
  const existing = Object.values(state.tabs).find((t) => t.key === key);
  if (existing && !options.beside) {
    const pane = panes.find((p) => p.tabs.includes(existing.id));
    if (!pane) return null;
    set({
      tabs: {
        ...state.tabs,
        [existing.id]: { ...existing, params, preview: existing.preview && Boolean(options.preview) },
      },
      panes: panes.map((p) => (p.id === pane.id ? { ...p, active: existing.id } : p)),
      activePane: options.quietly ? state.activePane : pane.id,
    });
    return existing.id;
  }
  let pane = panes.find((p) => p.id === state.activePane) ?? panes[0] ?? firstPane;
  if (options.beside) {
    const other = panes.find((p) => p.id !== state.activePane);
    pane = other ?? { id: newId('pane'), tabs: [], active: null };
    if (!other) panes.push(pane);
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
  set({
    tabs,
    panes: panes.map((p) => (p.id === paneId ? { ...p, tabs: list, active: id } : p)),
    activePane: options.quietly ? state.activePane : paneId,
  });
  return id;
}

export function closeTab(id: string) {
  const state = get();
  const { [id]: gone, ...tabs } = state.tabs;
  if (!gone) return;
  const panes = state.panes
    .map((p) => {
      if (!p.tabs.includes(id)) return p;
      const index = p.tabs.indexOf(id);
      const list = p.tabs.filter((t) => t !== id);
      return {
        ...p,
        tabs: list,
        active: p.active === id ? (list[Math.min(index, list.length - 1)] ?? null) : p.active,
      };
    })
    .filter((p, _i, all) => p.tabs.length > 0 || all.length === 1);
  set({
    tabs,
    panes,
    activePane: panes.some((p) => p.id === state.activePane)
      ? state.activePane
      : (panes[0]?.id ?? firstPane.id),
  });
}
export const showTab = (id: string) =>
  set((s) => {
    const pane = s.panes.find((p) => p.tabs.includes(id));
    if (!pane) return s;
    return { activePane: pane.id, panes: s.panes.map((p) => (p === pane ? { ...p, active: id } : p)) };
  });
export const patchTab = (id: string, patch: Partial<Pick<Tab, 'dirty' | 'preview' | 'params'>>) =>
  set((s) => (s.tabs[id] ? { tabs: { ...s.tabs, [id]: { ...s.tabs[id], ...patch } } } : s));
export const togglePanel = (side: 'right' | 'bottom', panel?: string, open?: boolean) =>
  set((s) => {
    const now = s[side];
    const same = !panel || panel === now.panel;
    return {
      [side]: { ...now, panel: panel ?? now.panel, open: open ?? (same ? !now.open : true) },
    } as Partial<WorkspaceState>;
  });
export const toggleSidebar = () => set((s) => ({ sidebar: { ...s.sidebar, open: !s.sidebar.open } }));
export const resetWorkspace = () => set(initial(), true);

/** "Click something, it takes you there." The one way to jump anywhere in the app. */
export type Target =
  | { symbolId: SymbolId }
  | { path: ProjectPath; range?: Range }
  | { momentId: string }
  | { noteId: string }
  | { blueprint: SymbolId | ProjectPath | null };

export function goTo(target: Target, options: OpenOptions = {}): void {
  if ('blueprint' in target) {
    openView('blueprint', { focus: target.blueprint }, options);
    return;
  }
  if ('momentId' in target) {
    openView('timeline', { momentId: target.momentId }, options);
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
    path = symbol?.path ?? target.symbolId.split('#')[0] ?? target.symbolId;
    range = symbol?.nameRange;
  } else {
    path = target.path;
    range = target.range;
  }
  const tab = openView('editor', { path }, options);
  if (tab && range) {
    const place = range;
    set((s) => ({
      reveals: {
        ...s.reveals,
        [tab]: { range: place, select: !options.quietly, count: (s.reveals[tab]?.count ?? 0) + 1 },
      },
    }));
  }
}

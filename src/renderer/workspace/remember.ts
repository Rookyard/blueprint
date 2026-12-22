/** Keeps each project's tabs, sides and panel sizes on this computer, and brings them back. */
import { z } from 'zod';
import { baseName, folderOf, type ProjectPath } from '../../shared';
import { api } from '../api';
import { useProject } from '../state/project';
import { viewType } from './registry';
import {
  closeTabs,
  firstPane,
  initialWorkspace,
  openView,
  type Pane,
  pathOfTab,
  resetWorkspace,
  type Tab,
  useWorkspace,
  type WorkspaceState,
} from './store';

const size = z.number().finite().min(80).max(4000);
const sizes = z.object({
  sidebar: z.object({ open: z.boolean(), width: size, tabsHeight: size.optional() }),
  right: z.object({ open: z.boolean(), panel: z.string(), width: size }),
  bottom: z.object({ open: z.boolean(), panel: z.string(), height: size }),
  split: z.number().min(0.1).max(0.9),
});
const saved = sizes.extend({
  version: z.literal(1),
  tabs: z.array(z.object({ id: z.string(), type: z.string(), params: z.unknown(), preview: z.boolean() })),
  panes: z
    .array(z.object({ id: z.string(), tabs: z.array(z.string()), active: z.string().nullable() }))
    .min(1)
    .max(2),
  activePane: z.string(),
  recent: z.array(z.string()),
  recentFiles: z.array(z.string()),
});
type Saved = z.infer<typeof saved>;

const keyFor = (projectId: string) => `workspace:${projectId}`;
/** A project opened for the first time gets the sizes used last. */
const SIZES = 'workspace:sizes';

export function pack(s: WorkspaceState): Saved {
  return {
    version: 1,
    tabs: Object.values(s.tabs).map(({ id, type, params, preview }) => ({
      id,
      type,
      params: viewType(type)?.comesBackWith ?? params,
      preview,
    })),
    panes: s.panes,
    activePane: s.activePane,
    recent: s.recent,
    recentFiles: s.recentFiles,
    sidebar: s.sidebar,
    right: s.right,
    bottom: s.bottom,
    split: s.split,
  };
}

/** Turns what was saved into a state that can't be broken, whatever the file says. */
export function unpack(raw: unknown): WorkspaceState | null {
  const parsed = saved.safeParse(raw);
  if (!parsed.success) return null;
  const s = parsed.data;
  const tabs: Record<string, Tab> = {};
  for (const tab of s.tabs) {
    const view = viewType(tab.type);
    if (!view) continue;
    try {
      const key = `${tab.type}:${view.key(tab.params)}`;
      tabs[tab.id] = { ...tab, key, dirty: false };
    } catch {
      // Params from an older version that this view can't read anymore.
    }
  }
  const seen = new Set<string>();
  const panes = s.panes
    .map((pane): Pane => {
      const list = pane.tabs.filter((id) => tabs[id] && !seen.has(id));
      for (const id of list) seen.add(id);
      return {
        id: pane.id,
        tabs: list,
        active: list.includes(pane.active ?? '') ? pane.active : (list[0] ?? null),
      };
    })
    .filter((pane) => pane.tabs.length > 0);
  for (const id of Object.keys(tabs)) if (!seen.has(id)) delete tabs[id];
  if (panes.length === 0) panes.push(firstPane);
  const activePane = panes.some((p) => p.id === s.activePane) ? s.activePane : (panes[0]?.id ?? firstPane.id);
  const { sidebar, right, bottom, split, recentFiles } = s;
  return {
    ...initialWorkspace(),
    tabs,
    panes,
    activePane,
    sidebar,
    right,
    bottom,
    split,
    recent: s.recent.filter((id) => tabs[id]),
    recentFiles,
  };
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or off. Nothing here is worth stopping for.
  }
}

/** Files whose tab came back but that aren't in the project anymore. */
export async function goneFiles(paths: ProjectPath[]): Promise<Set<ProjectPath>> {
  const folders = new Map<ProjectPath, ProjectPath[]>();
  for (const path of paths) folders.set(folderOf(path), [...(folders.get(folderOf(path)) ?? []), path]);
  const gone = new Set<ProjectPath>();
  await Promise.all(
    [...folders].map(async ([folder, inside]) => {
      const entries = await api.files.list(folder).catch(() => []);
      const names = new Set(entries.map((e) => e.name));
      for (const path of inside) if (!names.has(baseName(path))) gone.add(path);
    }),
  );
  return gone;
}

let project: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function save() {
  clearTimeout(timer);
  timer = undefined;
  if (!project) return;
  const s = pack(useWorkspace.getState());
  write(keyFor(project), s);
  write(SIZES, { sidebar: s.sidebar, right: s.right, bottom: s.bottom, split: s.split });
}

async function start(id: string) {
  const back = unpack(read(keyFor(id)));
  if (back) {
    useWorkspace.setState(back, true);
  } else {
    resetWorkspace();
    const known = sizes.safeParse(read(SIZES));
    if (known.success) {
      const { sidebar, right, bottom, split } = known.data;
      useWorkspace.setState({ sidebar, right, bottom: { ...bottom, open: false }, split });
    }
    openView('blueprint', { focus: null });
  }
  project = id;
  const tabs = Object.values(useWorkspace.getState().tabs);
  const files = tabs.map(pathOfTab).filter((path) => path !== null);
  if (files.length === 0) return;
  const gone = await goneFiles(files);
  if (project !== id || gone.size === 0) return;
  const now = Object.values(useWorkspace.getState().tabs);
  closeTabs(now.filter((tab) => gone.has(pathOfTab(tab) ?? '') && !tab.dirty).map((tab) => tab.id));
  useWorkspace.setState((s) => ({
    closed: s.closed.filter((c) => !gone.has(pathOfTab(c) ?? '')),
    recentFiles: s.recentFiles.filter((path) => !gone.has(path)),
  }));
}

/** Follows the open project. Starts once, when the app does. */
export function startRemembering(): () => void {
  const change = (next: string | null) => {
    if (next === project) return;
    if (project) save();
    project = null;
    if (next) void start(next);
    else resetWorkspace();
  };
  const stops = [
    useProject.subscribe((s) => change(s.current?.id ?? null)),
    useWorkspace.subscribe(() => {
      if (project) timer ??= setTimeout(save, 400);
    }),
  ];
  addEventListener('pagehide', save);
  addEventListener('blur', save);
  change(useProject.getState().current?.id ?? null);
  return () => {
    for (const stop of stops) stop();
    removeEventListener('pagehide', save);
    removeEventListener('blur', save);
    save();
    project = null;
  };
}

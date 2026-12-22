/** Every open terminal, and what the panel shows of them. */
import type { ITheme } from '@xterm/xterm';
import { create } from 'zustand';
import type { TerminalInfo } from '../../../shared';
import { api } from '../../api';
import { useProject } from '../../state/project';
import { settingsNow } from '../../state/settings';
import { askPerson, toastError } from '../../ui';
import { togglePanel, useWorkspace } from '../../workspace/store';
import type { Hint, Screen } from './Screen';
import { programTitle } from './titles';

interface TerminalsState {
  list: TerminalInfo[];
  /** What runs in each one, from the title its program set. */
  running: Record<string, string | null>;
  active: string | null;
  finding: boolean;
  matches: { at: number; count: number };
  hint: Hint | null;
  /** Why the last try to open one failed. */
  problem: { code: string; message: string; hint?: string } | null;
}
export const useTerminals = create<TerminalsState>(() => ({
  list: [],
  running: {},
  active: null,
  finding: false,
  matches: { at: 0, count: 0 },
  hint: null,
  problem: null,
}));
const { getState: get, setState: set } = useTerminals;

/** Set before the first terminal is made. */
let ScreenHere: typeof Screen;
const screens = new Map<string, Screen>();
export const screenOf = (id: string) => screens.get(id);
export const activeScreen = () => screens.get(get().active ?? '');

/** The look, kept here so a terminal opened while the panel is closed starts out right. */
let look: { theme: ITheme; fontSize: number } = { theme: {}, fontSize: 12.5 };
export function setLook(next: typeof look) {
  look = next;
  for (const screen of screens.values()) screen.restyle(next.theme, next.fontSize);
}

let files = new Set<string>();
let filesAt = 0;
/** The project's files, for links. Asked for again now and then, and only while someone looks. */
function hasFile(path: string): boolean {
  if (Date.now() - filesAt > 5000) {
    filesAt = Date.now();
    void api.files.all().then(
      (all) => {
        files = new Set(all);
      },
      () => {},
    );
  }
  return files.has(path);
}

function addScreen(info: TerminalInfo): Screen {
  const known = screens.get(info.id);
  if (known) return known;
  const screen = new ScreenHere(info.id, {
    ...look,
    windows: useProject.getState().app.platform === 'win32',
    root: () => useProject.getState().current?.root ?? null,
    hasFile,
    onTitle: (title) => set((s) => ({ running: { ...s.running, [info.id]: programTitle(title) } })),
    onHint: (hint) => set({ hint }),
    onFind: () => set({ finding: true }),
    onClose: () => void closeTerminal(info.id),
    onMatches: (at, count) => set({ matches: { at, count } }),
    askToPaste: async (lines) =>
      (await askPerson({
        title: `Paste ${lines} lines?`,
        text: 'This shell runs each line as soon as it arrives.',
        yes: 'Paste and run',
      })) === 'yes',
  });
  screens.set(info.id, screen);
  void screen.load().catch(toastError);
  if (!info.running) screen.showEnd(info.exitCode);
  return screen;
}

function changed(info: TerminalInfo) {
  if (info.closed) return remove(info.id);
  const { list, running } = get();
  const before = list.find((t) => t.id === info.id);
  addScreen(info);
  if (before?.running && !info.running) {
    // Typing `exit` means "I'm done here". Anything else is worth reading.
    const screen = screens.get(info.id);
    if (info.exitCode === 0 || screen?.wasAskedToEnd()) return void closeTerminal(info.id);
    screen?.showEnd(info.exitCode);
  }
  if (before && !before.running && info.running) screens.get(info.id)?.showStart();
  set({
    list: before ? list.map((t) => (t.id === info.id ? info : t)) : [...list, info],
    running: info.running ? running : { ...running, [info.id]: null },
  });
}
function remove(id: string) {
  screens.get(id)?.dispose();
  screens.delete(id);
  set((s) => {
    const at = s.list.findIndex((t) => t.id === id);
    const list = s.list.filter((t) => t.id !== id);
    const next = s.active === id ? (list[Math.min(Math.max(at, 0), list.length - 1)]?.id ?? null) : s.active;
    const { [id]: _gone, ...running } = s.running;
    return { list, active: next, running, finding: s.finding && list.length > 0 };
  });
}

let started: Promise<void> | null = null;
/** Starts listening the first time anything needs a terminal. */
export function startTerminals(): Promise<void> {
  started ??= (async () => {
    ({ Screen: ScreenHere } = await import('./Screen'));
    api.on('terminal:data', (event) => {
      const screen = screens.get(event.id);
      if (screen) screen.add(event);
      else void api.terminal.received?.(event.id, event.data.length).catch(() => {});
    });
    api.on('terminal:changed', changed);
    for (const info of await api.terminal.list()) changed(info);
    if (!get().active) set((s) => ({ active: s.list[0]?.id ?? null }));
  })();
  return started;
}

let opening: Promise<TerminalInfo | null> | null = null;
export async function newTerminal(shell?: string): Promise<TerminalInfo | null> {
  // A double click means one terminal, not two.
  opening ??= (async () => {
    try {
      await startTerminals();
      const size = activeScreen()?.term;
      const info = await api.terminal.create({
        shell: shell ?? settingsNow().terminal.shell ?? undefined,
        columns: size?.cols ?? 110,
        rows: size?.rows ?? 14,
      });
      changed(info);
      set({ active: info.id, problem: null });
      return info;
    } catch (error) {
      const { code = 'unexpected', message, hint } = error as Error & { code?: string; hint?: string };
      if (get().list.length > 0) toastError(error);
      else set({ problem: { code, message, hint } });
      return null;
    }
  })();
  try {
    return await opening;
  } finally {
    opening = null;
  }
}
/** The panel is showing: make sure there's something in it. */
export async function haveOne() {
  await startTerminals();
  if (get().list.length === 0) await newTerminal();
}
export async function closeTerminal(id: string) {
  remove(id);
  await api.terminal.close(id).catch(toastError);
  if (get().list.length === 0 && panelOpen()) togglePanel('bottom', 'terminal', false);
}
export async function closeOthers(id: string) {
  for (const terminal of get().list) if (terminal.id !== id) await closeTerminal(terminal.id);
}
export const showOne = (id: string) => set({ active: id, finding: false });
export async function renameTerminal(id: string, title: string) {
  try {
    const info = await api.terminal.rename?.(id, title);
    if (info) changed(info);
  } catch (error) {
    toastError(error);
  }
}
export const setFinding = (finding: boolean) => {
  if (!finding) activeScreen()?.stopFinding();
  set({ finding, matches: { at: 0, count: 0 } });
};

/** What a tab says. */
export function nameOf(info: TerminalInfo, running: string | null | undefined): string {
  return info.named || !running ? info.title : running;
}

export const panelOpen = () => {
  const { bottom } = useWorkspace.getState();
  return bottom.open && bottom.panel === 'terminal';
};
let wantsFocus = false;
/** The next screen that shows takes the keyboard. */
export const takeFocus = () => {
  wantsFocus = true;
  requestAnimationFrame(() => {
    if (wantsFocus && activeScreen()?.element.isConnected) giveFocus();
  });
};
export function giveFocus() {
  if (!wantsFocus) return;
  wantsFocus = false;
  activeScreen()?.focus();
}
/** Opens and focuses it, focuses it when it's open, and closes it when the keyboard is already there. */
export function toggleTerminal() {
  if (panelOpen() && activeScreen()?.element.contains(document.activeElement)) {
    togglePanel('bottom', 'terminal', false);
    document.querySelector<HTMLElement>('main .cm-content')?.focus();
    return;
  }
  togglePanel('bottom', 'terminal', true);
  takeFocus();
}

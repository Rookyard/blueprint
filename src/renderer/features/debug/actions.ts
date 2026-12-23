/** Everything a person can do with a program: start it, let it go on, step through it and stop it. */
import { create } from 'zustand';
import type { Breakpoint, DebugSession, DebugStart, ProjectPath, StepKind } from '../../../shared';
import { api } from '../../api';
import { useDebug } from '../../state/debug';
import { toastError } from '../../ui';
import { goTo, pathOfTab, togglePanel, useWorkspace } from '../../workspace/store';
import { openEditors, saveFile, unsavedFiles } from '../editor/public';
import { frameNow, useLook } from './look';
import { remember, remembered } from './remembered';

interface DebugUi {
  /** The list of things to run is open, maybe with a file somebody pointed at. */
  choosing: null | { path?: ProjectPath };
  /** The breakpoint whose details are being written, or the place where one with details will be. */
  editing: null | { path: ProjectPath; line: number; point?: Breakpoint; about: 'when' | 'log' | 'after' };
  /** Ended programs whose last words were read. */
  put: ReadonlySet<string>;
}
export const useDebugUi = create<DebugUi>(() => ({ choosing: null, editing: null, put: new Set() }));

const now = () => useDebug.getState();
export const currentSession = (): DebugSession | undefined =>
  now().sessions.find((s) => s.id === now().current);
export const isGoing = (session: DebugSession | undefined): boolean =>
  session !== undefined && session.state !== 'ended';
export const isPaused = (): boolean => currentSession()?.state === 'paused';

/** Tells the person when it didn't work, so buttons and keys can just call. */
const safely =
  <A extends unknown[]>(work: (...args: A) => Promise<unknown>) =>
  async (...args: A): Promise<void> => {
    try {
      await work(...args);
    } catch (error) {
      toastError(error);
    }
  };

/** The program runs what's on the disk, so what was typed goes there first. */
async function saveAll(): Promise<boolean> {
  for (const path of unsavedFiles()) if (!(await saveFile(path))) return false;
  return true;
}
/** Between the key and the program there's a moment, and a key pressed twice means one program. */
let beginning = false;
/** Throws when it can't be started. The dialog says why, and everyone else uses `run`. */
export async function begin(start: DebugStart, title: string): Promise<void> {
  if (beginning) return;
  beginning = true;
  try {
    await beginOne(start, title);
  } finally {
    beginning = false;
  }
}
async function beginOne(start: DebugStart, title: string): Promise<void> {
  if (!(await saveAll())) return;
  // The ones that are over make room. Those still going stay.
  for (const old of now().sessions) if (old.state === 'ended') await api.debug.clear(old.id).catch(() => {});
  const session = await api.debug.start(start);
  remember({ last: { start, title } });
  useDebug.setState({ current: session.id });
  useDebugUi.setState({ choosing: null });
  togglePanel('bottom', 'output', true);
}
export const run = safely(begin);

export const choose = (path?: ProjectPath): void => useDebugUi.setState({ choosing: { path } });
/** The first time it asks what to run. After that, the same thing again. */
export async function startOrChoose(): Promise<void> {
  const { last } = remembered();
  if (beginning) return;
  if (!last || now().sessions.some(isGoing)) return choose();
  try {
    await begin(last.start, last.title);
  } catch {
    // It may be gone, or need something first. The list says so.
    choose();
  }
}
/** "Debug this file", from the editor and the file list. */
export const debugFile = safely(async (path: ProjectPath) => {
  const target = await api.debug.targetFor(path);
  if (!target || target.needs) return choose(path);
  await begin({ targetId: target.id, path }, target.title);
});

const withCurrent = (work: (session: DebugSession) => Promise<unknown>) =>
  safely(async () => {
    const session = currentSession();
    if (session) await work(session);
  });
export const goOn = withCurrent((s) => api.debug.goOn(s.id));
export const pause = withCurrent((s) => api.debug.pause(s.id));
export const stop = withCurrent(async (s) => {
  await api.debug.stop(s.id);
  // Stopped on purpose: nothing left to say about it.
  putAway(s.id);
});
export const again = withCurrent(async (s) => {
  if (beginning) return;
  beginning = true;
  try {
    if (!(await saveAll())) return;
    const next = await api.debug.again(s.id);
    useDebug.setState({ current: next.id });
  } finally {
    beginning = false;
  }
});
export const step = (kind: StepKind) => {
  stepped = Date.now();
  return withCurrent((s) => api.debug.step(s.id, kind, useLook.getState().threadId ?? undefined))();
};
let stepped = 0;
/** A step that takes longer than this is a program that runs. */
const STEP = 1500;
/**
 * Stands still, or is about to again. While a step is on its way the program runs for a moment, and a
 * key pressed right behind it still means the same. The debugger waits with it until the step is done.
 */
export const canMove = (): boolean =>
  isPaused() || (currentSession()?.state === 'running' && Date.now() - stepped < STEP);
export const runTo = (path: ProjectPath, line: number) =>
  withCurrent((s) => api.debug.runTo(s.id, path, line))();
export const showSession = (id: string): void => useDebug.setState({ current: id });
/** Takes an ended one off the strip. What it wrote stays in the output until something else starts. */
export function putAway(id: string): void {
  useDebugUi.setState((s) => ({ put: new Set([...s.put, id]) }));
}
export const clear = safely(async (id: string) => api.debug.clear(id));

export const pointAt = (path: ProjectPath, line: number): Breakpoint | undefined =>
  now().breakpoints.find((p) => p.path === path && p.line === line);
export const togglePoint = safely(async (path: ProjectPath, line: number) => {
  const point = pointAt(path, line);
  if (point) await api.debug.removeBreakpoint(point.id);
  else await api.debug.setBreakpoint({ path, line });
});
export const removePoint = safely(async (id: string) => api.debug.removeBreakpoint(id));
export const removeAllPoints = safely(async () => api.debug.removeAllBreakpoints());
/** Only what the person decides goes back. The rest is the program's answer to it. */
export const changePoint = safely(async (point: Breakpoint, patch: Partial<Breakpoint>) => {
  const { id, path, line, on, when, log, after } = { ...point, ...patch };
  await api.debug.setBreakpoint({
    id,
    path,
    line,
    on,
    ...(when ? { when } : {}),
    ...(log ? { log } : {}),
    ...(after && after > 1 ? { after } : {}),
  });
});
export const turnAll = safely(async (on: boolean) => {
  for (const point of now().breakpoints) if (point.on !== on) await changePoint(point, { on });
});

/** The file and line the cursor is in, for keys. */
export function cursorPlace(): { path: ProjectPath; line: number } | null {
  const { panes, activePane, tabs } = useWorkspace.getState();
  const front = panes.find((p) => p.id === activePane)?.active;
  const path = pathOfTab(front ? tabs[front] : undefined);
  if (!path || (front && tabs[front]?.type !== 'editor')) return null;
  const all = openEditors().filter((e) => e.path === path);
  const view = (all.find((e) => e.view.hasFocus) ?? all.find((e) => e.view.dom.offsetParent) ?? all[0])?.view;
  return view ? { path, line: view.state.doc.lineAt(view.state.selection.main.head).number } : null;
}

const lineAt = (line: number, column = 0) => ({ start: { line, column }, end: { line, column } });
export const showLine = (path: ProjectPath, line: number, quietly = false): void =>
  goTo({ path, range: lineAt(line), saved: true }, { quietly });
/** To the code of the function that's looked at. */
export function showCode(): void {
  const frame = frameNow();
  const at = currentSession()?.paused?.at;
  if (frame?.path) showLine(frame.path, frame.line);
  else if (at) showLine(at.path, at.line);
}
export function showInBlueprint(): void {
  const symbol = frameNow()?.symbolId ?? currentSession()?.paused?.at?.symbolId;
  goTo({ blueprint: symbol ?? null });
}

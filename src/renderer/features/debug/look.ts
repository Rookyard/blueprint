/**
 * What can be seen while a program stands still: how it got here, what everything is right now, and
 * what changed since the last stop. Asked for once for each stop and shared by the panel, the editor
 * and the blueprint.
 */
import { create } from 'zustand';
import type { DebugFrame, DebugScope, DebugSession, DebugValue } from '../../../shared';
import { api } from '../../api';
import { useDebug } from '../../state/debug';
import { remember, remembered } from './remembered';

export interface Inside {
  values: DebugValue[];
  more: boolean;
}
export interface Watched {
  value?: DebugValue;
  problem?: string;
}
interface Look {
  sessionId: string | null;
  /** Goes up with each stop. */
  turn: number;
  threadId: string | null;
  frames: DebugFrame[];
  frameId: string | null;
  scopes: DebugScope[];
  /** The program takes its time to answer what's in there. */
  reading: boolean;
  /** What's in a value, by its `ref`. */
  inside: Record<string, Inside>;
  /** Opened or closed by hand. Goes by the way to a value, so it holds from one stop to the next. */
  open: Record<string, boolean>;
  /** Every value seen at this stop, by the way to it, and the same from the stops before. */
  seen: Record<string, string>;
  before: Record<string, string>;
  watches: string[];
  watched: Record<string, Watched>;
}
const nothing = {
  sessionId: null,
  threadId: null,
  frames: [],
  frameId: null,
  scopes: [],
  reading: false,
  inside: {},
  seen: {},
  watched: {},
};
export const useLook = create<Look>(() => ({ ...nothing, turn: 0, open: {}, before: {}, watches: [] }));
const { getState: get, setState: set } = useLook;

export const frameNow = (s: Look = get()): DebugFrame | undefined => s.frames.find((f) => f.id === s.frameId);
/** The way to a value: the function it's in, the scope, and the names on the way. */
export const wayTo = (frame: Pick<DebugFrame, 'name'> | undefined, ...names: string[]): string =>
  [frame?.name ?? '', ...names].join('\n');
/** The same for something that's kept an eye on, which is asked for by itself. */
export const watchWay = (text: string): string => `watch\n${text}`;
/** It was something else at the last stop. */
export const hasChanged = (s: Pick<Look, 'before'>, way: string, value: string): boolean => {
  const old = s.before[way];
  return old !== undefined && old !== value;
};

const DEEPEST = 6;
const PART = 100;
/** Everything that's open, from one value downwards. */
async function readInto(
  sessionId: string,
  ref: string,
  way: string,
  into: { inside: Look['inside']; seen: Look['seen'] },
  deep = 0,
): Promise<void> {
  const found = await api.debug.inside(sessionId, ref, 0, PART).catch(() => null);
  if (!found) return;
  into.inside[ref] = found;
  await Promise.all(
    found.values.map(async (value) => {
      const here = `${way}\n${value.name}`;
      into.seen[here] = value.value;
      if (value.ref && !value.lazy && deep < DEEPEST && get().open[here]) {
        await readInto(sessionId, value.ref, here, into, deep + 1);
      }
    }),
  );
}
async function readWatches(sessionId: string, frameId: string | null): Promise<Look['watched']> {
  const list = await Promise.all(
    get().watches.map(async (text): Promise<[string, Watched]> => {
      try {
        const options = { ...(frameId ? { frameId } : {}), look: true };
        return [text, { value: await api.debug.evaluate(sessionId, text, options) }];
      } catch (error) {
        return [text, { problem: error instanceof Error ? error.message : 'Not here' }];
      }
    }),
  );
  return Object.fromEntries(list);
}

/** Which function is looked at. The rest of the screen follows it. */
export async function pickFrame(frameId: string): Promise<void> {
  const { sessionId, turn } = get();
  if (!sessionId) return;
  set({ frameId });
  await readFrame(sessionId, frameId, turn);
}
async function readFrame(sessionId: string, frameId: string, turn: number): Promise<void> {
  const frame = get().frames.find((f) => f.id === frameId);
  const scopes = await api.debug.scopes(sessionId, frameId).catch(() => [] as DebugScope[]);
  const read = { inside: {} as Look['inside'], seen: {} as Look['seen'] };
  const [watched] = await Promise.all([
    readWatches(sessionId, frameId),
    ...scopes.map((scope) => {
      const way = wayTo(frame, scope.name);
      return (get().open[way] ?? scope.open) ? readInto(sessionId, scope.ref, way, read) : undefined;
    }),
  ]);
  // Someone went on, or to another function, while this was asked.
  if (get().turn !== turn || get().frameId !== frameId) return;
  for (const [text, { value }] of Object.entries(watched)) {
    if (value) read.seen[watchWay(text)] = value.value;
  }
  set((s) => ({ scopes, reading: false, inside: read.inside, seen: { ...s.seen, ...read.seen }, watched }));
}

/** The program that `before` and `seen` are about. */
let readFor: string | null = null;
/** Reads the stop: how it got here first, because that says where to look. */
async function read(session: DebugSession, threadId: string | null): Promise<void> {
  const turn = get().turn + 1;
  // Not from the store: it forgets the program while that runs, and a breakpoint may take a while.
  const same = readFor === session.id;
  readFor = session.id;
  set((s) => ({ turn, before: same ? { ...s.before, ...s.seen } : {} }));
  const frames = await api.debug.stack(session.id, threadId ?? undefined).catch(() => [] as DebugFrame[]);
  if (get().turn !== turn) return;
  const first = frames.find((f) => f.from === 'project') ?? frames[0];
  const frameId = first?.id ?? null;
  set({ sessionId: session.id, threadId, frames, frameId, seen: {} });
  if (!frameId) return set({ scopes: [], reading: false, inside: {}, watched: {} });
  // The values of the last stop aren't true here. They only stay as long as nobody could read them.
  const old = setTimeout(() => {
    if (get().turn === turn) set({ scopes: [], reading: true, inside: {}, watched: {} });
  }, LINGER);
  await readFrame(session.id, frameId, turn);
  clearTimeout(old);
}
export async function pickThread(threadId: string): Promise<void> {
  const session = useDebug.getState().sessions.find((x) => x.id === useDebug.getState().current);
  if (session?.state === 'paused') await read(session, threadId);
}

export async function openValue(way: string, ref: string, open: boolean): Promise<void> {
  set((s) => ({ open: { ...s.open, [way]: open } }));
  const { sessionId, inside, turn } = get();
  if (!open || !sessionId || inside[ref]) return;
  const read = { inside: {} as Look['inside'], seen: {} as Look['seen'] };
  await readInto(sessionId, ref, way, read);
  if (get().turn !== turn) return;
  // Nothing came back: say so instead of an arrow that does nothing.
  if (!read.inside[ref]) read.inside[ref] = { values: [], more: false };
  set((s) => ({ inside: { ...s.inside, ...read.inside }, seen: { ...s.seen, ...read.seen } }));
}
export async function readMore(ref: string): Promise<void> {
  const { sessionId, inside, turn } = get();
  const old = inside[ref];
  if (!sessionId || !old) return;
  const next = await api.debug.inside(sessionId, ref, old.values.length, PART);
  if (get().turn !== turn) return;
  set((s) => ({
    inside: { ...s.inside, [ref]: { values: [...old.values, ...next.values], more: next.more } },
  }));
}
/** Gives something another value while the program waits. Everything shown is read again: it may be in two places. */
export async function changeValue(ref: string, name: string, text: string): Promise<void> {
  const { sessionId, turn } = get();
  if (!sessionId) return;
  await api.debug.setValue(sessionId, ref, name, text);
  if (get().turn === turn) await readAgain();
}
/** A question may have changed something. */
export async function readAgain(): Promise<void> {
  const { sessionId, frameId, turn } = get();
  if (sessionId && frameId) await readFrame(sessionId, frameId, turn);
}
/** A value the program works out when asked, such as a getter. */
export async function workOut(ref: string, name: string, way: string): Promise<void> {
  const { sessionId, turn } = get();
  const parent = Object.entries(get().inside).find(([, one]) =>
    one.values.some((v) => v.ref === ref && v.name === name),
  );
  if (!sessionId || !parent) return;
  const found = await api.debug.inside(sessionId, ref, 0, PART);
  const [value] = found.values;
  if (!value || get().turn !== turn) return;
  // Not one answer but what's inside it: then it opens like everything else.
  if (found.values.length > 1) {
    set((s) => ({ open: { ...s.open, [way]: true }, inside: { ...s.inside, [ref]: found } }));
    return;
  }
  const [key, one] = parent;
  const values = one.values.map((v) => (v.ref === ref && v.name === name ? { ...value, name } : v));
  set((s) => ({
    inside: { ...s.inside, [key]: { ...one, values } },
    seen: { ...s.seen, [way]: value.value },
  }));
}

export async function watch(text: string): Promise<void> {
  const wanted = text.trim();
  if (!wanted || get().watches.includes(wanted)) return;
  set((s) => ({ watches: [...s.watches, wanted] }));
  remember({ watches: get().watches });
  await lookAgain();
}
export function unwatch(text: string): void {
  set((s) => ({ watches: s.watches.filter((w) => w !== text) }));
  remember({ watches: get().watches });
}
async function lookAgain(): Promise<void> {
  const { sessionId, frameId, turn } = get();
  if (!sessionId) return;
  const watched = await readWatches(sessionId, frameId);
  if (get().turn === turn) set({ watched });
}

/** How long the last stop stays on the screen while a step is on its way, so nothing flickers. */
const LINGER = 260;
let shown = '';
let timer: ReturnType<typeof setTimeout> | undefined;
const stopped = new Set<(session: DebugSession) => void>();
/** Called once for each time a program stops, before anything about it has been read. */
export const onStop = (then: (session: DebugSession) => void): void => void stopped.add(then);

function follow(): void {
  const { sessions, current } = useDebug.getState();
  const session = sessions.find((x) => x.id === current);
  if (session?.state !== 'paused' || !session.paused) {
    shown = '';
    if (get().sessionId === null || timer !== undefined) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        set((s) => ({ ...nothing, turn: s.turn + 1, before: { ...s.before, ...s.seen } }));
      },
      session && session.state !== 'ended' ? LINGER : 0,
    );
    return;
  }
  clearTimeout(timer);
  timer = undefined;
  const now = `${session.id} ${JSON.stringify(session.paused)}`;
  if (now === shown) return;
  shown = now;
  for (const then of stopped) then(session);
  void read(session, session.paused.threadId);
}
/** Starts once, when the feature loads. */
export function startLooking(): void {
  useDebug.subscribe((now, before) => {
    if (now.sessions !== before.sessions || now.current !== before.current) follow();
  });
}
/** Another project: its own things to keep an eye on. */
export function startOver(): void {
  set((s) => ({ ...nothing, turn: s.turn + 1, open: {}, before: {}, watches: remembered().watches ?? [] }));
}

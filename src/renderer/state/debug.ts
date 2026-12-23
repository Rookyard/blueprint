import { create } from 'zustand';
import type { Breakpoint, DebugLine, DebugSession, StopOnErrors, SymbolId } from '../../shared';
import { api } from '../api';

interface DebugStore {
  /** Newest last. Ended ones stay until they're cleared. */
  sessions: DebugSession[];
  /** The one the screen is about. */
  current: string | null;
  breakpoints: Breakpoint[];
  /** The functions the program went through last, oldest first. */
  path: SymbolId[];
  /** What each program wrote so far, by session. */
  lines: Record<string, DebugLine[]>;
  stopOnErrors: StopOnErrors;
}
const empty: DebugStore = {
  sessions: [],
  current: null,
  breakpoints: [],
  path: [],
  lines: {},
  stopOnErrors: 'uncaught',
};
/** The newest lines are kept. A program that never stops talking can't fill the memory. */
const MOST_LINES = 3000;
export const useDebug = create<DebugStore>(() => empty);
export const useDebugSession = (): DebugSession | undefined =>
  useDebug((s) => s.sessions.find((x) => x.id === s.current));

/** Adds what's new. A line that came twice, once by asking and once by itself, shows once. */
function addLines(fresh: DebugLine[]): void {
  if (fresh.length === 0) return;
  useDebug.setState((s) => {
    const lines = { ...s.lines };
    for (const id of new Set(fresh.map((l) => l.sessionId))) {
      const old = lines[id] ?? [];
      const last = old.at(-1)?.n ?? 0;
      const mine = fresh.filter((l) => l.sessionId === id);
      const all = mine.every((l) => l.n > last)
        ? [...old, ...mine]
        : [...new Map([...old, ...mine].map((l) => [l.n, l])).values()].sort((a, b) => a.n - b.n);
      lines[id] = all.slice(-MOST_LINES);
    }
    return { lines };
  });
}

export function startDebug(): void {
  let asked = 0;
  const reload = async () => {
    const mine = ++asked;
    const [sessions, breakpoints, stopOnErrors] = await Promise.all([
      api.debug.sessions(),
      api.debug.breakpoints(),
      api.debug.stopOnErrors(),
    ]).catch(() => [[], [], 'uncaught'] as [DebugSession[], Breakpoint[], StopOnErrors]);
    if (mine !== asked) return;
    useDebug.setState({ sessions, breakpoints, stopOnErrors, current: sessions.at(-1)?.id ?? null });
    for (const session of sessions) {
      api.debug.lines(session.id).then(
        (lines) => mine === asked && addLines(lines),
        () => {},
      );
    }
  };
  api.on('debug:changed', (session) =>
    useDebug.setState((s) => {
      const known = s.sessions.some((x) => x.id === session.id);
      const sessions = known
        ? s.sessions.map((x) => (x.id === session.id ? session : x))
        : [...s.sessions, session];
      // A new one, or one that just stopped somewhere, is what the person wants to see.
      const current = !known || session.state === 'paused' ? session.id : (s.current ?? session.id);
      return { sessions, current };
    }),
  );
  api.on('debug:cleared', ({ sessionId }) =>
    useDebug.setState((s) => {
      const sessions = s.sessions.filter((x) => x.id !== sessionId);
      const { [sessionId]: _gone, ...lines } = s.lines;
      const current = s.current === sessionId ? (sessions.at(-1)?.id ?? null) : s.current;
      return { sessions, lines, current };
    }),
  );
  api.on('debug:lines', addLines);
  api.on('debug:breakpoints', (breakpoints) => useDebug.setState({ breakpoints }));
  api.on('debug:path', ({ symbols }) => useDebug.setState({ path: symbols }));
  api.on('projects:opened', () => void reload());
  api.on('projects:closed', () => {
    asked++;
    useDebug.setState(empty);
  });
  void reload();
}

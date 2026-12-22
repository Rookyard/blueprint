import { create } from 'zustand';
import type { Breakpoint, DebugSession, SymbolId } from '../../shared';
import { api } from '../api';

interface DebugStore {
  /** Newest last. Ended ones stay until they're cleared. */
  sessions: DebugSession[];
  /** The one the screen is about. */
  current: string | null;
  breakpoints: Breakpoint[];
  /** The functions the program went through last, oldest first. */
  path: SymbolId[];
}
const empty: DebugStore = { sessions: [], current: null, breakpoints: [], path: [] };
export const useDebug = create<DebugStore>(() => empty);
export const useDebugSession = (): DebugSession | undefined =>
  useDebug((s) => s.sessions.find((x) => x.id === s.current));

export function startDebug(): void {
  let asked = 0;
  const reload = async () => {
    const mine = ++asked;
    const [sessions, breakpoints] = await Promise.all([api.debug.sessions(), api.debug.breakpoints()]).catch(
      () => [[], []] as [DebugSession[], Breakpoint[]],
    );
    if (mine === asked) useDebug.setState({ sessions, breakpoints, current: sessions.at(-1)?.id ?? null });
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
      return { sessions, current: s.current === sessionId ? (sessions.at(-1)?.id ?? null) : s.current };
    }),
  );
  api.on('debug:breakpoints', (breakpoints) => useDebug.setState({ breakpoints }));
  api.on('debug:path', ({ symbols }) => useDebug.setState({ path: symbols }));
  api.on('projects:opened', () => void reload());
  api.on('projects:closed', () => {
    asked++;
    useDebug.setState(empty);
  });
  void reload();
}

import { create } from 'zustand';
import type { Moment, ProjectPath, SymbolId } from '../../shared';
import { api } from '../api';

interface HistoryState {
  /** Newest first. The latest few hundred: ask the api for older ones. */
  moments: Moment[];
  more: boolean;
  /** The disk doesn't take the timeline right now. Its newest part is only in memory. */
  held: boolean;
}
export const useHistory = create<HistoryState>(() => ({ moments: [], more: false, held: false }));

const PAGE = 200;
async function reload() {
  useHistory.setState(await api.history.list({ limit: PAGE }));
}
export async function loadOlder(): Promise<void> {
  const { moments, more } = useHistory.getState();
  const oldest = moments.at(-1);
  if (!more || !oldest) return;
  const page = await api.history.list({ before: oldest.seq, limit: PAGE });
  useHistory.setState({ moments: [...moments, ...page.moments], more: page.more });
}
export const lastChangeTo = (moments: Moment[], path: ProjectPath, symbolId?: SymbolId): Moment | undefined =>
  moments.find((m) =>
    m.files.some((f) => f.path === path && (!symbolId || f.symbols.some((s) => s.id === symbolId))),
  );

export function startHistory(): void {
  api.on('history:added', (moment) => {
    useHistory.setState((s) => ({ moments: [moment, ...s.moments.filter((m) => m.id !== moment.id)] }));
  });
  api.on('history:updated', (moment) => {
    useHistory.setState((s) => ({ moments: s.moments.map((m) => (m.id === moment.id ? moment : m)) }));
  });
  api.on('history:held', (held) => useHistory.setState({ held }));
  api.on('projects:opened', () => void reload());
  api.on('projects:closed', () => useHistory.setState({ moments: [], more: false, held: false }));
  void api.projects.current().then((project) => (project ? reload() : undefined));
}

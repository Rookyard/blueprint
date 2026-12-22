import type { TownProject } from '../../field';
import { useProject } from '../../state/project';

/**
 * The person's own projects, for the town that grows. In the order home uses, so nothing moves when
 * home comes in. `first` is the one they used last.
 */
export function townNow(): { projects: TownProject[]; first?: string } {
  const { recent } = useProject.getState();
  const projects = recent
    .slice(0, 9)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => ({ id: p.id, name: p.name, files: p.fileCount }));
  const last = recent.reduce(
    (best, p) => (!best || p.lastOpenedAt > best.lastOpenedAt ? p : best),
    recent[0],
  );
  return { projects, first: last?.id };
}

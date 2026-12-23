/** Which projects stand in the town, and what each looks like there. For the home screen and the way to it. */
import type { RecentProject } from '../../../shared';
import type { TownProject } from '../../field';
import { TOWN_SIZE } from '../../field/town';
import { daysBetween } from './when';

/**
 * The nine that matter most, in an order that has nothing to do with time. A building stays where it is,
 * however often its neighbors are opened.
 */
export const inTown = <T extends { id: string }>(recent: T[]): T[] =>
  recent.slice(0, TOWN_SIZE).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** `busy` are the projects an agent is at. */
export const asBuilding = (p: RecentProject, busy: string[], now: Date): TownProject => ({
  id: p.id,
  name: p.name,
  files: p.fileCount,
  busy: busy.includes(p.id),
  today: daysBetween(new Date(p.lastOpenedAt), now) === 0,
  pinned: p.pinned,
  lot: p.exists ? undefined : 'moved',
});

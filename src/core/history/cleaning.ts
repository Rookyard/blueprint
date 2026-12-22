/** What may go when the timeline gets old or big. Everything not listed here stays. */
import type { Moment } from '../../shared';

const DAY = 86_400_000;
export interface KeepRules {
  keepDays: number;
  maxSizeMb: number;
}

/** Never cleaned up, whatever the settings say. */
export function isKept(moment: Moment, now: number): boolean {
  if (moment.kind === 'start' || moment.pinned || moment.open) return true;
  return moment.kind === 'safety' && now - Date.parse(moment.at) < 30 * DAY;
}

/** Moments past their days, oldest first. */
export function tooOld(moments: Moment[], rules: KeepRules, now: number): string[] {
  const limit = now - rules.keepDays * DAY;
  return moments.filter((m) => !isKept(m, now) && Date.parse(m.at) < limit).map((m) => m.id);
}

/** Moments that may go to make room, oldest first. The last day and the last 50 always stay. */
export function forRoom(moments: Moment[], now: number): string[] {
  return moments
    .slice(0, Math.max(0, moments.length - 50))
    .filter((m) => !isKept(m, now) && now - Date.parse(m.at) > DAY)
    .map((m) => m.id);
}

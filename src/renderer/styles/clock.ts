/** Which part of the day it is. Everything here reads the wall clock, the one the person sees. */
import { type Settings, SKY_THEME_IDS, type SkyThemeId } from '../../shared';

export type DayHours = Settings['appearance']['hours'];

export const DAY_MINUTES = 24 * 60;
/** `07:30` as minutes after midnight. */
export function toMinutes(clock: string): number {
  const [h = 0, m = 0] = clock.split(':').map(Number);
  return h * 60 + m;
}
export function toClock(minutes: number): string {
  const m = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** The four parts in the order they start. They can begin anywhere around the clock. */
export const partsOfDay = (hours: DayHours): Array<{ id: SkyThemeId; start: number }> =>
  SKY_THEME_IDS.map((id) => ({ id, start: toMinutes(hours[id]) })).sort((a, b) => a.start - b.start);

/** Before the first part of the day starts, last night's part is still going. */
export function skyFor(date: Date, hours: DayHours): SkyThemeId {
  const now = date.getHours() * 60 + date.getMinutes();
  const parts = partsOfDay(hours);
  return (parts.filter((p) => p.start <= now).at(-1) ?? parts.at(-1))?.id ?? 'day';
}

/**
 * How long to wait before looking at the clock again: until the next part starts, but never more
 * than a minute. Looking often is what makes sleep, time zones and daylight saving safe, because no
 * long timer is ever trusted to still be right.
 */
export function nextLook(date: Date, hours: DayHours): number {
  const intoMinute = date.getSeconds() * 1000 + date.getMilliseconds();
  const now = date.getHours() * 60 + date.getMinutes();
  const wait = Math.min(
    ...partsOfDay(hours).map(({ start }) => (start - now + DAY_MINUTES) % DAY_MINUTES || DAY_MINUTES),
  );
  return Math.max(50, Math.min(60_000, wait * 60_000 - intoMinute + 20));
}
/** Today at that time, for showing it the way the person's Windows writes times. */
export function toDate(clock: string): Date {
  const date = new Date();
  date.setHours(0, toMinutes(clock), 0, 0);
  return date;
}

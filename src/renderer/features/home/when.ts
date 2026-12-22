import type { IsoTime } from '../../../shared';

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayAndYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Days between two moments as people count them: yesterday evening is one, however few hours ago. */
export const daysBetween = (from: Date, to: Date): number =>
  Math.round(
    (Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
      Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) /
      86_400_000,
  );
/** The end of a sentence that starts with "Opened": "yesterday at 4:12 PM". */
export function openedWhen(at: IsoTime, now = new Date()): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return 'a while ago';
  const minutes = (now.getTime() - date.getTime()) / 60_000;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${Math.floor(minutes)} min ago`;
  const days = daysBetween(date, now);
  if (days === 0) return `today at ${clock.format(date)}`;
  if (days === 1) return `yesterday at ${clock.format(date)}`;
  if (days < 7) return `on ${weekday.format(date)}`;
  return `on ${(date.getFullYear() === now.getFullYear() ? day : dayAndYear).format(date)}`;
}
/** The same on its own, for a list where every line would start with "Opened". */
export function lastOpened(at: IsoTime, now = new Date()): string {
  const words = openedWhen(at, now).replace(/^on /, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

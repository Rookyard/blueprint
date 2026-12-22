/** Moments as rows down the page: days, stops, and what wires them together. No React here. */
import type { AgentSession, Moment } from '../../../shared';

export type StopKind = 'turn' | 'edit' | 'outside' | 'point' | 'safety' | 'back' | 'start';
export type Row =
  | { type: 'now'; key: 'now'; height: number }
  | { type: 'live'; key: string; height: number; session: AgentSession }
  | { type: 'day'; key: string; height: number; at: string; first: boolean }
  | { type: 'stop'; key: string; height: number; moment: Moment; kind: StopKind; above: Moment | null }
  | { type: 'more'; key: 'more'; height: number };

export const HEIGHTS: Record<StopKind, number> & { now: number; live: number; day: number; more: number } = {
  now: 34,
  live: 60,
  day: 38,
  turn: 78,
  edit: 54,
  outside: 54,
  point: 54,
  back: 54,
  safety: 30,
  start: 72,
  more: 40,
};

export function stopKind(moment: Moment): StopKind {
  const kinds: Record<Moment['kind'], StopKind> = {
    start: 'start',
    edit: 'edit',
    'agent-turn': 'turn',
    outside: 'outside',
    safety: 'safety',
    'went-back': 'back',
    checkpoint: 'point',
  };
  return kinds[moment.kind];
}

export function toRows(moments: Moment[], more: boolean, live: AgentSession[]): Row[] {
  const rows: Row[] = [{ type: 'now', key: 'now', height: HEIGHTS.now }];
  // An agent that hasn't changed anything yet has no moment, but it's still there.
  const open = new Set(moments.filter((m) => m.open).map((m) => m.sessionId));
  for (const session of live) {
    if (!open.has(session.id)) {
      rows.push({ type: 'live', key: `live:${session.id}`, height: HEIGHTS.live, session });
    }
  }
  let day = '';
  let above: Moment | null = null;
  for (const moment of moments) {
    const date = new Date(moment.at).toDateString();
    if (date !== day) {
      rows.push({ type: 'day', key: `day:${date}`, height: HEIGHTS.day, at: moment.at, first: day === '' });
      day = date;
    }
    const kind = stopKind(moment);
    rows.push({ type: 'stop', key: moment.id, height: HEIGHTS[kind], moment, kind, above });
    above = moment;
  }
  if (more) rows.push({ type: 'more', key: 'more', height: HEIGHTS.more });
  return rows;
}

/** Where every row starts, and the total at the end. */
export function offsets(rows: Row[]): number[] {
  const list = [0];
  for (const row of rows) list.push((list.at(-1) ?? 0) + row.height);
  return list;
}

/** The row under a height on the page. */
export function rowAt(tops: number[], y: number): number {
  let low = 0;
  let high = tops.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((tops[middle + 1] ?? Number.POSITIVE_INFINITY) <= y) low = middle + 1;
    else high = middle;
  }
  return Math.min(low, Math.max(0, tops.length - 2));
}
/** The closest row with a moment in it. */
export function nearestStop(rows: Row[], index: number): number | null {
  for (let d = 0; d < rows.length; d++) {
    if (rows[index + d]?.type === 'stop') return index + d;
    if (rows[index - d]?.type === 'stop') return index - d;
  }
  return null;
}
/** One step up or down to another stop. Copies made by the app are passed by. */
export function nextStop(rows: Row[], index: number, step: 1 | -1): number | null {
  for (let i = index + step; i >= 0 && i < rows.length; i += step) {
    const row = rows[i];
    if (row?.type === 'stop') return i;
  }
  return null;
}

export interface Arc {
  id: string;
  from: number;
  to: number;
  /** Several ways back next to each other don't overlap. */
  lane: number;
}
/** The wires that show where going back went. */
export function arcs(rows: Row[], lanes = 3): Arc[] {
  const at = new Map<string, number>();
  for (const [i, row] of rows.entries()) if (row.type === 'stop') at.set(row.moment.id, i);
  const list: Arc[] = [];
  const busy: number[] = [];
  for (const [i, row] of rows.entries()) {
    if (row.type !== 'stop' || row.kind !== 'back') continue;
    const to = at.get(row.moment.target ?? row.moment.undid ?? '');
    if (to === undefined || to <= i) continue;
    let lane = busy.findIndex((end) => end < i);
    if (lane === -1) lane = busy.length < lanes ? busy.length : 0;
    busy[lane] = Math.max(busy[lane] ?? 0, to);
    list.push({ id: row.moment.id, from: i, to, lane });
  }
  return list;
}

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'long', day: 'numeric' });
const older = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' });
/** "Today, 11:06 AM" */
export const sayMoment = (at: string) => `${sayDay(at)}, ${sayClock(at)}`;
export const sayClock = (at: string) => clock.format(new Date(at));
export const sayFull = (at: string) => full.format(new Date(at));
export function sayDay(at: string, now = new Date()): string {
  const day = new Date(at);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(day)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return weekday.format(day);
  return (day.getFullYear() === now.getFullYear() ? date : older).format(day);
}

export function totals(moment: Moment): { plus: number; minus: number } {
  let plus = 0;
  let minus = 0;
  for (const file of moment.files) {
    plus += file.plus;
    minus += file.minus;
  }
  return { plus, minus };
}

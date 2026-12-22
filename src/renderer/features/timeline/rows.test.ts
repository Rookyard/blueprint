import { describe, expect, test } from 'vitest';
import type { AgentSession, Moment } from '../../../shared';
import { arcs, HEIGHTS, nearestStop, nextStop, offsets, rowAt, sayDay, toRows } from './rows';

let seq = 0;
const moment = (kind: Moment['kind'], at: string, more: Partial<Moment> = {}): Moment => ({
  id: `m${++seq}`,
  seq,
  at: new Date(at).toISOString(),
  kind,
  actor: { kind: 'you' },
  title: kind,
  files: [],
  open: false,
  pinned: false,
  ...more,
});

describe('rows', () => {
  const start = moment('start', '2026-03-02T09:00');
  const edit = moment('edit', '2026-03-02T10:00');
  const turn = moment('agent-turn', '2026-03-03T10:00', { open: true, sessionId: 's1' });
  const safety = moment('safety', '2026-03-03T11:00');
  const back = moment('went-back', '2026-03-03T11:00', { target: edit.id });
  const list = [back, safety, turn, edit, start];
  const rows = toRows(list, false, []);

  test('are grouped by day, newest first', () => {
    expect(rows.map((r) => (r.type === 'stop' ? r.kind : r.type))).toEqual([
      'now',
      'day',
      'back',
      'safety',
      'turn',
      'day',
      'edit',
      'start',
    ]);
  });
  test('show an agent that has not changed anything yet, once', () => {
    const session = (id: string) => ({ id, status: 'working' }) as AgentSession;
    const live = toRows(list, true, [session('s1'), session('s2')]);
    expect(live.filter((r) => r.type === 'live').map((r) => r.key)).toEqual(['live:s2']);
    expect(live.at(-1)?.type).toBe('more');
  });
  test('are found again from a place on the page', () => {
    const tops = offsets(rows);
    expect(tops.at(-1)).toBe(rows.reduce((n, r) => n + r.height, 0));
    for (const [i, top] of tops.slice(0, -1).entries()) {
      expect(rowAt(tops, top)).toBe(i);
      expect(rowAt(tops, (tops[i + 1] ?? 0) - 1)).toBe(i);
    }
    expect(rowAt(tops, -50)).toBe(0);
    expect(rowAt(tops, 1e6)).toBe(rows.length - 1);
    expect(nearestStop(rows, 0)).toBe(2);
    expect(nearestStop(rows, 5)).toBe(6);
  });
  test('arrow keys go from stop to stop and end at the ends', () => {
    expect(nextStop(rows, -1, 1)).toBe(2);
    expect(nextStop(rows, 4, 1)).toBe(6);
    expect(nextStop(rows, 6, -1)).toBe(4);
    expect(nextStop(rows, 7, 1)).toBeNull();
  });
  test('going back is drawn as a wire to where it went', () => {
    expect(arcs(rows)).toEqual([{ id: back.id, from: 2, to: 6, lane: 0 }]);
    // Two that overlap don't share a lane.
    const again = moment('went-back', '2026-03-03T12:00', { target: start.id });
    expect(arcs(toRows([again, ...list], false, [])).map((a) => a.lane)).toEqual([0, 1]);
  });
  test('every kind of stop has a height', () => {
    expect(Object.values(HEIGHTS).every((h) => h >= 24)).toBe(true);
  });
});

test('days are said the way people say them', () => {
  const now = new Date('2026-03-04T08:00');
  const say = (at: string) => sayDay(new Date(at).toISOString(), now);
  expect(say('2026-03-04T00:01')).toBe('Today');
  expect(say('2026-03-03T23:59')).toBe('Yesterday');
  expect(say('2026-02-28T12:00')).toBe('Saturday');
  expect(say('2026-02-20T12:00')).toMatch(/February 20/);
  expect(say('2025-12-31T12:00')).toMatch(/2025/);
});

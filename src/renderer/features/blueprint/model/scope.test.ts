import { describe, expect, it } from 'vitest';
import type { Moment } from '../../../../shared';
import { atlasOf } from './atlas';
import { changedBoxes, pointsToCompare } from './changes';
import { crumbsOf, direction, doorway, outOf, scopeFor } from './scope';
import { makeGraph, OTHERS } from './testing';

const atlas = atlasOf(
  makeGraph({ 'src/lib/a.ts': 'one two', 'src/app/b.ts': 'main', ...OTHERS }, ['main>one']),
);

describe('places', () => {
  it('reads what other areas pass in', () => {
    expect(scopeFor(null, atlas)).toEqual({ at: 'project' });
    expect(scopeFor('area:src/lib', atlas)).toEqual({ at: 'area', area: 'area:src/lib' });
    expect(scopeFor('src/lib/a.ts', atlas)).toEqual({ at: 'file', path: 'src/lib/a.ts' });
    expect(scopeFor('src/lib/a.ts#one', atlas)).toEqual({ at: 'box', id: 'src/lib/a.ts#one' });
  });
  it('falls back to the nearest place that still exists', () => {
    expect(scopeFor('src/lib/a.ts#gone', atlas)).toEqual({ at: 'file', path: 'src/lib/a.ts' });
    expect(scopeFor('src/lib/gone.ts#gone', atlas)).toEqual({ at: 'project' });
    expect(scopeFor('area:gone', atlas)).toEqual({ at: 'project' });
  });
  it('has nothing between a small project and its files', () => {
    const small = atlasOf(makeGraph({ 'src/lib/a.ts': 'one two', 'src/app/b.ts': 'main' }, ['main>one']));
    const crumbs = crumbsOf({ at: 'box', id: 'src/lib/a.ts#one' }, small, 'Kettle');
    expect(crumbs.map((c) => c.label)).toEqual(['Kettle', 'a.ts', 'one']);
  });
  it('knows the way in and out', () => {
    const box = scopeFor('src/lib/a.ts#one', atlas);
    expect(crumbsOf(box, atlas, 'Kettle').map((c) => c.label)).toEqual(['Kettle', 'lib', 'a.ts', 'one']);
    const file = outOf(box, atlas);
    expect(file && direction(box, file)).toBe('out');
    const areas = new Set(['area:src/lib', 'area:src/app']);
    expect(doorway({ at: 'project' }, box, areas, atlas)).toBe('area:src/lib');
  });
});

describe('what changed', () => {
  const now = new Date('2026-12-22T15:00:00');
  const moment = (seq: number, at: string, symbol: string, extra: Partial<Moment> = {}): Moment => ({
    id: `m${seq}`,
    seq,
    at,
    open: false,
    kind: 'edit',
    actor: { kind: 'you' },
    title: '',
    pinned: false,
    files: [
      {
        path: 'src/lib/a.ts',
        change: 'changed',
        before: 'x',
        after: 'y',
        plus: 1,
        minus: 0,
        binary: false,
        symbols: [{ id: `src/lib/a.ts#${symbol}`, name: symbol, change: 'changed' }],
      },
    ],
    ...extra,
  });
  const agent = { kind: 'agent', agentId: 'a1', sessionId: 's', name: 'Codex' } as const;
  const moments = [
    moment(3, '2026-12-22T14:00:00', 'two', { actor: agent, kind: 'agent-turn' }),
    moment(2, '2026-12-21T14:00:00', 'one'),
    moment(1, '2026-12-20T14:00:00', 'two', { kind: 'start' }),
  ];
  const keys = (since: Parameters<typeof changedBoxes>[1]) => [
    ...changedBoxes(moments, since, atlas, now).keys(),
  ];
  it('follows the day, a moment, or one agent', () => {
    expect(keys({ kind: 'today' })).toEqual(['src/lib/a.ts#two']);
    expect(keys({ kind: 'you' })).toEqual(['src/lib/a.ts#one']);
    expect(keys({ kind: 'agent', agentId: 'a1', name: 'Codex' })).toEqual(['src/lib/a.ts#two']);
    expect(keys({ kind: 'moment', momentId: 'm1', at: '', title: '' })).toEqual([
      'src/lib/a.ts#two',
      'src/lib/a.ts#one',
    ]);
  });
  it('skips boxes that are gone', () => {
    const gone = [moment(4, '2026-12-22T14:30:00', 'deleted')];
    expect(changedBoxes(gone, { kind: 'today' }, atlas, now).size).toBe(0);
  });
  it('asks for the real difference once someone went back, and shows only that', () => {
    const since = { kind: 'today' } as const;
    expect(pointsToCompare(moments, since, now)).toBeNull();
    const back = moment(4, '2026-12-22T14:30:00', 'two', { kind: 'went-back' });
    expect(pointsToCompare([back, ...moments], since, now)).toEqual({ earlier: 'm2', later: 'm4' });
    expect(pointsToCompare([back, ...moments], { kind: 'you' }, now)).toBeNull();
    const point = { kind: 'moment', momentId: 'm3', at: '', title: '' } as const;
    expect(pointsToCompare([back, ...moments], point, now)).toEqual({ earlier: 'm3', later: 'm4' });
    // Everything is as it was this morning.
    expect(changedBoxes([back, ...moments], since, atlas, now).size).toBe(1);
    expect(changedBoxes([back, ...moments], since, atlas, now, []).size).toBe(0);
  });
});

import { expect, test } from 'vitest';
import type { GitCommit } from '../../../shared';
import { lanesOf, toLogRows } from './lanes';

const commit = (id: string, ...parents: string[]) => ({ id, parents });

test('a line without branches is one straight wire', () => {
  const [c, b, a] = lanesOf([commit('c', 'b'), commit('b', 'a'), commit('a')], 'c');
  expect(c).toEqual({ lane: 0, own: true, into: [], out: [{ lane: 0, own: true }], past: [] });
  expect(b?.into).toEqual([{ lane: 0, own: true }]);
  expect(a).toMatchObject({ lane: 0, out: [] });
});

test('the branch you are on keeps the first lane, also when another one is newer', () => {
  const drawn = lanesOf([commit('other', 'a'), commit('head', 'a'), commit('a')], 'head');
  expect(drawn.map((d) => d.lane)).toEqual([1, 0, 0]);
  // Nothing leads down to the newest commit of a branch.
  expect(drawn[1]?.into).toEqual([]);
  expect(drawn[1]?.past).toEqual([{ lane: 1, own: false }]);
  // Both end where they began.
  expect(drawn[2]?.into).toEqual([
    { lane: 0, own: true },
    { lane: 1, own: false },
  ]);
});

test('a merge goes to both sides, and only the first is the line you are on', () => {
  const drawn = lanesOf(
    [commit('merge', 'mine', 'theirs'), commit('theirs', 'a'), commit('mine', 'a'), commit('a')],
    'merge',
  );
  expect(drawn[0]?.out).toEqual([
    { lane: 0, own: true },
    { lane: 1, own: false },
  ]);
  expect(drawn.map((d) => d.own)).toEqual([true, false, true, true]);
});

test('a lane that ended is used again', () => {
  const drawn = lanesOf(
    [commit('m2', 'm1', 'y'), commit('y', 'm1'), commit('m1', 'a', 'x'), commit('x', 'a'), commit('a')],
    'm2',
  );
  expect(Math.max(...drawn.map((d) => d.lane))).toBe(1);
});

test('no head, no commits and commits whose parents are not here', () => {
  expect(lanesOf([], null)).toEqual([]);
  expect(lanesOf([commit('b', 'gone')], 'elsewhere')).toMatchObject([{ lane: 0, own: false }]);
});

test('days come between commits, and a filter draws no wires', () => {
  const at = (id: string, day: number, ...parents: string[]): GitCommit => ({
    id,
    parents,
    title: id,
    author: 'Sam',
    at: new Date(2026, 5, day, 12).toISOString(),
    branches: [],
    tags: [],
    shared: false,
  });
  const list = [at('c', 3, 'b'), at('b', 3, 'a'), at('a', 1)];
  expect(toLogRows(list, 'c', true, false).map((r) => r.type)).toEqual([
    'day',
    'commit',
    'commit',
    'day',
    'commit',
    'more',
  ]);
  const filtered = toLogRows(list, 'c', false, true);
  expect(filtered.every((r) => r.type !== 'commit' || r.drawn.out.length === 0)).toBe(true);
});

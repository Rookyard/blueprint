import { expect, it } from 'vitest';
import { alike, keep } from './keep';

it('takes over what stayed the same, in the new order, and nothing that changed or left', () => {
  const at = { x: 1, y: 2 };
  const before = [
    { id: 'a', at },
    { id: 'b', at },
    { id: 'gone', at },
  ];
  const now = keep(
    before,
    [
      { id: 'b', at },
      { id: 'a', at: { x: 9, y: 2 } },
      { id: 'new', at },
    ],
    (one) => one.id,
    alike,
  );
  expect(now.map((one) => one.id)).toEqual(['b', 'a', 'new']);
  expect(now[0]).toBe(before[1]);
  expect(now[1]).not.toBe(before[0]);
  expect(now[1]?.at.x).toBe(9);
});

it('notices a field that came or went', () => {
  expect(alike({ a: 1, b: undefined }, { a: 1 })).toBe(false);
  expect(alike({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(alike({ a: 1, b: undefined }, { a: 1, b: undefined })).toBe(true);
});

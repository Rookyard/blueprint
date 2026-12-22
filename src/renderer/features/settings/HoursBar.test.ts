import { expect, it } from 'vitest';
import { between } from './HoursBar';

const at = (h: number, m = 0) => h * 60 + m;
it('keeps a post between its neighbours', () => {
  expect(between(at(7), at(5), at(9))).toBe(at(7));
  expect(between(at(4), at(5), at(9))).toBe(at(5, 15));
  expect(between(at(12), at(5), at(9))).toBe(at(8, 45));
});
it('goes around midnight', () => {
  // Sunrise, between last night at 20:30 and the day at 9.
  expect(between(at(5) - 15, at(20, 30), at(9))).toBe(at(4, 45));
  expect(between(at(-1), at(20, 30), at(9))).toBe(at(23));
  expect(between(at(24, 15), at(17), at(5))).toBe(at(0, 15));
});

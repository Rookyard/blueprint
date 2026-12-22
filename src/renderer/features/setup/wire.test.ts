import { expect, it } from 'vitest';
import { hang, runPath, SPAN, wirePath } from './wire';

it('hangs level between two boxes', () => {
  const heights = hang();
  expect(heights).toHaveLength(SPAN);
  expect(heights[0]).toBe(heights.at(-1));
  expect(Math.max(...heights)).toBe(heights[SPAN / 2]);
});
it('has no holes, so it reads as one wire', () => {
  for (const heights of [hang(), hang(40, 14)]) {
    const { full } = wirePath(heights);
    const dots = new Set(
      [...full.matchAll(/M(\d+) (\d+)/g)].map((m) => `${Number(m[1]) / 3},${Number(m[2]) / 3}`),
    );
    for (const [x, y] of heights.slice(1).entries()) {
      const before = heights[x] ?? 0;
      const [low, high] = [Math.min(before, y), Math.max(before, y)];
      for (let step = low + 1; step < high; step++) expect(dots.has(`${x},${step + 1}`)).toBe(true);
    }
  }
});
it('keeps going past the last box', () => {
  expect(runPath(3).width).toBeGreaterThan(SPAN * 3 * 3);
});

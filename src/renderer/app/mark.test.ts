import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MARK, SMALL_MARK } from './mark';

describe('the mark', () => {
  it.each([MARK, SMALL_MARK])('fits its grid, in one piece, on whole units', ({ grid, cursor, lines }) => {
    const filled = new Set<string>();
    for (const [x, y, w, h] of [cursor, ...lines]) {
      for (const n of [x, y, w, h]) expect(Number.isInteger(n)).toBe(true);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(Math.max(x + w, y + h)).toBeLessThanOrEqual(grid);
      for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) filled.add(`${i},${j}`);
    }
    const reached = new Set([`${cursor[0]},${cursor[1]}`]);
    for (const at of reached) {
      const [x = 0, y = 0] = at.split(',').map(Number);
      for (const next of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`])
        if (filled.has(next)) reached.add(next);
    }
    expect(reached.size).toBe(filled.size);
  });
});

it('has an icon for every size Windows asks for', () => {
  const file = readFileSync('resources/icons/icon.ico');
  const sizes = Array.from({ length: file.readUInt16LE(4) }, (_, i) => file[6 + i * 16] || 256);
  expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256]);
});

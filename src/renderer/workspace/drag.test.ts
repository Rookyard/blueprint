import { expect, it } from 'vitest';
import { gapAt, type RowBox } from './drag';

const rows: RowBox[] = [
  { id: 'a', paneId: 'left', top: 0, bottom: 28 },
  { id: 'b', paneId: 'left', top: 29, bottom: 57 },
  // The second side starts under its small heading.
  { id: 'c', paneId: 'right', top: 80, bottom: 108 },
];
const at = (y: number) => {
  const gap = gapAt(rows, y);
  return gap && [gap.paneId, gap.index];
};

it('drops a tab into the nearest gap, on the side that gap belongs to', () => {
  expect(at(-20)).toEqual(['left', 0]);
  expect(at(10)).toEqual(['left', 0]);
  expect(at(20)).toEqual(['left', 1]);
  expect(at(60)).toEqual(['left', 2]);
  expect(at(75)).toEqual(['right', 0]);
  expect(at(400)).toEqual(['right', 1]);
  expect(gapAt([], 10)).toBeNull();
});

import { expect, test } from 'vitest';
import type { RecentProject } from '../../../shared';
import { topOf } from '../../field/town';
import { ACROSS, fitted } from './TinyHouse';
import { lastOpened } from './when';

const project = (id: string, fileCount: number, exists = true): RecentProject => ({
  id,
  name: id,
  root: `C:\\code\\${id}`,
  fileCount,
  exists,
  isSample: false,
  pinned: false,
  lastOpenedAt: '2026-12-22T09:00:00Z',
});

test('every project has a building that fits its line in the list', () => {
  const shapes = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const house = fitted(project(`p${i}`, i ** 3, i % 9 !== 0));
    if (!house) throw new Error(`Nothing for p${i}`);
    shapes.add(house.shape);
    expect(house.width).toBeLessThan(ACROSS);
    expect(topOf(house)).toBeLessThan(ACROSS);
  }
  expect(shapes.size).toBe(13);
});

test('the list says when, without starting every line with the same word', () => {
  const now = new Date(2026, 11, 22, 12, 0);
  const ago = (days: number, hour = 9) => new Date(2026, 11, 22 - days, hour, 5).toISOString();
  expect(lastOpened(ago(0), now)).toMatch(/^Today at /);
  expect(lastOpened(ago(1), now)).toMatch(/^Yesterday at /);
  expect(lastOpened(ago(2), now)).toBe('Sunday');
  expect(lastOpened(ago(12), now)).toBe('Dec 10');
});

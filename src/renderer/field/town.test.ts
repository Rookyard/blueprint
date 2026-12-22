// @vitest-environment happy-dom
import { beforeAll, expect, test } from 'vitest';
import { Dots } from './dots';
import { drawBuilding, planTown, shapeOf, TOWN_SIZE, type TownProject, topOf } from './town';

beforeAll(() => {
  // The test window has no canvas, and only the pixels matter here.
  globalThis.ImageData ??= class {
    data: Uint8ClampedArray;
    constructor(
      readonly width: number,
      readonly height: number,
    ) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  } as unknown as typeof ImageData;
});

const projects = (count: number, rest: Partial<TownProject> = {}): TownProject[] =>
  Array.from({ length: count }, (_, i) => ({ id: `project ${i}`, name: `p${i}`, files: 4 ** i, ...rest }));
/** Width in dots and scale, the way the sky asks for them. */
const windows: Array<[string, number, number]> = [
  ['860x560', 287, 0.81],
  ['1000x640', 334, 0.93],
  ['1440x900', 480, 1.3],
  ['2560x1440', 854, 1.6],
  ['3840x2160', 1280, 1.6],
];

test('the same project is the same building every day', () => {
  const [a, b] = [planTown(projects(5), 480, 1.3), planTown(projects(5), 480, 1.3)];
  expect(a).toEqual(b);
  const shapes = new Set(Array.from({ length: 400 }, (_, i) => shapeOf(`id ${i}`)));
  expect(shapes.size).toBe(12);
});

test('more files make a taller building of the same kind', () => {
  const height = (files: number) =>
    planTown([{ id: 'x', name: 'x', files }], 480, 1.3).find((b) => b.project)?.height ?? 0;
  expect(height(10)).toBeLessThan(height(300));
  expect(height(300)).toBeLessThan(height(9000));
  expect(height(9000)).toBeLessThanOrEqual(height(5_000_000));
});

test.each(windows)('at %s every building fits, in order, without touching', (_name, width, scale) => {
  for (const count of [1, 3, TOWN_SIZE, 30]) {
    const town = planTown(projects(count, { today: true, pinned: true }), width, scale);
    const mine = town.filter((b) => b.project);
    expect(mine.map((b) => b.project?.name)).toEqual(projects(Math.min(count, TOWN_SIZE)).map((p) => p.name));
    for (const [i, b] of mine.entries()) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      const next = mine[i + 1];
      if (next) expect(next.x - (b.x + b.width)).toBeGreaterThanOrEqual(2);
      // Sky for the words above it.
      expect(topOf(b)).toBeLessThan(72 * scale * Math.max(1, Math.min(1.5, width / 640)));
    }
    for (const [i, b] of town.entries()) expect(town[i + 1]?.x ?? width * 2).toBeGreaterThan(b.x);
  }
});

test('with no projects there is one free lot, and quiet neighbours', () => {
  const town = planTown([], 480, 1.3);
  expect(town.filter((b) => b.project).map((b) => b.project?.lot)).toEqual(['free']);
  expect(town.length).toBeGreaterThan(5);
});

test('the free lot shows the plan of a house, and the house itself under the pointer', () => {
  const dots = new Dots(480, 260);
  const inks = { town: 1, window: 2, ground: 3 };
  const free = planTown([], 480, 1.3).find((b) => b.project);
  if (!free) throw new Error('No lot');
  const draw = (hovered: boolean) => {
    dots.data.fill(0);
    drawBuilding(dots, free, 220, inks, 0, 1, hovered, 0.4);
    // Along the ground: two posts and the stakes, or a wall.
    return dots.data.slice(219 * 480, 220 * 480).filter((dot) => dot === inks.town).length;
  };
  expect(draw(true)).toBeGreaterThan(draw(false) + free.width / 4);
  expect(topOf(free)).toBeLessThan(72 * 1.3);
});

test('drawing stays above the ground and inside the picture, also while rising', () => {
  const dots = new Dots(300, 120);
  const town = planTown(projects(9, { today: true, pinned: true, busy: true }), 300, 0.9);
  const inks = { town: 1, window: 2, ground: 3 };
  for (const rise of [0, 0.02, 0.5, 1]) {
    dots.data.fill(0);
    for (const b of town) drawBuilding(dots, b, 100, inks, 12_345, rise, b === town[4], 0.4);
    expect(dots.data.slice(100 * 300).every((dot) => dot === 0)).toBe(true);
    const drawn = dots.data.filter((dot) => dot !== 0).length;
    if (rise === 0) expect(drawn).toBe(0);
    if (rise === 1) expect(drawn).toBeGreaterThan(1500);
  }
});

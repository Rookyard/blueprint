/** A project's own building, small enough for a line in a list. */
import { useMemo } from 'react';
import type { RecentProject } from '../../../shared';
import { Dots } from '../../field/dots';
import { type Building, drawBuilding, planTown, topOf } from '../../field/town';

/** Dots across and up, and CSS pixels for each. */
export const ACROSS = 18;
const DOT = 2;

/** The same shape and height as in town, as big as fits in the square. */
export function fitted({ id, name, fileCount: files, exists }: RecentProject): Building | undefined {
  const make = (scale: number) =>
    planTown([{ id, name, files, lot: exists ? undefined : 'moved' }], 640, scale).find((b) => b.project);
  for (let scale = 1; scale > 0.2; scale -= 0.05) {
    const house = make(scale);
    if (house && house.width <= ACROSS - 2 && topOf(house) <= ACROSS - 1) return house;
  }
  return undefined;
}

const WALL = 1;
const LIGHT = 2;
/** Where the walls and the lights are, as two paths. */
function outline(project: RecentProject): { walls: string; lights: string } {
  const image = { data: new Uint8ClampedArray(ACROSS * ACROSS * 4) } as unknown as ImageData;
  const dots = new Dots(ACROSS, ACROSS, image);
  const house = fitted(project);
  if (house) {
    const x = Math.round((ACROSS - house.width) / 2);
    const inks = { town: WALL, window: LIGHT, ground: LIGHT };
    drawBuilding(dots, { ...house, x, beside: [] }, ACROSS, inks, 0, 1, false, 1);
  }
  const all = (kind: number) =>
    Array.from(dots.data, (dot, i) =>
      dot === kind ? `M${i % ACROSS} ${Math.floor(i / ACROSS)}h1v1h-1z` : '',
    ).join('');
  return { walls: all(WALL), lights: all(LIGHT) };
}

/** Drawn as shapes and not as a picture, so its colors change with the theme by themselves. */
export function TinyHouse({ project }: { project: RecentProject }) {
  const { id, name, fileCount, exists } = project;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only what changes the building
  const { walls, lights } = useMemo(() => outline(project), [id, name, fileCount, exists]);
  return (
    <svg
      width={ACROSS * DOT}
      height={ACROSS * DOT}
      viewBox={`0 0 ${ACROSS} ${ACROSS}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <path d={walls} fill="var(--ink-2)" />
      {/* Not the color of the panel: a whole clock face would look like a hole. */}
      <path d={lights} fill="var(--line-2)" />
    </svg>
  );
}

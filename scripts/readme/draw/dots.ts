/** The app's dot pictures as lines: each run of dots in one ink is a stroke, so they stay sharp at any size. */

import { Dots, type Ink } from '../../../src/renderer/field/dots';
import { Field } from '../../../src/renderer/field/Field';
import type { SkyInks } from '../../../src/renderer/field/sky';
import {
  type Building,
  drawBuilding,
  planTown,
  type Shape,
  shapeOf,
  type TownProject,
  topOf,
} from '../../../src/renderer/field/town';
import type { Theme } from '../../../src/renderer/styles/themes';

export const hex = (color: Ink) =>
  `#${[color & 0xff, (color >>> 8) & 0xff, (color >>> 16) & 0xff].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** An empty picture. Dots nobody touched are see-through. */
export function blank(width: number, height: number): Dots {
  const image = { data: new Uint8ClampedArray(width * height * 4), width, height, colorSpace: 'srgb' };
  return new Dots(width, height, image as unknown as ImageData);
}

type Look = (x: number, y: number) => Ink;
/** One path for each ink, in dots. Put it in a group that scales. */
export function strokes(look: Look, width: number, height: number, skip?: Ink): string {
  const runs = new Map<Ink, string>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; ) {
      const color = look(x, y);
      let end = x + 1;
      while (end < width && look(end, y) === color) end++;
      if (color && color !== skip) runs.set(color, `${runs.get(color) ?? ''}M${x} ${y}.5h${end - x}`);
      x = end;
    }
  }
  return [...runs].map(([color, d]) => `<path stroke="${hex(color)}" d="${d}"/>`).join('');
}
export const drawn = (dots: Dots, skip?: Ink) =>
  strokes((x, y) => dots.data[y * dots.width + x] ?? 0, dots.width, dots.height, skip);

/** The app's own sky, without a window around it: the parts of the picture before they're put together. */
export function realSky(
  theme: Theme,
  width: number,
  height: number,
  horizon: number,
  projects: TownProject[] = [],
  /** Rows of field below the picture. The further away its end, the calmer it is under the words. */
  below = 0,
) {
  const far = (height * horizon) / (height + below);
  const open = fieldOf(theme, width, height + below, far, false);
  const full = fieldOf(theme, width, height + below, far, true, projects);
  const inks = full.inks;
  if (!inks) throw new Error('The sky has no inks.');
  const at = (picture: Uint32Array) => (x: number, y: number) => picture[y * width + x] ?? 0;
  const [sky, all] = [at(open.base), at(full.base)];
  const ground = Math.round(height * horizon);
  return {
    inks,
    ground,
    sun: full.sunSpot(),
    disc: full.disc,
    stars: full.stars,
    clouds: full.clouds,
    bands: bands(sky, width, ground + 1),
    /** Hills, with nothing where the sky is, and the field in front of them. */
    hills: strokes((x, y) => (y < ground && all(x, y) !== sky(x, y) ? all(x, y) : 0), width, ground),
    grass: strokes((x, y) => (y >= ground ? all(x, y) : 0), width, height),
    buildings: full.buildings,
    /** The wire through the town, on poles that stand between these houses. */
    wire: (houses: Building[] = full.buildings) => {
      const { dots } = full as unknown as { dots: Dots };
      dots.data.fill(0);
      full.buildings = houses;
      full.drawWires(inks, ground, 0, null);
      return drawn(dots);
    },
  };
}

/** Each ink holds for a while and hands over to the next in dots that repeat every eight. */
function bands(look: Look, width: number, height: number): string {
  let out = '';
  let under: Ink = 0;
  for (let y = 0; y < height; y++) {
    const eight = Array.from({ length: 8 }, (_, x) => look(x, y));
    const counts = new Map<Ink, number>();
    for (const color of eight) counts.set(color, (counts.get(color) ?? 0) + 1);
    const most = [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    // Each ink is laid under everything that follows, so no line shows where two meet.
    if (most !== under) {
      out += `<path stroke="${hex(most)}" stroke-width="${height - y}" d="M0 ${y + (height - y) / 2}h${width}"/>`;
      under = most;
    }
    const other = eight.find((color) => color !== most);
    if (other === undefined) continue;
    // Turned so it starts with a dot. Then it's dots, gap, dots, gap.
    const start = eight.findIndex((color, i) => color === other && eight[(i + 7) % 8] !== other);
    const lengths: number[] = [];
    let was: Ink | null = null;
    for (let i = 0; i < 8; i++) {
      const color = eight[(start + i) % 8] ?? 0;
      if (color === was) lengths.push((lengths.pop() ?? 0) + 1);
      else lengths.push(1);
      was = color;
    }
    out += `<path stroke="${hex(other)}" stroke-dasharray="${lengths.join(' ')}" d="M${start - 8} ${y}.5H${width}"/>`;
  }
  return out;
}

function fieldOf(
  theme: Theme,
  width: number,
  height: number,
  horizon: number,
  town: boolean,
  projects: TownProject[] = [],
): Field {
  let resize: ((entries: unknown[]) => void) | null = null;
  const world = globalThis as unknown as Record<string, unknown>;
  world.ResizeObserver = class {
    constructor(private seen: (entries: unknown[]) => void) {}
    observe() {
      resize = this.seen;
    }
    disconnect() {}
  };
  world.ImageData = class {
    data: Uint8ClampedArray;
    constructor(
      readonly width: number,
      readonly height: number,
    ) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  };
  world.document ??= { addEventListener() {}, removeEventListener() {} };
  world.window ??= { devicePixelRatio: 1 };
  const canvas = {
    style: {},
    getContext: () => ({ putImageData() {} }),
    getBoundingClientRect: () => ({ width, height }),
  };
  const field = new Field(canvas as unknown as HTMLCanvasElement, { dot: 1, horizon, town, calm: true });
  field.setSky(theme.sky);
  field.setProjects(projects);
  const size = [{ inlineSize: width, blockSize: height }];
  (resize as ((entries: unknown[]) => void) | null)?.([
    { contentBoxSize: size, devicePixelContentBoxSize: size },
  ]);
  return field;
}

/** A made-up project whose house has a certain shape. */
export function project(shape: Shape, files: number, more: Partial<TownProject> = {}): TownProject {
  for (let i = 0; ; i++) {
    const id = `${shape} ${i}`;
    if (shapeOf(id) === shape) return { id, name: id, files, ...more };
  }
}
/** One house on its own, with its middle at a place of our choice. */
export function houseAt(project: TownProject, middle: number, scale: number): Building {
  const b = planTown([project], 640, scale).find((one) => one.project);
  if (!b) throw new Error('No house came out of the plan.');
  b.x = Math.round(middle - b.width / 2);
  b.beside = [];
  return b;
}
/** One house as strokes, with the light on in a share of its windows. */
export function house(
  b: Building,
  width: number,
  ground: number,
  inks: SkyInks,
  lit: number,
  time = 0,
): string {
  const dots = blank(width, ground + 1);
  drawBuilding(dots, b, ground, inks, time, 1, false, lit);
  return drawn(dots);
}
export const reach = (b: Building) => topOf(b) + 16;

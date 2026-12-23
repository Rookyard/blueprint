/** The wire that writes the name: every dot of it, with the moments the pen gets there and is done there. */
import type { Field } from '../../../field';
import type { Dots, Ink } from '../../../field/dots';
import type { Point } from '../score';
import { type Stroke, TALL, type Written, walk, write } from './lettering';
import { placeName } from './score';

export interface Pole {
  x: number;
  y: number;
}
export interface Line {
  /** How long it is, in dots. */
  length: number;
  /** Where the pen is, a way along. */
  at: (along: number) => Point;
  dots: Int32Array;
  first: Float32Array;
  last: Float32Array;
  /** The squares on top of an i: middle, half a side, and when. */
  tittles: Array<Point & { half: number; along: number }>;
}

/** Up from one pole, through the whole word, and down to another. `unit` is dots for a step of the alphabet. */
export function layLine(
  word: string,
  place: { unit: number; x: number; y: number },
  poles: { up: Pole; down: Pole },
  screen: { width: number; height: number },
): Line {
  const { unit, x, y } = place;
  const written: Written = write(word, 0.5 / unit);
  const onScreen = ({ x: px, y: py }: Point): Point => ({ x: x + px * unit, y: y - py * unit });
  const strokes: Stroke[] = written.strokes.map((s) => ({ ...s, points: s.points.map(onScreen) }));
  const first = strokes[0]?.points[0] ?? { x, y };
  const last = strokes.at(-1)?.points.at(-1) ?? first;
  const { up, down } = poles;
  strokes.unshift({
    thick: false,
    points: walk([up, { x: up.x, y: first.y, round: true }, first], 0.5, unit * 1.6),
  });
  strokes.push({
    thick: false,
    points: walk([last, { x: down.x, y: last.y, round: true }, down], 0.5, unit * 1.6),
  });

  const bold = Math.max(1.4, unit * 0.4);
  const seen = new Map<number, [first: number, last: number]>();
  const track: Array<Point & { along: number }> = [];
  const ends: number[] = [];
  let along = 0;
  let before: Point | null = null;
  for (const { points, thick } of strokes) {
    const r = thick ? bold : unit > 7 ? 0.8 : 0.4;
    const reach = Math.ceil(r);
    for (const p of points) {
      if (before) along += Math.hypot(p.x - before.x, p.y - before.y);
      before = p;
      track.push({ ...p, along });
      const [cx, cy] = [Math.round(p.x), Math.round(p.y)];
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const [px, py] = [cx + dx, cy + dy];
          if (Math.hypot(px - p.x, py - p.y) > r + 0.2) continue;
          if (px < 0 || py < 0 || px >= screen.width || py >= screen.height) continue;
          const index = py * screen.width + px;
          const known = seen.get(index);
          if (known) known[1] = along;
          else seen.set(index, [along, along]);
        }
      }
    }
    ends.push(along);
  }
  const all = [...seen];
  return {
    length: along,
    at: (wanted) => {
      let low = 0;
      let high = track.length - 1;
      while (low < high) {
        const middle = (low + high) >> 1;
        if ((track[middle]?.along ?? 0) < wanted) low = middle + 1;
        else high = middle;
      }
      return track[low] ?? first;
    },
    dots: Int32Array.from(all, ([index]) => index),
    first: Float32Array.from(all, ([, [a]]) => a),
    last: Float32Array.from(all, ([, [, b]]) => b),
    tittles: written.tittles.map((t) => ({
      ...onScreen(t),
      half: bold,
      // One line was put in front of the word.
      along: ends[t.stroke + 1] ?? along,
    })),
  };
}

/** The line from one way along it to another. `inkAt` may differ from dot to dot. */
export function drawLine(dots: Dots, line: Line, tail: number, head: number, inkAt: (index: number) => Ink) {
  const { first, last } = line;
  for (let i = 0; i < line.dots.length; i++) {
    if ((first[i] ?? 0) > head || (last[i] ?? 0) < tail) continue;
    const index = line.dots[i] ?? 0;
    dots.data[index] = inkAt(index);
  }
  for (const { x, y, half, along } of line.tittles) {
    if (head < along || tail > along) continue;
    // It pops up behind the pen.
    const grown = Math.min(1, (head - along) / (half * 9));
    const r = Math.round(half * grown);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const index = (Math.round(y) + dy) * dots.width + Math.round(x) + dx;
        dots.data[index] = inkAt(index);
      }
    }
  }
}

/** The line for a name over the town a field shows, and room for it in the sky. Null while no pole stands. */
export function hangName(field: Field, name: string, sunHeight: number): Line | null {
  const { width, height, ground, size } = field.measure();
  const poles = field.poles();
  if (poles.length < 2) return null;
  const units = write(name, 0.5).width;
  // Only what's under the name has to stay clear of it.
  const under = field.houses().filter((house) => Math.abs((house.x + house.width / 2) / width - 0.5) < 0.31);
  const roofs = Math.max(...under.map((house) => house.height), 0);
  const place = placeName(units, TALL, { width, height, ground, roofs }, field.sunSpot(sunHeight));
  const right = place.x + units * place.unit;
  const room = place.unit * 1.4;
  const post = poles[0]?.y ?? ground;
  const up = poles.findLast((pole) => pole.x <= place.x - room) ?? { x: place.x - room, y: post };
  const down = poles.find((pole) => pole.x >= right + room) ?? { x: right + room, y: post };
  const tall = place.unit * TALL;
  field.keepClear([
    { x: place.x * size, y: (place.y - tall) * size, width: (right - place.x) * size, height: tall * size },
  ]);
  return layLine(name, place, { up, down }, { width, height });
}

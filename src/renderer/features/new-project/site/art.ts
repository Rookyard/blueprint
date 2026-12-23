/** Small drawings on the site, and what walls look like from near. */
import type { Dots, Ink } from '../../../field/dots';
import type { Building } from '../../../field/town';
import { doorOf, unitsOf } from '../../../field/town';
import type { Material } from './score';

export type Pose = 'stands' | 'up' | 'walks' | 'hits' | 'hit';
export interface PersonInks {
  clothes: Ink;
  helmet: Ink;
  skin: Ink;
  vest: Ink;
}
/** Someone who works here, `high` dots tall. They look to the left, or to the right. */
export function drawPerson(
  dots: Dots,
  pose: Pose,
  at: { x: number; ground: number; high: number; share: number; left: boolean; step: number },
  inks: PersonInks,
) {
  const n = at.high / 26;
  const face = at.left ? -1 : 1;
  /** From the middle of the body towards where they look, and up from the ground. */
  const part = (x: number, up: number, w: number, h: number, ink: Ink) => {
    const wide = Math.max(1, Math.round(w * n));
    const middle = at.x + (x + (w / 2) * 1) * n * face;
    const top = Math.round(at.ground - (up + h) * n);
    const end = Math.round(at.ground - up * n);
    dots.tone(Math.round(middle - wide / 2), top, wide, Math.max(1, end - top), ink, at.share);
  };
  const limb = (from: [number, number], to: [number, number], thick: number, ink: Ink) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * n));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      part(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, thick, thick, ink);
    }
  };
  const { clothes, helmet, skin, vest } = inks;
  const stride = pose === 'walks' ? Math.sin(at.step) * 3 : 0;
  // Legs, with shoes that point where they go.
  for (const [hip, way] of [
    [-3, -1],
    [0.4, 1],
  ] as const) {
    const foot = hip + (pose === 'walks' ? stride * way : way * 0.5);
    limb([hip, 7.4], [foot, 1], 2.6, clothes);
    part(foot, 0, 3.8, 1.6, clothes);
  }
  const lean = pose === 'hit' ? 0.8 : 0;
  part(-3.4 + lean, 8.6, 7, 8.4, vest);
  part(-3.4 + lean, 8.6, 7, 1.4, clothes);
  // Head and helmet, with the brim to the front.
  part(-2.2 + lean, 17, 4.8, 4.4, skin);
  part(-3 + lean, 20.6, 6.2, 2, helmet);
  part(-2.2 + lean, 22, 4.6, 1.8, helmet);
  part(-3 + lean, 20.6, 8, 1, helmet);
  const shoulder: [number, number] = [-1.2 + lean, 14.4];
  if (pose === 'up') {
    limb(shoulder, [4.2, 20], 2.2, clothes);
    part(4.4, 21, 2.2, 2.4, skin);
  } else if (pose === 'hits') {
    limb(shoulder, [4, 18.6], 2.2, clothes);
    part(4.4, 19, 1.4, 5, clothes);
    part(2.4, 23.4, 5.4, 2.6, clothes);
  } else if (pose === 'hit') {
    limb(shoulder, [5.4, 12.6], 2.2, clothes);
    part(6.6, 12.6, 4.6, 1.4, clothes);
    part(10.4, 10.8, 2.6, 5, clothes);
  } else {
    const swing = pose === 'walks' ? -stride * 0.8 : 0;
    limb(shoulder, [-1.4 + swing, 9.4], 2.2, clothes);
    part(-1.4 + swing, 8, 2, 2, skin);
  }
}

const LETTER = [
  '#############',
  '#w.........w#',
  '#.ww.....ww.#',
  '#...ww.ww...#',
  '#.....w.....#',
  '#...........#',
  '#...........#',
  '#############',
];

export function drawLetter(dots: Dots, x: number, y: number, line: Ink, paper: Ink) {
  for (const [row, marks] of LETTER.entries())
    for (const [col, mark] of [...marks].entries())
      dots.set(x + col - 6, y + row - 4, mark === '.' ? paper : line);
}

/** Is this dot a gap between two bricks, boards or stones? `x` from the left, `up` from the ground. */
export function isJoint(material: Material, x: number, up: number, unit: number): boolean {
  const of = (n: number) => Math.max(2, Math.round(n * unit));
  switch (material) {
    case 'bricks': {
      const [wide, high] = [of(2), of(0.95)];
      const row = Math.floor(up / high);
      return up % high === 0 || (x + (row % 2) * (wide >> 1)) % wide === 0;
    }
    case 'stones': {
      const high = of(1.6);
      const row = Math.floor(up / high);
      // Every row has stones of its own size.
      const wide = of(2 + ((row * 7) % 5) * 0.42);
      return up % high === 0 || (x + row * 5) % wide === 0;
    }
    case 'plates': {
      const [wide, high] = [of(3.4), of(2.7)];
      const [px, py] = [x % wide, up % high];
      // Big sheets with a rivet in every corner.
      const near = (n: number, size: number) => n === 2 || n === size - 2;
      return px === 0 || py === 0 || (near(px, wide) && near(py, high));
    }
    case 'shingles': {
      const [wide, high] = [of(1.5), of(1.15)];
      const row = Math.floor(up / high);
      const along = (x + (row % 2) * (wide >> 1)) % wide;
      const far = Math.abs(along - wide / 2) / (wide / 2);
      return up % high === Math.round(far * far * high * 0.45) || (along === 0 && up % high < high * 0.7);
    }
    default: {
      const [wide, high] = [of(5.4), of(1.05)];
      const row = Math.floor(up / high);
      return up % high === 0 || (x + ((row * 13) % 7) * of(0.8)) % wide === 0;
    }
  }
}
/** Is this dot part of the bare frame: posts, beams and a brace in every other field? */
export function isBeam(x: number, up: number, unit: number): boolean {
  const field = Math.max(5, Math.round(unit * 3.3));
  const thick = Math.max(1, Math.round(unit * 0.32));
  const [px, py] = [x % field, up % field];
  if (px < thick || py < thick) return true;
  const turned = (Math.floor(x / field) + Math.floor(up / field)) % 2 === 1;
  return turned && Math.abs(px - py) < thick * 0.75;
}

export interface Room {
  x: number;
  up: number;
  width: number;
  height: number;
}
/** The window where someone reads, which is bigger than the others from near, where people can see in. */
export function roomOf(b: Building, near = 0): Room {
  const room = smallRoom(b);
  const most = Math.min(1.3, Math.max(0, 5.2 * b.scale - room.width) / room.width);
  const more = room.width * most * near;
  const [x, up] = [Math.round(room.x - more / 2), Math.round(room.up - more / 2)];
  const [width, height] = [Math.round(room.width + more), Math.round(room.height + more)];
  return { x, up: Math.max(up, 1), width, height };
}
/** From the building's left side and up from the ground. */
function smallRoom(b: Building): Room {
  const { width: w, height: h } = b;
  const u = (n: number) => unitsOf(b, n);
  if (b.windows.length > 0) {
    // One in the middle of the wall, away from the door.
    const door = doorOf(b);
    const [cx, cy] = [w / 2, h * 0.42];
    const far = (win: { x: number; y: number }) => {
      const up = h - win.y - b.pane;
      const over = up < door.up + door.height && win.x + b.pane > door.x && win.x < door.x + door.width;
      return Math.hypot((win.x + b.pane / 2 - cx) * 0.7, up - cy) + (over ? w : 0);
    };
    const best = b.windows.reduce((a, z) => (far(z) < far(a) ? z : a));
    return { x: best.x, up: h - best.y - b.pane, width: b.pane, height: b.pane };
  }
  if (b.shape === 'barn') return { x: (w - u(3)) / 2, up: h + 1, width: u(3), height: u(3) };
  if (b.shape === 'greenhouse') return { x: w * 0.68, up: h * 0.2, width: u(3), height: u(3) };
  const { x, up, width, height } = doorOf(b);
  return { x, up, width, height };
}
/** Someone at a lit window with a letter. */
export function drawReader(
  dots: Dots,
  room: Room,
  at: { x: number; ground: number },
  time: number,
  inks: { light: Ink; person: Ink; paper: Ink },
) {
  const [w, h] = [Math.round(room.width), Math.round(room.height)];
  const left = Math.round(at.x + room.x);
  const top = Math.round(at.ground - room.up - h);
  dots.rect(left, top, w, h, inks.light);
  const n = Math.min(w, h) / 12;
  if (n < 0.6) return;
  // They look down at it, and now and then up again.
  const nods = Math.floor(time / 700) % 7 === 3 ? 0 : 1;
  const head = Math.max(1, Math.round(1.7 * n));
  const cx = left + Math.round(w * 0.36);
  const neck = top + Math.round(h * 0.52);
  const clip = (x: number, y: number, cw: number, ch: number, ink: Ink) => {
    const [x0, y0] = [Math.max(left, Math.round(x)), Math.max(top, Math.round(y))];
    const [x1, y1] = [Math.min(left + w, Math.round(x + cw)), Math.min(top + h, Math.round(y + ch))];
    if (x1 > x0 && y1 > y0) dots.rect(x0, y0, x1 - x0, y1 - y0, ink);
  };
  for (let dy = -head; dy <= head; dy++) {
    const half = Math.round(Math.sqrt((head + 0.35) ** 2 - dy * dy));
    clip(cx - half + nods, neck - head + dy + nods, half * 2 + 1, 1, inks.person);
  }
  clip(cx - 3 * n, neck + n, 6.4 * n, h, inks.person);
  clip(cx + 2 * n, neck + 2.4 * n, 3 * n, 1.4 * n, inks.person);
  clip(cx + 3.6 * n, neck - 0.4 * n, 3.4 * n, 4.4 * n, inks.paper);
  if (n > 0.9)
    for (let i = 0; i < 2; i++) clip(cx + 4.2 * n, neck + (0.6 + i * 1.5) * n, 2 * n, 1, inks.person);
}

/** Small drawings on the site, and what walls look like from near. */
import { type Dots, type Ink, threshold } from '../../../field/dots';
import type { Building } from '../../../field/town';
import { doorOf, unitsOf } from '../../../field/town';
import type { Material } from './score';

/** `#` clothes, `o` helmet, `s` skin, `v` vest, `t` tool, `w` paper. */
const BODY = {
  stands: [
    '....ooo...',
    '...ooooo..',
    '..ooooooo.',
    '....sss...',
    '....sss...',
    '...vvvvv..',
    '..#vvvvv#.',
    '..#vvvvv#.',
    '..#vvvvv#.',
    '..s#####s.',
    '....###...',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '..###.###.',
  ],
  up: [
    '.s..ooo...',
    '.#.ooooo..',
    '.#ooooooo.',
    '.#..sss...',
    '.##.sss...',
    '..#vvvvv..',
    '...vvvvv#.',
    '...vvvvv#.',
    '...vvvvv#.',
    '...#####s.',
    '....###...',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '..###.###.',
  ],
  walks: [
    '....ooo...',
    '...ooooo..',
    '..ooooooo.',
    '....sss...',
    '....sss...',
    '...vvvvv..',
    '...vvvv#..',
    '...vvvv##.',
    '..#vvvvvs.',
    '..s####...',
    '....###...',
    '....####..',
    '...##.##..',
    '..##...##.',
    '.##....##.',
    '.#.....###',
  ],
  hits: [
    '.ttt.ooo..',
    '.ttt.oooo.',
    '..t.oooooo',
    '..t..sss..',
    '..s..sss..',
    '..##vvvvv.',
    '...#vvvv#.',
    '....vvvv#.',
    '....vvvv#.',
    '....####s.',
    '....###...',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '..###.###.',
  ],
  hit: [
    '.....ooo..',
    '.....oooo.',
    '....oooooo',
    '.....sss..',
    '.....sss..',
    '....vvvvv.',
    '...#vvvv#.',
    '..##vvvv#.',
    'ttts.vvv#.',
    'ttt.####s.',
    '....###...',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '...##.##..',
    '..###.###.',
  ],
};
export type Pose = keyof typeof BODY;

const LETTER = ['#########', '#ww...ww#', '#..w.w..#', '#...w...#', '#.......#', '#########'];

export type Palette = Record<string, Ink>;
/** Draws one with its feet on a row. `size` 1 is dot for dot, less leaves some of them out. */
function stamp(
  dots: Dots,
  rows: string[],
  x: number,
  foot: number,
  inks: Palette,
  size: number,
  share: number,
  mirrored: boolean,
) {
  const wide = rows[0]?.length ?? 0;
  const [w, h] = [Math.round(wide * size), Math.round(rows.length * size)];
  const [left, top] = [Math.round(x - w / 2), Math.round(foot) - h];
  for (let row = 0; row < h; row++) {
    const line = rows[Math.min(rows.length - 1, Math.floor((row + 0.5) / size))] ?? '';
    for (let col = 0; col < w; col++) {
      const at = Math.min(wide - 1, Math.floor((col + 0.5) / size));
      const ink = inks[line[mirrored ? wide - 1 - at : at] ?? '.'];
      if (ink !== undefined && threshold(left + col, top + row) < share) dots.set(left + col, top + row, ink);
    }
  }
}
export const drawPerson = (
  dots: Dots,
  pose: Pose,
  at: { x: number; ground: number; size: number; share: number; left: boolean },
  inks: Palette,
) => stamp(dots, BODY[pose], at.x, at.ground, inks, at.size, at.share, !at.left);
export const drawLetter = (dots: Dots, x: number, y: number, line: Ink, paper: Ink) =>
  stamp(dots, LETTER, x, y + 3, { '#': line, w: line, '.': paper }, 1, 1, false);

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
/** The window where someone reads. From the building's left side and up from the ground. */
export function roomOf(b: Building): Room {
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

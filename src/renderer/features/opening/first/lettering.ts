/**
 * Letters made of one wire, for the name that's written across the sky. Our own alphabet: every letter
 * is one line that starts and ends on the ground line, so a whole word can be drawn without lifting the
 * pen. No drawing here, so it can be tested.
 *
 * A letter is a list of corners, `x y`, with the ground line at 0 and up as plus. Small letters are 4.5
 * high, tall ones 7. A `*` rounds the corner. A line may go back over itself.
 */
import { lerp, type Point } from '../score';

const LETTERS: Record<string, string> = {
  a: '3 0,3 4.5,0 4.5*,0 0*,3 0',
  b: '0 0,0 7,0 4.5,3 4.5*,3 0*,0 0,3 0',
  c: '3 0,0 0*,0 4.5*,3 4.5,0 4.5*,0 0*,3 0',
  d: '3 0,0 0*,0 4.5*,3 4.5,3 7,3 0',
  e: '3 0,0 0*,0 4.5*,3 4.5*,3 2.3,0 2.3,0 0*,3 0',
  f: '.8 0,.8 7*,2.4 7,.8 7*,.8 4.5,0 4.5,2.2 4.5,.8 4.5,.8 0',
  g: '3 0,0 0*,0 4.5*,3 4.5,3 -2.2*,0 -2.2,3 -2.2*,3 0',
  h: '0 0,0 7,0 4.5,3 4.5*,3 0',
  i: '0 0,0 4.5,0 0',
  j: '1 0,1 4.5,1 -2.2*,0 -2.2,1 -2.2*,1 0',
  k: '0 0,0 7,0 2.1,1.1 2.1,3 4.5,1.1 2.1,3 0',
  l: '0 0,0 7,0 0',
  m: '0 0,0 4.5,2.4 4.5*,2.4 0,2.4 4.5,4.8 4.5*,4.8 0',
  n: '0 0,0 4.5,3 4.5*,3 0',
  o: '1.5 0,0 0*,0 4.5*,3 4.5*,3 0*,1.5 0',
  p: '0 0,0 -2.2,0 4.5,3 4.5*,3 0*,0 0',
  q: '3 0,0 0*,0 4.5*,3 4.5,3 -2.2,3 0',
  r: '0 0,0 4.5,2.1 4.5*,2.1 3.5,2.1 4.5*,0 4.5,0 0',
  s: '0 0,2.8 0*,2.8 2.3*,0 2.3*,0 4.5*,2.8 4.5,0 4.5*,0 2.3*,2.8 2.3*,2.8 0*,1.4 0',
  t: '2.3 0,.8 0*,.8 6.3,.8 4.5,0 4.5,2.3 4.5,.8 4.5,.8 0*,2.3 0',
  u: '3 0,3 4.5,3 0,0 0*,0 4.5,0 0*,3 0',
  v: '1.5 0,0 4.5,1.5 0,3 4.5,1.5 0',
  w: '1.2 0,0 4.5,1.2 0,2.5 4,3.8 0,5 4.5,3.8 0',
  x: '0 0,3 4.5,1.5 2.25,0 4.5,3 0',
  y: '3 0,3 4.5,3 0,0 0*,0 4.5,0 0*,3 0,3 -2.2*,0 -2.2,3 -2.2*,3 0',
  z: '0 0,3 4.5,0 4.5,3 4.5,0 0,3 0',
  A: '0 0,0 7*,3.8 7*,3.8 3,0 3,3.8 3,3.8 0',
  B: '0 0,0 7,3.4 7*,3.4 3.8*,0 3.8,3.9 3.8*,3.9 0*,0 0',
  C: '3.8 0,0 0*,0 7*,3.8 7,0 7*,0 0*,3.8 0',
  D: '0 0,0 7,3.9 7*,3.9 0*,0 0',
  E: '3.4 0,0 0,0 3.6,2.9 3.6,0 3.6,0 7,3.4 7,0 7,0 0,3.4 0',
  F: '0 0,0 3.6,2.8 3.6,0 3.6,0 7,3.4 7,0 7,0 0',
  G: '3.8 0,0 0*,0 7*,3.8 7,0 7*,0 0*,3.8 0,3.8 3.2,2.1 3.2,3.8 3.2,3.8 0',
  H: '0 0,0 7,0 3.6,3.8 3.6,3.8 7,3.8 0',
  I: '0 0,0 7,0 0',
  J: '1.5 0,0 0*,0 1.6,0 0*,3.2 0*,3.2 7,3.2 0*,1.5 0',
  K: '0 0,0 7,0 3.2,1.3 3.2,3.8 7,1.3 3.2,3.8 0',
  L: '0 0,0 7,0 0,3.4 0',
  M: '0 0,0 7,2.4 3.2,4.8 7,4.8 0',
  N: '0 0,0 7,3.8 0,3.8 7,3.8 0',
  O: '1.9 0,0 0*,0 7*,3.8 7*,3.8 0*,1.9 0',
  P: '0 0,0 7,3.8 7*,3.8 3.1*,0 3.1,0 0',
  Q: '1.9 0,0 0*,0 7*,3.8 7*,3.8 0*,1.9 0,3.8 0,2.3 1.8,3.8 0',
  R: '0 0,0 7,3.8 7*,3.8 3.3*,0 3.3,2 3.3,3.8 0',
  S: '0 0,3.7 0*,3.7 3.6*,0 3.6*,0 7*,3.7 7,0 7*,0 3.6*,3.7 3.6*,3.7 0*,1.8 0',
  T: '2 0,2 7,0 7,4 7,2 7,2 0',
  U: '1.9 0,0 0*,0 7,0 0*,3.8 0*,3.8 7,3.8 0*,1.9 0',
  V: '1.9 0,0 7,1.9 0,3.8 7,1.9 0',
  W: '1.4 0,0 7,1.4 0,2.9 5.4,4.4 0,5.8 7,4.4 0',
  X: '0 0,3.8 7,1.9 3.5,0 7,3.8 0',
  Y: '1.9 0,1.9 3.2,0 7,1.9 3.2,3.8 7,1.9 3.2,1.9 0',
  Z: '0 0,3.8 7,0 7,3.8 7,0 0,3.8 0',
};
/** The square on top of these. */
const TITTLES: Record<string, Point> = { i: { x: 0, y: 6.4 }, j: { x: 1, y: 6.4 } };
/** A letter that isn't in the alphabet is a box. */
const UNKNOWN = '0 0,0 4.5,3 4.5,3 0,0 0,3 0';

export const TALL = 7;
const GAP = 1.75;
const SPACE = 2.2;
/** How round a corner is, at most. */
const ROUND = 1.55;

interface Corner extends Point {
  round: boolean;
}
export const cornersOf = (letter: string): Corner[] =>
  (LETTERS[letter] ?? UNKNOWN).split(',').map((part) => {
    const round = part.endsWith('*');
    const [x = 0, y = 0] = part.replace('*', '').split(' ').map(Number);
    return { x, y, round };
  });

export interface Stroke {
  /** Close together, from the start of the line to its end. */
  points: Point[];
  /** Letters are thick. What ties them together is a thin wire. */
  thick: boolean;
}

/** A line through corners as points at most `step` apart, with the round corners cut. */
export function walk(corners: Array<Point & { round?: boolean }>, step: number, round = ROUND): Point[] {
  const points: Point[] = [];
  const go = (to: Point) => {
    const from = points.at(-1);
    if (!from) return void points.push(to);
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / step);
    for (let i = 1; i <= steps; i++)
      points.push({ x: lerp(from.x, to.x, i / steps), y: lerp(from.y, to.y, i / steps) });
  };
  for (const [i, corner] of corners.entries()) {
    const before = corners[i - 1];
    const after = corners[i + 1];
    if (!corner.round || !before || !after) {
      go(corner);
      continue;
    }
    const toward = (other: Point) => {
      const far = Math.hypot(other.x - corner.x, other.y - corner.y) || 1;
      const share = Math.min(round, far / 2) / far;
      return { x: lerp(corner.x, other.x, share), y: lerp(corner.y, other.y, share) };
    };
    const [a, b] = [toward(before), toward(after)];
    go(a);
    // Rounder than a plain curve through the corner, like a bent wire.
    const pull = 0.56;
    const c1 = { x: lerp(a.x, corner.x, pull), y: lerp(a.y, corner.y, pull) };
    const c2 = { x: lerp(b.x, corner.x, pull), y: lerp(b.y, corner.y, pull) };
    const steps = Math.max(2, Math.ceil((round * 1.6) / step));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      const mix = (p: 'x' | 'y') =>
        u ** 3 * a[p] + 3 * u * u * t * c1[p] + 3 * u * t * t * c2[p] + t ** 3 * b[p];
      points.push({ x: mix('x'), y: mix('y') });
    }
  }
  return points;
}

export interface Written {
  strokes: Stroke[];
  /** Squares that pop up when the pen has passed them: middles, and which stroke they belong to. */
  tittles: Array<Point & { stroke: number }>;
  width: number;
}
/** A word as one line, in units of the alphabet, from its first corner to its last. */
export function write(word: string, step: number): Written {
  const strokes: Stroke[] = [];
  const tittles: Written['tittles'] = [];
  let left = 0;
  let pen: Point | null = null;
  let width = 0;
  for (const letter of word) {
    if (letter === ' ') {
      left += SPACE;
      continue;
    }
    const corners = cornersOf(letter).map((corner) => ({ ...corner, x: corner.x + left }));
    const start = corners[0];
    if (!start) continue;
    if (pen && (pen.x !== start.x || pen.y !== start.y))
      strokes.push({ points: walk([pen, start], step), thick: false });
    strokes.push({ points: walk(corners, step), thick: true });
    const tittle = TITTLES[letter];
    if (tittle) tittles.push({ x: tittle.x + left, y: tittle.y, stroke: strokes.length - 1 });
    pen = corners.at(-1) ?? pen;
    width = Math.max(...corners.map((corner) => corner.x));
    left = width + GAP;
  }
  return { strokes, tittles, width };
}
export const knows = (letter: string) => letter === ' ' || Object.hasOwn(LETTERS, letter);

/** Where the note goes and how the wire runs to what it's about. Plain numbers in, plain numbers out. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

/** Room for a wire you can see between the note and the thing. */
const AWAY = 64;
/** Nearer than this and the note seems to lie on it. */
const LEAST_AWAY = 26;
const STEP = 16;
const EDGE = 8;

export const right = (box: Box) => box.left + box.width;
export const bottom = (box: Box) => box.top + box.height;
export const grown = (box: Box, by: number): Box => ({
  left: box.left - by,
  top: box.top - by,
  width: box.width + 2 * by,
  height: box.height + 2 * by,
});
export function overlap(a: Box, b: Box): number {
  const wide = Math.min(right(a), right(b)) - Math.max(a.left, b.left);
  const tall = Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top);
  return wide > 0 && tall > 0 ? wide * tall : 0;
}
/** The part of a box that's inside another one. Null when nothing of it is. */
export function clipped(box: Box, by: Box): Box | null {
  const left = Math.max(box.left, by.left);
  const top = Math.max(box.top, by.top);
  const width = Math.min(right(box), right(by)) - left;
  const height = Math.min(bottom(box), bottom(by)) - top;
  return width > 2 && height > 2 ? { left, top, width, height } : null;
}
function apart(a: Box, b: Box): number {
  const x = Math.max(0, b.left - right(a), a.left - right(b));
  const y = Math.max(0, b.top - bottom(a), a.top - bottom(b));
  return Math.hypot(x, y);
}

export interface Wanted {
  /** What the note is about. Without it, the note sits low in the middle of `home`. */
  target: Box | null;
  size: Size;
  /** Where notes may be. */
  room: Box;
  /** Things people are looking at or need to press. The note covers as little of them as it can. */
  busy: Box[];
  /** Where the work is. */
  home: Box;
}
/** What's wrong with a place: roughly the pixels it covers, and how far the eye has to go. */
export function costOf(at: Point, wanted: Wanted, enough = Number.POSITIVE_INFINITY): number {
  const { target, size, room, busy, home } = wanted;
  const here: Box = { left: at.x, top: at.y, ...size };
  let cost = 0;
  if (target) {
    // Covering the thing itself is the one real mistake. In a tiny window it covers the least of it.
    cost += overlap(here, target) * 4 + overlap(here, grown(target, LEAST_AWAY)) * 0.6;
    const away = apart(here, target);
    cost += Math.abs(away - AWAY) * (away > AWAY ? 34 : 60);
    // Wires go sideways here, as in the blueprint.
    if (at.x < right(target) && right(here) > target.left) cost += 2400;
  } else {
    // Low in the middle of the work.
    const rest = { x: home.left + (home.width - size.width) / 2, y: bottom(home) - size.height - 72 };
    cost += Math.hypot(at.x - rest.x, at.y - rest.y) * 34;
  }
  for (const box of busy) {
    if (cost >= enough) break;
    if (overlap(box, room) > 0) cost += overlap(here, box);
  }
  return cost;
}
/**
 * Tries every place on a coarse grid and takes the best: never on the target, as little as possible on
 * anything else, and near enough that the eye finds the way.
 */
export function placeNote(wanted: Wanted): Point {
  const { size, room } = wanted;
  const near = { ...wanted, busy: wanted.busy.filter((b) => overlap(b, room) > 0) };
  const last = {
    x: Math.max(room.left, right(room) - size.width),
    y: Math.max(room.top, bottom(room) - size.height),
  };
  let best: Point = { x: room.left, y: room.top };
  let least = Number.POSITIVE_INFINITY;
  for (let y = room.top; ; y = Math.min(y + STEP, last.y)) {
    for (let x = room.left; ; x = Math.min(x + STEP, last.x)) {
      const cost = costOf({ x, y }, near, least);
      if (cost < least) {
        least = cost;
        best = { x, y };
      }
      if (x >= last.x) break;
    }
    if (y >= last.y) break;
  }
  return { x: Math.round(best.x), y: Math.round(best.y) };
}

export interface WireRun {
  /** Where it leaves the note. */
  from: Point;
  /** Where it plugs in, and which way it's going there. */
  to: Point;
  side: 'left' | 'right' | 'top' | 'bottom';
  path: string;
}
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), n));

/** From the edge of the note to the nearest edge of the thing, like the wires between boxes. */
export function wireTo(note: Box, target: Box): WireRun {
  const gaps = {
    left: note.left - right(target),
    right: target.left - right(note),
    top: note.top - bottom(target),
    bottom: target.top - bottom(note),
  };
  // Sideways whenever there's room for a curve.
  const flat = Math.max(gaps.left, gaps.right);
  if (flat >= 14 || flat >= Math.max(gaps.top, gaps.bottom)) {
    const goesRight = gaps.right >= gaps.left;
    const from = { x: goesRight ? right(note) : note.left, y: note.top + Math.min(18, note.height / 2) };
    const to = {
      x: goesRight ? target.left : right(target),
      // Long things are met near the note, short ones in the middle.
      y:
        target.height > 80
          ? clamp(from.y, target.top + 14, bottom(target) - 14)
          : target.top + target.height / 2,
    };
    const bend = Math.max(18, Math.abs(to.x - from.x) * 0.5) * (goesRight ? 1 : -1);
    return {
      from,
      to,
      side: goesRight ? 'left' : 'right',
      path: `M${from.x} ${from.y}C${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`,
    };
  }
  const goesDown = gaps.bottom >= gaps.top;
  const to = {
    x:
      target.width > 120
        ? clamp(note.left + 24, target.left + 14, right(target) - 14)
        : target.left + target.width / 2,
    y: goesDown ? target.top : bottom(target),
  };
  const from = { x: clamp(to.x, note.left + 16, right(note) - 16), y: goesDown ? bottom(note) : note.top };
  const bend = Math.max(18, Math.abs(to.y - from.y) * 0.5) * (goesDown ? 1 : -1);
  return {
    from,
    to,
    side: goesDown ? 'top' : 'bottom',
    path: `M${from.x} ${from.y}C${from.x} ${from.y + bend} ${to.x} ${to.y - bend} ${to.x} ${to.y}`,
  };
}

/** From where the last wire ended to the new note: the wire comes along from stop to stop. */
export function wireOn(from: Point, note: Box): string {
  const goesRight = from.x <= note.left + note.width / 2;
  const to = { x: goesRight ? note.left : right(note), y: note.top + Math.min(18, note.height / 2) };
  const bend = Math.max(40, Math.abs(to.x - from.x) * 0.5) * (goesRight ? 1 : -1);
  return `M${from.x} ${from.y}C${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`;
}

/** Everything inside the window's edges and under its title bar. */
export const roomIn = (width: number, height: number, titleBar: number): Box => ({
  left: EDGE,
  top: titleBar + EDGE,
  width: Math.max(0, width - 2 * EDGE),
  height: Math.max(0, height - titleBar - 2 * EDGE),
});

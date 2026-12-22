/** The parts of the opening that are drawn on the dot grid: wire, boxes and cursor. */

import type { LayerFrame } from '../../field';
import type { Dots, Ink, Shape } from '../../field/dots';
import {
  BEATS,
  BOX_OPENS,
  between,
  easeBoth,
  easeIn,
  easeOut,
  FALL,
  lerp,
  type Plan,
  penEase,
  pointAt,
  type Slot,
} from './score';

export interface Inks {
  /** The flat ink everything starts on. */
  paper: Ink;
  /** Wire and boxes, before the sky is there. */
  line: Ink;
  cursor: Ink;
}

/** The wire from its start up to a point along it. */
export function drawWire(dots: Dots, plan: Plan, along: number, color: Ink) {
  let left = along;
  for (const [i, b] of plan.path.entries()) {
    const a = plan.path[i - 1];
    if (!a || left <= 0) continue;
    const span = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    const go = Math.min(span, left);
    if (a.y === b.y) dots.rect(a.x, a.y, go + 1, 1, color);
    else dots.rect(a.x, b.y > a.y ? a.y : a.y - go, 1, go + 1, color);
    left -= span;
  }
}

/** A box unfolds sideways, then up and down. It folds back into the wire the other way round. */
export function drawBox(dots: Dots, slot: Slot, side: number, time: number, foldAt: number, inks: Inks) {
  const since = time - slot.opens;
  if (since <= 0) return;
  const fold = easeIn(between(time, foldAt, foldAt + 130));
  const w = Math.round(lerp(1, side, easeOut(since / 110)));
  const h = Math.round(lerp(1, side, easeOut((since - 60) / (BOX_OPENS - 60))) * (1 - fold));
  if (h < 3) {
    if (fold === 0) dots.rect(slot.x - (w >> 1), slot.y, w, 1, inks.line);
    return;
  }
  const x = slot.x - (w >> 1);
  const y = slot.y - (h >> 1);
  dots.rect(x, y, w, h, inks.line);
  const head = h > side * 0.6 ? headOf(side) : 1;
  dots.rect(x + 1, y + head, w - 2, Math.max(0, h - head - 1), inks.paper);
}
/** The solid strip along the top of a box. */
export const headOf = (side: number) => Math.max(2, Math.round(side * 0.17));

/**
 * The wire lets go in the middle first, loses its corners on the way down and lands on the ground.
 * Where it lies on the ground and the sky is printed, the town has already picked it up.
 */
export function drawFalling(
  frame: LayerFrame,
  plan: Plan,
  wire: { stiff: Float32Array; slack: Float32Array },
  time: number,
  line: Ink,
) {
  const { dots, ground, inks, printed } = frame;
  const { width } = dots;
  const from = plan.path[0]?.x ?? 0;
  const to = plan.path.at(-1)?.x ?? width;
  // The ends run on to the edges of the window, where the next town is.
  const reach = easeOut(between(time, BEATS.gather, BEATS.gather + 190));
  const x0 = Math.floor(lerp(from, 0, reach));
  const x1 = Math.ceil(lerp(to, width - 1, reach));
  const loose = easeBoth(between(time, BEATS.gather, BEATS.gather + 260));
  let was = -1;
  for (let x = x0; x <= x1; x++) {
    const far = Math.abs(x / width - 0.5) * 2;
    const start = BEATS.gather + far ** 1.7 * 360;
    const t = between(time, start, start + FALL);
    // Falls faster and faster, then lies down softly, so there's no kink where it touches.
    const fall = t * t * (2.2 - 1.2 * t);
    const hang = lerp(wire.stiff[x] ?? 0, wire.slack[x] ?? 0, loose);
    const y = Math.round(lerp(hang, ground - 1, fall));
    if (was < 0) was = y;
    const top = Math.min(y, y > was ? was + 1 : y);
    const tall = Math.max(1, Math.abs(y - was));
    for (let row = top; row < top + tall; row++) {
      const town = printed(x, row);
      if (!town) dots.set(x, row, line);
      else if (fall < 1) dots.set(x, row, inks.town);
    }
    was = y;
  }
}

export interface CursorStops {
  /** Where it ends up behind the word, in dots. */
  word: Shape;
  sun: { x: number; y: number; r: number };
}
/** One actor, four jobs: a terminal cursor, a pen, the end of the word, and then the sun. */
export function cursorAt(time: number, plan: Plan, stops: CursorStops, height: number): Shape {
  const small = { w: Math.max(1, Math.round(plan.box * 0.13)), h: Math.max(3, Math.round(plan.box * 0.27)) };
  const { word, sun } = stops;
  if (time < BEATS.gather) {
    const tip = pointAt(plan.path, penEase(between(time, BEATS.draw, BEATS.drawn)) * plan.length);
    return { ...tip, ...small, round: 0 };
  }
  if (time < BEATS.jump) {
    const start = plan.path.at(-1) ?? word;
    const t = easeBoth(between(time, BEATS.gather + 30, BEATS.crouch));
    // It gets down before it jumps.
    const crouch = easeOut(between(time, BEATS.crouch, BEATS.jump));
    const h = lerp(small.h, word.h, t) * (1 - crouch * 0.24);
    return {
      x: lerp(start.x, word.x, t),
      y: lerp(start.y, word.y, t) + word.h * crouch * 0.24,
      w: lerp(small.w, word.w, t) * (1 + crouch * 0.2),
      h,
      round: 0,
    };
  }
  const t = between(time, BEATS.jump, BEATS.sun);
  const across = easeBoth(t);
  // A high sun is thrown up and slows down as it arrives. A low one goes up first and then sets.
  const low = sun.y > word.y;
  const y = low
    ? lerp(word.y, sun.y, t ** 1.7) - Math.sin(Math.PI * t ** 0.8) * height * 0.2
    : lerp(word.y, sun.y, easeOut(t));
  // On its way down it swings out around the end of the word instead of falling through it.
  const swing = low ? Math.sin(Math.PI * t) * sun.r * 2.3 : 0;
  const grow = easeOut(t * 1.15);
  const stretch = Math.sin(Math.PI * Math.min(1, t * 1.5)) * 0.16;
  return {
    x: lerp(word.x, sun.x, across) + swing,
    y,
    w: lerp(word.w, sun.r, grow) * (1 - stretch),
    h: lerp(word.h * 0.76, sun.r, grow) * (1 + stretch),
    round: easeOut(between(t, 0.05, 0.62)),
  };
}

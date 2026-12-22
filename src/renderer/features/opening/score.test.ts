import { describe, expect, it } from 'vitest';
import { cursorAt } from './paint';
import {
  BEATS,
  BOX_OPENS,
  columns,
  type Plan,
  penEase,
  placeWord,
  planWire,
  pointAt,
  SHUFFLE_EVERY,
  shuffled,
} from './score';

const windows = [
  [287, 187],
  [334, 214],
  [480, 300],
  [854, 480],
  [960, 540],
  [1147, 480],
] as const;
const everyPlan = (check: (plan: Plan, width: number, height: number, letters: number) => void) => {
  for (const [width, height] of windows)
    for (let letters = 4; letters <= 14; letters++)
      check(planWire(letters, width, height), width, height, letters);
};

describe('the wire and its boxes', () => {
  it('fits every name from 4 to 14 letters in every window, without boxes touching', () => {
    everyPlan((plan, width, height, letters) => {
      const half = (plan.box - 1) / 2;
      expect(plan.slots).toHaveLength(letters);
      expect(plan.box).toBeGreaterThanOrEqual(9);
      for (const [i, slot] of plan.slots.entries()) {
        expect(slot.x - half).toBeGreaterThan(0);
        expect(slot.x + half).toBeLessThan(width);
        expect(slot.y - half).toBeGreaterThan(height * 0.1);
        expect(slot.y + half).toBeLessThan(height * 0.8);
        const next = plan.slots[i + 1];
        if (next) expect(next.x - slot.x).toBeGreaterThan(plan.box + 2);
      }
    });
  });
  it('is one wire of straight pieces that only goes to the right and passes every box', () => {
    everyPlan((plan) => {
      for (const [i, point] of plan.path.entries()) {
        const before = plan.path[i - 1];
        if (!before) continue;
        expect(before.x === point.x || before.y === point.y).toBe(true);
        expect(point.x).toBeGreaterThanOrEqual(before.x);
      }
      for (const slot of plan.slots) {
        const on = pointAt(plan.path, slot.along);
        expect([Math.round(on.x), Math.round(on.y)]).toEqual([slot.x, slot.y]);
      }
    });
  });
  it('opens boxes in order as the pen arrives, and every letter is readable before they let go', () => {
    everyPlan((plan) => {
      let last: number = BEATS.draw;
      for (const [i, slot] of plan.slots.entries()) {
        expect(slot.opens).toBeGreaterThanOrEqual(last);
        expect(slot.opens + BOX_OPENS).toBeLessThan(BEATS.gather);
        last = slot.opens;
        const most = BEATS.gather - 200 - slot.opens;
        expect(shuffled('Q', i, BEATS.gather - 80 - slot.opens - 110, most)).toBe('Q');
      }
    });
  });
  it('gives the falling wire a height in every column', () => {
    everyPlan((plan, width, height) => {
      const { stiff, slack } = columns(plan.path, width);
      for (const line of [stiff, slack]) {
        expect(line).toHaveLength(width);
        expect(Math.min(...line)).toBeGreaterThan(0);
        expect(Math.max(...line)).toBeLessThan(height * 0.8);
      }
      for (const slot of plan.slots) expect(stiff[slot.x]).toBe(slot.y);
    });
  });
});

describe('the timing', () => {
  it('hands over after about 3.5 seconds, with the story in order', () => {
    const { blinkOff, blinkOn, draw, drawn, gather, sky, jump, sun, leave } = BEATS;
    const order = [blinkOff, blinkOn, draw, drawn, gather, sky, jump, sun, leave];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(leave).toBeGreaterThanOrEqual(3200);
    expect(leave).toBeLessThanOrEqual(3800);
    expect(BEATS.town + BEATS.townGrows).toBeLessThan(leave);
  });
  it('moves the pen forward only', () => {
    let last = -1;
    for (let t = 0; t <= 1; t += 0.01) {
      expect(penEase(t)).toBeGreaterThan(last);
      last = penEase(t);
    }
    expect(penEase(1)).toBe(1);
  });
  it('shows nothing, then a few characters, then the letter for good', () => {
    expect(shuffled('B', 0, -1)).toBe('');
    expect(shuffled('B', 0, 0)).not.toBe('B');
    for (let since = SHUFFLE_EVERY * 8; since < 4000; since += 50) expect(shuffled('B', 0, since)).toBe('B');
  });
});

describe('the big word', () => {
  it('stays inside the window, under a high sun and above the ground', () => {
    for (const [width, height] of [
      [860, 560],
      [1000, 640],
      [1440, 900],
      [2560, 1080],
      [3840, 2160],
    ] as const) {
      for (const ems of [2.2, 5, 8.4]) {
        for (const high of [0.14, 0.2, 0.6, 0.66, 0.72]) {
          const r = Math.min(width, height) * 0.085;
          const ground = height * 0.86;
          const sun = { y: ground - r * 0.2 - high * (ground - r * 1.6), r };
          const word = placeWord(ems, width, height, sun);
          expect(word.size * ems).toBeLessThan(width * 0.7);
          expect(word.size).toBeGreaterThan(height * 0.075);
          expect(word.y + word.size * 0.6).toBeLessThan(ground);
          if (sun.y < height / 2) expect(word.y - word.size * 0.42).toBeGreaterThanOrEqual(sun.y + r - 0.01);
        }
      }
    }
  });
});

describe('the cursor that becomes the sun', () => {
  // A window of 1280x800, in dots, with the sun of an evening: near the ground, under the word.
  const [width, height] = [427, 267];
  const em = 55;
  const word = { x: 335, y: 140, w: em * 0.15, h: em * 0.36, round: 0 };
  const sun = { x: Math.round(width * 0.76), y: 208, r: 23 };
  const wire = planWire(9, width, height);
  const at = (time: number) => cursorAt(time, wire, { word, sun }, height);

  it('sets around the word and not through it', () => {
    const wordEnds = word.x - em * 0.24;
    // The word ends in a letter that stands on the line and doesn't hang below it.
    const letters = { top: word.y - em * 0.42, bottom: word.y + em * 0.25 };
    // From when it has left its place behind the word.
    for (let time = BEATS.jump + 200; time <= BEATS.sun; time += 5) {
      const { x, y, w, h } = at(time);
      const beside = y + h > letters.top && y - h < letters.bottom;
      if (beside) expect(x - w, `at ${time}`).toBeGreaterThan(wordEnds);
    }
  });
  it('ends exactly where the sky draws its sun', () => {
    expect(at(BEATS.sun)).toMatchObject({ y: sun.y, w: sun.r, h: sun.r });
    expect(at(BEATS.sun).x).toBeCloseTo(sun.x, 5);
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../../../../shared';
import { ink } from '../../../field/dots';
import { type FakeScreen, fakeScreen } from '../../../field/fake-screen';
import { type Theme, themes } from '../../../styles/themes';
import { playFilm } from './film';
import { cornersOf, knows, walk, write } from './lettering';
import {
  AHEAD,
  BEATS,
  BOXES,
  beatsFor,
  closeness,
  fallen,
  hopAt,
  landsAt,
  netAt,
  opensAt,
  placeName,
  rollAt,
  SKIPS,
  skiesTo,
  writes,
} from './score';
import { themeFor } from './theme';

describe('the score of the first film', () => {
  const all = (Object.keys(themes) as Array<keyof typeof themes>).map(
    (id) => [id, beatsFor(skiesTo(id).length)] as const,
  );
  it.each(all)('takes 12 to 20 seconds and ends on their own sky: %s', (id, beats) => {
    expect(skiesTo(id)[0]).toBe('sunrise');
    expect(skiesTo(id).at(-1)).toBe(id);
    expect(beats.end).toBeGreaterThan(12_000);
    expect(beats.end).toBeLessThan(20_000);
    const order = [
      ...beats.skies.map((s) => s.at),
      beats.rest,
      beats.pull,
      beats.together,
      beats.dissolve - AHEAD,
      beats.end,
    ];
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });
  it('has its beats in order, with every box there before they fall and every house before the wire', () => {
    const order = Object.values(BEATS);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    const boxes = Array.from({ length: BOXES }, (_, i) => i);
    for (const i of boxes.slice(1)) {
      expect(opensAt(i)).toBeGreaterThan(opensAt(i - 1));
      // Faster and faster.
      if (i > 2) expect(opensAt(i) - opensAt(i - 1)).toBeLessThanOrEqual(opensAt(i - 1) - opensAt(i - 2));
      expect(landsAt(i)).toBeLessThan(BEATS.wire);
    }
    expect(opensAt(BOXES - 1)).toBeLessThan(BEATS.stepped);
    expect(fallen(3, BEATS.fall)).toBeCloseTo(0);
    expect(fallen(3, landsAt(3))).toBe(1);
  });
  it('rolls the paper over all of the screen, with the cursor in the air while the roll goes by', () => {
    expect(rollAt(BEATS.paper)).toBeLessThan(-0.05);
    expect(rollAt(BEATS.rolled)).toBeGreaterThan(1.05);
    for (let t = BEATS.paper; t < BEATS.rolled; t += 20) {
      expect(rollAt(t + 20)).toBeGreaterThan(rollAt(t));
      if (Math.abs(rollAt(t) - 0.2) < 0.03) expect(hopAt(t)).toBeGreaterThan(0.6);
    }
    expect(hopAt(BEATS.paper - 400)).toBe(0);
    expect(hopAt(BEATS.pen)).toBeCloseTo(0);
  });
  it.each([
    [1920, 1080],
    [1280, 800],
    [3440, 1440],
    [1080, 1920],
  ])('keeps all boxes on the screen, apart from each other, at %d by %d', (w, h) => {
    const [width, height] = [w / 3, h / 3];
    expect(closeness(BEATS.stepped)).toBe(1);
    const { boxes, wires } = netAt(BEATS.stepped, width, height);
    for (const [i, a] of boxes.entries()) {
      expect(a.x - a.width / 2).toBeGreaterThan(0);
      expect(a.x + a.width / 2).toBeLessThan(width);
      for (const b of boxes.slice(i + 1))
        expect(Math.abs(a.x - b.x) > a.width || Math.abs(a.y - b.y) > a.height).toBe(true);
    }
    for (const wire of wires) expect(wire.lasts).toBeGreaterThan(60);
  });
  it('puts the name between a high sun and the roofs, and above a low one', () => {
    const screen = { width: 640, height: 360, ground: 310, roofs: 40 };
    const high = placeName(37, 7, screen, { y: 116, r: 31 });
    expect(high.y - high.unit * 7).toBeGreaterThan(116 + 31);
    expect(high.y + high.unit * 2.2).toBeLessThan(310 - 40);
    const low = placeName(37, 7, screen, { y: 260, r: 31 });
    expect(low.y).toBeLessThan(260 - 31);
    expect(high.x).toBeGreaterThan(0);
  });
  it('writes without going back', () => {
    for (let t = BEATS.climb; t < BEATS.down; t += 50) expect(writes(t + 50)).toBeGreaterThan(writes(t));
  });
});

describe('the letters made of wire', () => {
  const letters = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  it('knows the whole alphabet, each letter as one line from the ground to the ground', () => {
    for (const letter of letters) {
      expect(knows(letter)).toBe(true);
      const corners = cornersOf(letter);
      expect([letter, corners[0]?.y, corners.at(-1)?.y]).toEqual([letter, 0, 0]);
      for (const { x, y } of corners) {
        expect(Number.isFinite(x) && x >= 0 && x < 6).toBe(true);
        expect(y >= -2.2 && y <= 7).toBe(true);
      }
    }
  });
  it('makes a whole word one line without a gap, also with letters it never saw', () => {
    const { strokes, tittles, width } = write('Blueprint é 7', 0.1);
    let last = strokes[0]?.points[0];
    for (const { points } of strokes) {
      for (const p of points) {
        expect(Math.hypot(p.x - (last?.x ?? 0), p.y - (last?.y ?? 0))).toBeLessThan(0.4);
        last = p;
      }
    }
    expect(tittles).toHaveLength(1);
    expect(width).toBeGreaterThan(30);
  });
  it('rounds a corner without leaving its ends', () => {
    const points = walk(
      [
        { x: 0, y: 0 },
        { x: 0, y: 5, round: true },
        { x: 5, y: 5 },
      ],
      0.1,
    );
    expect(points[0]).toEqual({ x: 0, y: 0 });
    expect(points.at(-1)).toEqual({ x: 5, y: 5 });
    expect(points.some((p) => p.x === 0 && p.y === 5)).toBe(false);
  });
});

describe('the first film', () => {
  let screen: FakeScreen;
  beforeEach(() => {
    screen = fakeScreen();
  });
  afterEach(() => vi.unstubAllGlobals());

  const WINDOW = { x: 90, y: 60, width: 420, height: 300, corner: 8 };
  function start(theme: Theme = themes.day, ready = () => true) {
    const { field, last } = screen.field();
    field.hold();
    const calls: string[] = [];
    const playing = playFilm({
      field,
      theme,
      name: 'Blueprint',
      place: () => WINDOW,
      ready,
      onCovered: () => calls.push('covered'),
      onLanding: () => calls.push('landing'),
      onGone: () => calls.push('gone'),
    });
    const { width } = field.measure();
    const empty = () => last().filter((dot) => dot === 0).length / last().length;
    const at = (x: number, y: number) => last()[Math.floor(y / 3) * width + Math.floor(x / 3)];
    return { field, last, calls, playing, empty, at };
  }

  it.each(['sunrise', 'day', 'sunset', 'night', 'contrast', 'vellum'] as const)(
    'covers the desktop, says so, and gives all of it back: %s',
    (id) => {
      const { field, last, calls, empty } = start(themes[id]);
      const beats = beatsFor(skiesTo(id).length);
      field.step(BEATS.paper - 100);
      expect(empty()).toBeGreaterThan(0.99);
      field.step(BEATS.rolled - BEATS.paper + 120);
      expect(calls).toEqual(['covered']);
      expect(empty()).toBe(0);
      field.step(beats.rest - BEATS.rolled);
      expect(empty()).toBe(0);
      expect(last()).toContain(ink(themes[id].sky.sun));
      expect(last()).toContain(ink(themes[id].colors.frameInk));
      field.step(beats.dissolve - beats.rest - 10);
      expect(calls).toEqual(['covered', 'landing']);
      // Only the window's place is left of it.
      expect(empty()).toBeGreaterThan(0.45);
      field.step(700);
      expect(calls).toEqual(['covered', 'landing', 'gone']);
      expect(empty()).toBe(1);
    },
  );
  it('waits for the app with a blinking cursor, but not forever', () => {
    let ready = false;
    const { field, calls, empty } = start(themes.day, () => ready);
    field.step(BEATS.rolled + 1000);
    expect(empty()).toBeGreaterThan(0.99);
    ready = true;
    field.step(BEATS.rolled - BEATS.quiet + 100);
    expect(calls).toEqual(['covered']);

    const never = start(themes.day, () => false);
    never.field.step(BEATS.rolled + 4200);
    expect(never.calls).toEqual(['covered']);
  });
  it.each([
    ['on the bare desktop', 600],
    ['while the paper rolls', 2300],
    ['among the boxes', 5000],
    ['while the name is written', 9000],
    ['in the morning', 11_700],
    ['when it is nearly over', beatsFor(2).together + 300],
  ])('can be skipped at once: %s', (_when, time) => {
    const { field, calls, playing, empty } = start();
    field.step(time);
    playing.skip();
    playing.skip();
    field.step(SKIPS + 40);
    expect(SKIPS).toBeLessThan(400);
    expect(calls.filter((c) => c === 'landing')).toHaveLength(1);
    expect(calls.filter((c) => c === 'gone')).toHaveLength(1);
    expect(empty()).toBe(1);
    field.step(3000);
    expect(calls.filter((c) => c === 'gone')).toHaveLength(1);
  });
  it('goes on with fewer dots without losing its place', () => {
    const { field, calls } = start();
    field.step(BEATS.pen);
    field.coarser();
    field.step(BEATS.down - BEATS.pen);
    field.coarser();
    field.step(12_000);
    expect(calls).toEqual(['covered', 'landing', 'gone']);
  });
});

it('ends on the theme the window has', () => {
  const { appearance } = defaultSettings();
  const at = (hour: number) => new Date(2026, 5, 5, hour);
  expect(themeFor(appearance, at(12), null).id).toBe('day');
  expect(themeFor(appearance, at(23), null).id).toBe('night');
  expect(themeFor({ ...appearance, theme: 'vellum' }, at(23), null).id).toBe('vellum');
  expect(themeFor(appearance, at(12), 'dark').id).toBe('contrast');
});

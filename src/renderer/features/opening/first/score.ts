/**
 * The film of the very first start, on paper: what happens when, and where. No drawing here, so it can be
 * tested. One shot, without a cut, on the person's own screen.
 *
 *   quiet     Nothing but a cursor, blinking on their desktop. Meanwhile the app gets ready behind it.
 *   paper     A sheet of blueprint paper rolls out over the desk. The cursor hops over the roll.
 *   boxes     The cursor draws a box, close by. Then wires, and more boxes, faster and faster, and we
 *             step back until all of them are there.
 *   fall      A breath. The boxes let go, fall to the ground and are houses. It's night.
 *   hush      A dark town under the stars.
 *   wire      The cursor comes in from the next town and pulls a wire across the whole screen. It goes up
 *             into the sky, writes the name in one line, and comes down again. What it passes lights up.
 *   light     The cursor jumps, and is the sun. The day goes by until it's the person's own time.
 *   rest      Everything is there. Nobody has to do anything.
 *   together  The wire pulls itself out of the name, and the whole screen draws together into the window,
 *             right where the window stands, with the first question in it.
 */
import type { Theme, themes } from '../../../styles/themes';
import { between, clamp, easeBoth, easeOut, lerp, type Point } from '../score';

/** Milliseconds. From `light` on it depends on how much of a day has to go by: see `beatsFor`. */
export const BEATS = {
  cursor: 250,
  /** The quiet lasts until the app is ready, but the cursor blinks at least this long. */
  quiet: 1500,
  paper: 1500,
  rolled: 2900,
  pen: 2950,
  box: 3300,
  back: 3600,
  stepped: 5450,
  fall: 5750,
  night: 5850,
  nightDone: 6950,
  wire: 7650,
  climb: 8000,
  down: 10650,
  jump: 10950,
  light: 11350,
} as const;
/** How long the last things take. */
const FIRST_LIGHT = 1000;
const NEXT_LIGHT = 720;
export const RESTS = 1500;
export const PULL = 760;
export const DRAWS = 1350;
export const DISSOLVES = 420;
/** Skipping goes to the window in one move. */
export const SKIPS = 360;
/** The room behind gets this much time to be there before anyone can see it. */
export const AHEAD = 260;
/** Every box takes this long to fall, and the next one lets go this much later. */
export const FALLS = 560;
export const LETS_GO = 62;

type SkyName = keyof typeof themes;
/** The skies that go by, from the first light to the person's own. */
export function skiesTo(own: SkyName): SkyName[] {
  const day: SkyName[] = ['sunrise', 'day', 'sunset', 'night'];
  const at = day.indexOf(own);
  // Themes that aren't a time of day come after the morning.
  return at < 0 ? ['sunrise', 'day', own] : day.slice(0, at + 1);
}
export interface Beats {
  /** When each sky starts to print, and how long that takes. */
  skies: Array<{ at: number; ms: number }>;
  rest: number;
  pull: number;
  together: number;
  dissolve: number;
  end: number;
}
export function beatsFor(skies: number): Beats {
  const list = Array.from({ length: skies }, (_, i) => ({
    at: BEATS.light + (i ? FIRST_LIGHT + (i - 1) * NEXT_LIGHT : 0),
    // Each one overlaps the next a little, so the day never stands still.
    ms: i ? NEXT_LIGHT + 60 : FIRST_LIGHT + 40,
  }));
  const last = list.at(-1) ?? { at: BEATS.light, ms: 0 };
  const rest = last.at + last.ms;
  const pull = rest + RESTS;
  const together = pull + PULL * 0.45;
  const end = together + DRAWS + DISSOLVES * 0.55;
  return { skies: list, rest, pull, together, dissolve: end - DISSOLVES, end };
}

/** Where the cursor waits, as shares of the screen. */
export const START: Point = { x: 0.2, y: 0.47 };

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Part of the way from one place to another. */
export const rectAt = (a: Rect, b: Rect, t: number): Rect => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  width: lerp(a.width, b.width, t),
  height: lerp(a.height, b.height, t),
});

/* The paper. */

/** Where the middle of the roll is, as a share of the width. It starts and ends off the screen. */
export function rollAt(time: number): number {
  const t = between(time, BEATS.paper, BEATS.rolled);
  // A push, and then it runs by itself.
  return lerp(-0.06, 1.08, easeOut(t) * 0.55 + easeBoth(t) * 0.45);
}
/** How high the cursor is off the paper while the roll goes by under it: 0 to 1. */
export function hopAt(time: number, roll = rollAt): number {
  let under = BEATS.paper;
  while (under < BEATS.rolled && roll(under) < START.x) under += 8;
  const t = between(time, under - 210, under + 250);
  return Math.sin(Math.PI * t) ** 0.8;
}

/* The boxes. */

/** Middles, as shares of the screen, when all of it is in view. */
const PLACES: Array<[x: number, y: number]> = [
  [0.29, 0.47],
  [0.385, 0.28],
  [0.4, 0.64],
  [0.505, 0.42],
  [0.6, 0.22],
  [0.615, 0.62],
  [0.72, 0.4],
  [0.815, 0.23],
  [0.835, 0.6],
];
/** Which box is wired to which. The one the pen draws itself comes last for each box. */
const WIRES: Array<[from: number, to: number]> = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [3, 4],
  [3, 5],
  [4, 6],
  [5, 6],
  [6, 7],
  [6, 8],
];
export const BOXES = PLACES.length;
/** When each box opens: a long look at the first one, then faster and faster. */
const OPENS = [BEATS.box, 4230, 4480, 4700, 4880, 5030, 5160, 5270, 5370];
export const opensAt = (box: number): number => OPENS[box] ?? BEATS.stepped;
/** How close we are. All of it grows from where the cursor waited. */
const CLOSE = 3.3;
export const closeness = (time: number): number => {
  const t = between(time, BEATS.back, BEATS.stepped);
  return CLOSE ** ((1 + Math.cos(Math.PI * t)) / 2);
};

export interface Net {
  /** In dots, from their middles. */
  boxes: Rect[];
  wires: Array<{ path: Point[]; from: number; to: number; starts: number; lasts: number }>;
}
/** The boxes and their wires as they stand on the screen at a moment. */
export function netAt(time: number, width: number, height: number): Net {
  const close = closeness(time);
  const anchor = { x: START.x * width, y: START.y * height };
  const place = (x: number, y: number): Point => ({
    x: anchor.x + (x * width - anchor.x) * close,
    y: anchor.y + (y * height - anchor.y) * close,
  });
  const side = Math.min(width * 0.07, height * 0.125);
  const boxes = PLACES.map(([x, y]) => {
    const middle = place(x, y);
    return { ...middle, width: side * close, height: side * 0.72 * close };
  });
  const wires = [[-1, 0] as [number, number], ...WIRES].flatMap(([from, to]) => {
    const b = boxes[to];
    if (!b) return [];
    const a = boxes[from];
    const start = a ? { x: a.x + a.width / 2, y: a.y } : anchor;
    const end = { x: b.x - b.width / 2, y: b.y };
    const turn = Math.round((start.x + end.x) / 2);
    const path = [start, { x: turn, y: start.y }, { x: turn, y: end.y }, end];
    const opens = opensAt(to);
    const lasts = from < 0 ? BEATS.box - BEATS.pen : Math.max(110, Math.min(300, opens - opensAt(from) - 60));
    return [{ path, from, to, starts: opens - lasts, lasts }];
  });
  return { boxes, wires };
}
export const lengthOf = (path: Point[]): number =>
  path.reduce(
    (sum, p, i) => sum + (i ? Math.hypot(p.x - (path[i - 1] ?? p).x, p.y - (path[i - 1] ?? p).y) : 0),
    0,
  );

/* The fall. */

export const letsGoAt = (box: number): number => BEATS.fall + box * LETS_GO;
export const landsAt = (box: number): number => letsGoAt(box) + FALLS;
/** From where it hung (0) to the ground (1): up a little first, then faster and faster. */
export function fallen(box: number, time: number): number {
  const t = between(time, letsGoAt(box), landsAt(box));
  return t < 0.24 ? -0.045 * Math.sin((t / 0.24) * Math.PI) : ((t - 0.24) / 0.76) ** 2;
}
/** When the ground at a place gets its house: together with the nearest box that lands. */
export function groundWakes(share: number): number {
  return landsAt(clamp(share) * (BOXES - 1));
}

/* The name. */

/** How much of the wire is drawn, 0 to 1. It leaves softly and arrives softly, and runs in between. */
export const writes = (time: number): number => {
  const t = between(time, BEATS.climb, BEATS.down);
  return t * 0.82 + easeBoth(t) * 0.18;
};

/** The word's type size and place: below a high sun, above the roofs. In dots. */
export function placeName(
  units: number,
  tall: number,
  screen: { width: number; height: number; ground: number; roofs: number },
  sun: { y: number; r: number },
): { unit: number; x: number; y: number } {
  const { width, height, ground, roofs } = screen;
  const air = height * 0.035;
  /** From the ground line of the letters down to the end of a p, in steps of the alphabet. */
  const tail = 2.4;
  let unit = Math.min((width * 0.6) / Math.max(1, units), (height * 0.19) / tall);
  const floor = ground - roofs - air;
  const under = sun.y + sun.r + air;
  // A low sun stays in view below the name. Under a high one, the name makes room, in size if it has to.
  const above = sun.y > height * 0.5;
  if (!above)
    unit = Math.max(Math.min(unit, (height * 0.12) / tall), Math.min(unit, (floor - under) / (tall + tail)));
  const high = unit * tall;
  const middle = height * 0.4 + high / 2;
  const wanted = above ? Math.min(middle, sun.y - sun.r - height * 0.05) : Math.max(middle, under + high);
  const lowest = floor - unit * tail;
  return { unit, x: (width - unit * units) / 2, y: Math.round(Math.min(lowest, wanted)) };
}

/** The dark paper and light lines of a blueprint, whatever theme they have. */
export function paperInks(blue: Theme) {
  const { colors, sky } = blue;
  return {
    paper: sky.bands[0] ?? colors.frame,
    line: colors.frameInk,
    grid: colors.frameActive,
    deep: sky.ground,
    back: colors.frameInk2,
    heads: [colors.boxComponent, colors.boxValue, colors.boxClass, colors.boxHook, colors.boxFunction],
  };
}

/**
 * The opening on paper: when things happen and where they are. No drawing here, so it can be tested.
 *
 * A cursor blinks once, draws a wire, and boxes open along it, one for each letter of the name.
 * The boxes let go. The letters run together into the big word. The cursor jumps up and becomes the
 * sun (or tonight's moon), and the sky prints itself outwards from the word. The wire falls to the
 * ground, where the poles of the town pick it up, and the first window comes on.
 */

/** Milliseconds. `leave` is when the next room comes in. */
export const BEATS = {
  blinkOff: 150,
  blinkOn: 300,
  draw: 400,
  drawn: 1270,
  gather: 1660,
  word: 2170,
  sky: 2130,
  skyDone: 3020,
  crouch: 2150,
  jump: 2260,
  sun: 2760,
  town: 2230,
  townGrows: 980,
  leave: 3500,
} as const;
export const BOX_OPENS = 200;
export const SHUFFLES = 5;
export const SHUFFLE_EVERY = 46;
export const GATHER = 430;
export const FALL = 410;

export const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Share of the way from one moment to another. */
export const between = (time: number, from: number, to: number) => clamp((time - from) / (to - from));
export const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3;
export const easeIn = (t: number) => clamp(t) ** 2;
export const easeBoth = (t: number) => {
  const c = clamp(t);
  return c < 0.5 ? 4 * c ** 3 : 1 - (-2 * c + 2) ** 3 / 2;
};
/** The pen starts quickly and slows a little at the end. */
export const penEase = (t: number) => {
  const c = clamp(t);
  return c * 0.72 + easeBoth(c) * 0.28;
};

export interface Point {
  x: number;
  y: number;
}
export interface Slot extends Point {
  /** How far along the wire the middle of this box is, and when the pen gets there. */
  along: number;
  opens: number;
}
export interface Plan {
  /** Side of a box, in dots. Always odd, so the wire meets its middle. */
  box: number;
  slots: Slot[];
  /** The corners of the wire, from where the cursor waits to where it stops. */
  path: Point[];
  length: number;
}

/** How high each box sits: a drafted zigzag that never repeats within a word. */
const HEIGHTS = [0, -0.75, 0.55, -0.2, 0.95, 0.15, -0.95, 0.4, -0.45, 0.8, -0.65, 0.25, -0.9, 0.5];

/** Where the cursor waits, as shares of the window. `index.html` puts its loading mark here too. */
export const START = { x: 0.075, y: 0.47 };

/** Lays out the wire and its boxes on the dot grid. */
export function planWire(letters: number, width: number, height: number): Plan {
  const count = Math.max(1, letters);
  const inset = count > 10 ? 0.135 : count < 6 ? 0.24 : 0.165;
  const first = width * inset;
  const step = count > 1 ? (width * (1 - inset * 2)) / (count - 1) : 0;
  const most = Math.min(35, height * 0.115);
  let box = Math.floor(clamp((step || most) * 0.64, 9, most));
  if (box % 2 === 0) box -= 1;
  const half = (box - 1) / 2;
  const middle = Math.round(height * START.y);
  const swing = Math.min(height * 0.19, box * 2.3);

  const slots: Slot[] = [];
  const path: Point[] = [{ x: Math.round(width * START.x), y: middle }];
  let edge = path[0]?.x ?? 0;
  let y = middle;
  for (let i = 0; i < count; i++) {
    const x = Math.round(count > 1 ? first + step * i : width / 2);
    const next = middle + Math.round((HEIGHTS[i % HEIGHTS.length] ?? 0) * swing);
    if (next !== y) {
      const turn = Math.round((edge + (x - half)) / 2);
      path.push({ x: turn, y }, { x: turn, y: next });
    }
    y = next;
    slots.push({ x, y, along: 0, opens: 0 });
    edge = x + half;
  }
  path.push({ x: Math.min(width - 6, Math.round(edge + Math.max(8, Math.min(step * 0.5, box)))), y });

  const length = pathLength(path);
  const time = BEATS.drawn - BEATS.draw;
  for (const slot of slots) {
    slot.along = alongAt(path, slot.x);
    // The pen's easing has no neat inverse, so look for the moment it gets there.
    let t = 0;
    while (t < 1 && penEase(t) * length < slot.along - half) t += 0.004;
    slot.opens = BEATS.draw + t * time;
  }
  return { box, slots, path, length };
}

const size = (a: Point, b: Point) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
export function pathLength(path: Point[]): number {
  return path.reduce((sum, p, i) => sum + (i ? size(path[i - 1] ?? p, p) : 0), 0);
}
/** The wire never goes back to the left, so every column has one place along it. */
function alongAt(path: Point[], x: number): number {
  let along = 0;
  for (const [i, b] of path.entries()) {
    const a = path[i - 1];
    if (!a) continue;
    if (b.x >= x && a.y === b.y) return along + (x - a.x);
    along += size(a, b);
  }
  return along;
}
/** The point a certain way along the wire. */
export function pointAt(path: Point[], along: number): Point {
  let left = along;
  for (const [i, b] of path.entries()) {
    const a = path[i - 1];
    if (!a) continue;
    const span = size(a, b);
    if (left <= span) {
      const t = span ? left / span : 0;
      return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
    }
    left -= span;
  }
  return path.at(-1) ?? { x: 0, y: 0 };
}

/** The wire as one height per column, over the whole window, for when it lets go and falls. */
export function columns(path: Point[], width: number): { stiff: Float32Array; slack: Float32Array } {
  const stiff = new Float32Array(width);
  let i = 1;
  for (let x = 0; x < width; x++) {
    while (i < path.length - 1 && (path[i]?.x ?? 0) <= x) i++;
    stiff[x] = x <= (path[0]?.x ?? 0) ? (path[0]?.y ?? 0) : (path[i - 1]?.y ?? 0);
    const to = path[i];
    const from = path[i - 1];
    if (to && from && to.y === from.y) stiff[x] = to.y;
  }
  // The same wire without its corners: what they relax into.
  const reach = Math.max(4, Math.round(width / 26));
  let slack = stiff.slice();
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let k = -reach; k <= reach; k += 2) {
        sum += slack[clamp(x + k, 0, width - 1)] ?? 0;
        count++;
      }
      next[x] = sum / count;
    }
    slack = next;
  }
  return { stiff, slack };
}

/** Characters a box flips through before it finds its letter. */
const REEL = '{}[]()<>=/;:+*#%&_|~^?!$01';
export function shuffled(
  letter: string,
  index: number,
  since: number,
  most = Number.POSITIVE_INFINITY,
): string {
  if (since < 0) return '';
  const step = Math.floor(since / SHUFFLE_EVERY);
  // Some letters look a little longer, so the word doesn't lock like a machine. All are done in time.
  if (step >= SHUFFLES + (index % 3) || since >= most) return letter;
  return REEL[(index * 7 + step * 11 + 3) % REEL.length] ?? letter;
}

export interface Word {
  /** Type size in CSS pixels, and the middle of the word. */
  size: number;
  x: number;
  y: number;
}
/**
 * The big word goes under a high sun and above the roofs, as large as fits.
 * `ems` is how wide it is in type sizes. `sun` is in CSS pixels.
 */
export function placeWord(ems: number, width: number, height: number, sun: { y: number; r: number }): Word {
  let size = Math.min((width * 0.56) / Math.max(1, ems), height * 0.19, 260);
  let y = height * 0.525;
  const top = sun.y + sun.r + height * 0.012;
  if (sun.y < height / 2 && y - size * CAPS < top) {
    const lowest = height * 0.565;
    size = Math.max(height * 0.08, Math.min(size, (lowest - top) / CAPS));
    y = Math.min(lowest, top + size * CAPS);
  }
  return { size, x: width / 2, y };
}
/** From the middle of a line of type to the top of its tallest letters. */
const CAPS = 0.42;

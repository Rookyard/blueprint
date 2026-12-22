/** What lives in the sky: sun, moon, clouds, birds. Each is drawn once as a stamp, from flat inks. */
import type { Theme } from '../styles/themes';
import { type Dots, type Ink, ink, mix, Stamp, seeded, threshold } from './dots';

export type Sky = Theme['sky'];
export interface SkyInks {
  bands: Ink[];
  sun: Ink;
  cloud: Ink;
  cloudShade: Ink;
  ground: Ink;
  /** Hills too far away to be the color of the ground. */
  far: Ink;
  town: Ink;
  window: Ink;
  star: Ink;
}

export function skyInks(sky: Sky): SkyInks {
  const bands = sky.bands.map(ink);
  const horizon = bands.at(-1) ?? 0;
  const high = bands[0] ?? 0;
  const ground = ink(sky.ground);
  const cloud = ink(sky.cloud);
  return {
    bands,
    sun: ink(sky.sun),
    cloud,
    cloudShade: mix(cloud, high, 0.32),
    ground,
    far: mix(horizon, ground, 0.34),
    town: ink(sky.town),
    window: ink(sky.window),
    star: ink(sky.star ?? sky.cloud),
  };
}

/** How far the moon is through its month: 0 new, 0.5 full. The real one, tonight. */
export function moonPhase(date: Date): number {
  const month = 29.530588853;
  const newMoon = Date.UTC(2000, 0, 6, 18, 14) / 86_400_000;
  const days = date.getTime() / 86_400_000 - newMoon;
  return (((days % month) + month) % month) / month;
}

/** The sun is a plain disc with a printed shadow on one side. */
export function sunStamp(r: number, inks: SkyInks): Stamp {
  const size = r * 2 + 1;
  const stamp = new Stamp(size, size);
  const shade = mix(inks.sun, inks.town, 0.16);
  each(r, (x, y) => {
    const inside = Math.hypot(x + r * 0.3, y + r * 0.3) / r;
    const dark = threshold(x + r, y + r) < (inside - 0.92) * 1.9;
    stamp.set(x + r, y + r, dark ? shade : inks.sun);
  });
  return stamp;
}

/** The moon shows tonight's real phase, with its seas, and never disappears completely. */
export function moonStamp(r: number, inks: SkyInks, phase: number): Stamp {
  const size = r * 2 + 1;
  const stamp = new Stamp(size, size);
  const sky = inks.bands[Math.min(1, inks.bands.length - 1)] ?? 0;
  const dark = mix(sky, inks.sun, 0.12);
  const sea = mix(inks.sun, sky, 0.17);
  // Around the new moon a thin slice stays, because an empty sky would look like a mistake.
  const lit = Math.max(0.16, (1 - Math.cos(phase * Math.PI * 2)) / 2);
  const side = phase <= 0.5 ? 1 : -1;
  // The dark plains run into each other, like on the real one.
  const seas = [
    { x: -0.42, y: -0.3, r: 0.26 },
    { x: -0.12, y: -0.5, r: 0.2 },
    { x: 0.2, y: -0.34, r: 0.22 },
    { x: 0.46, y: -0.12, r: 0.15 },
    { x: -0.5, y: 0.08, r: 0.2 },
    { x: -0.24, y: 0.3, r: 0.13 },
    { x: 0.3, y: 0.5, r: 0.09 },
  ];
  each(r, (x, y) => {
    const half = Math.sqrt(Math.max(0, r * r - y * y));
    const edge = half * (1 - 2 * lit);
    // The line between day and night on the moon is soft: a few dots of both.
    const light = (x * side - edge) / Math.max(2, r * 0.22) + 0.5;
    if (threshold(x + r, y + r) >= light) {
      stamp.set(x + r, y + r, dark);
      return;
    }
    const depth = seas.reduce((sum, s) => sum + (s.r / Math.hypot(x / r - s.x, y / r - s.y, 0.01)) ** 3, 0);
    stamp.set(x + r, y + r, threshold(x + r, y + r) < (depth - 0.75) * 1.6 ? sea : inks.sun);
  });
  return stamp;
}
function each(r: number, visit: (x: number, y: number) => void) {
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) if (x * x + y * y <= (r + 0.35) ** 2) visit(x, y);
  }
}

export interface Cloud {
  /** Where it starts, as a share of the way across, and its height as a share of the sky. */
  x: number;
  y: number;
  speed: number;
  stamp: Stamp;
}
/** Heaped clouds with a flat base. The middle of the sky stays clear, because words go there. */
export function makeClouds(width: number, sky: number, inks: SkyInks, low: boolean): Cloud[] {
  const random = seeded('clouds');
  const count = Math.max(4, Math.round(width / 78));
  const scale = Math.max(0.75, Math.min(1.7, sky / 210));
  return Array.from({ length: count }, (_, i) => {
    const near = i % 2 === 0;
    const stamp = heap((near ? 15 + random() * 8 : 7 + random() * 4) * scale, inks, random);
    // The low ones start at the sides, so they aren't behind the big word of the opening.
    const side = i % 4 === 1 ? random() * 0.2 : 0.8 + random() * 0.2;
    return {
      x: near ? (i + random() * 0.7) / count : side,
      y: near ? 0.05 + random() * 0.1 : (low ? 0.54 : 0.58) + random() * 0.12,
      speed: near ? 0.9 + random() * 0.5 : 0.35 + random() * 0.2,
      stamp,
    };
  });
}
/** Overlapping round lumps, biggest near the middle, cut off flat at the base and lit from above. */
function heap(size: number, inks: SkyInks, random: () => number): Stamp {
  const count = 4 + Math.floor(random() * 3);
  const peak = 0.35 + random() * 0.3;
  const lumps: Array<{ x: number; y: number; r: number }> = [];
  let x = 0;
  for (let i = 0; i < count; i++) {
    const at = i / (count - 1);
    const hump = Math.cos(((at - peak) / (at < peak ? peak : 1 - peak)) * (Math.PI / 2));
    const r = Math.max(2.5, size * (0.26 + 0.5 * hump ** 0.8 * (0.82 + random() * 0.18)));
    const previous = lumps.at(-1);
    x = previous ? x + (previous.r + r) * (0.56 + random() * 0.12) : r;
    lumps.push({ x, y: r * (0.12 + hump * 0.42), r });
  }
  const last = lumps.at(-1);
  const w = Math.ceil((last?.x ?? 0) + (last?.r ?? 0)) + 1;
  const h = Math.ceil(Math.max(...lumps.map((l) => l.y + l.r))) + 1;
  const stamp = new Stamp(w, h + 1);
  for (let up = 0; up < h; up++) {
    for (let col = 0; col < w; col++) {
      let depth = 0;
      let light = 0;
      for (const l of lumps) {
        const dx = col - l.x;
        const dy = up - l.y;
        const inside = l.r - Math.hypot(dx, dy);
        if (inside <= depth) continue;
        depth = inside;
        light = (dy * 0.9 - dx * 0.35) / l.r;
      }
      if (depth <= 0) continue;
      // The lower and right side of each lump falls into shade, and so does the whole base.
      const shade = 0.32 - light * 0.75 - (up / h) * 0.55;
      const row = h - 1 - up;
      stamp.set(col, row, threshold(col, row) < shade ? inks.cloudShade : inks.cloud);
      if (up === 0 && depth > 2 && threshold(col, h) < 0.4) stamp.set(col, h, inks.cloudShade);
    }
  }
  return stamp;
}
/** Long thin bars that lie across a low sun. */
export function makeHaze(r: number, inks: SkyInks): Array<{ x: number; y: number; stamp: Stamp }> {
  return [
    { x: -1.75, y: 0.02, w: 2.6 },
    { x: -0.55, y: 0.36, w: 2.5 },
    { x: -1.3, y: 0.66, w: 1.5 },
  ].map(({ x, y, w }) => {
    const width = Math.round(r * w);
    const stamp = new Stamp(width, 3);
    for (let col = 0; col < width; col++) {
      const end = Math.min(col, width - 1 - col);
      if (end > 1) stamp.set(col, 0, inks.cloud);
      stamp.set(col, 1, inks.cloud);
      if (end > 5 && threshold(col, 1) < 0.6) stamp.set(col, 2, inks.cloudShade);
    }
    return { x: x * r, y: y * r, stamp };
  });
}

const WINGS = [
  ['#.....#', '.#...#.', '..###..'],
  ['.......', '###.###', '...#...'],
  ['...#...', '.#####.', '#.....#'],
];
export function drawBird(dots: Dots, x: number, y: number, time: number, color: Ink) {
  // Three beats, then a glide.
  const beat = Math.floor(time / 110) % 14;
  const wings = WINGS[beat < 9 ? beat % 3 : 1] ?? [];
  for (const [row, line] of wings.entries()) {
    for (let col = 0; col < line.length; col++)
      if (line[col] === '#') dots.set(Math.round(x) + col, Math.round(y) + row, color);
  }
}

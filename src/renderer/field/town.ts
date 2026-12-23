/**
 * The town on the horizon. Every project is a building: its id decides what kind, its files how big.
 *
 * Everything is drawn with three flat inks. `town` is the silhouette, `window` is light, and `ground`
 * is the second tone for doors, unlit windows and boards. A building has to read as a silhouette first.
 */
import { type Dots, type Ink, seeded, threshold } from './dots';

export interface TownProject {
  id: string;
  name: string;
  files: number;
  /** Agents are working in it: its windows blink on and off. */
  busy?: boolean;
  /** Opened today: there's a crane over it. */
  today?: boolean;
  /** Kept at the top of the list: it flies a flag. */
  pinned?: boolean;
  /** Not a building but an empty lot. `moved` lost its folder, `free` waits for a first project. */
  lot?: 'moved' | 'free';
}

const PROJECT_SHAPES = [
  'gable',
  'flat',
  'tower',
  'shed',
  'tank',
  'shop',
  'greenhouse',
  'clock',
  'mill',
  'barn',
  'dome',
  'cinema',
] as const;
export type Shape = (typeof PROJECT_SHAPES)[number] | 'lot' | 'trees';

export interface Building {
  project: TownProject | null;
  /** In dots. `height` is up to the roof line for houses and barns, and to the top for the rest. */
  x: number;
  width: number;
  height: number;
  shape: Shape;
  /** From the building's left edge and down from `height`. `lit` below the share means light is on. */
  windows: Array<{ x: number; y: number; lit: number }>;
  chimney: boolean;
  scale: number;
  /** Side of a square window. */
  pane: number;
  /** Fixed dice for small differences between two buildings of one kind. */
  dice: number[];
  /** What its lights and its smoke go by. Without one, by where it stands. */
  seed?: number;
  beside: Array<{ kind: 'tree' | 'poplar' | 'lamp'; x: number; size: number }>;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/** 10 files give a quarter, 100 half, 10,000 the full size. */
const sizeOf = (files: number) => clamp(Math.log10(Math.max(1, files)) / 4, 0, 1);
export const shapeOf = (id: string): Shape =>
  PROJECT_SHAPES[Math.floor(seeded(`shape ${id}`)() * PROJECT_SHAPES.length)] ?? 'gable';

/** Width, height with nothing in it, what the files add, and how much the width may vary. */
const MEASURES: Record<Shape, [width: number, base: number, grows: number, varies: number]> = {
  gable: [16, 10, 20, 5],
  flat: [16, 14, 30, 5],
  tower: [11, 26, 32, 2],
  shed: [23, 10, 12, 5],
  tank: [13, 22, 22, 2],
  shop: [21, 14, 20, 4],
  greenhouse: [23, 11, 10, 5],
  clock: [10, 26, 26, 1],
  mill: [13, 19, 18, 2],
  barn: [19, 8, 9, 4],
  dome: [19, 17, 12, 3],
  cinema: [20, 17, 18, 4],
  lot: [27, 14, 0, 0],
  trees: [12, 9, 0, 12],
};

function plan(project: TownProject | null, shape: Shape, seed: string, scale: number): Building {
  const random = seeded(seed);
  const [wide, base, grows, varies] = MEASURES[shape];
  const size = project ? sizeOf(project.files) : random() * 0.1;
  // The one sign that asks for something is bigger than the rest.
  const small = project?.lot === 'free' ? 1.3 : project || shape === 'trees' ? 1 : 0.8;
  const width = Math.round(scale * small * (wide + random() * varies));
  const tall = project?.lot === 'free' ? 21 : base;
  const height = Math.round(scale * small * (tall + size * grows + random() * 3));
  const pane = scale >= 2.2 ? 4 : scale >= 1.45 ? 3 : 2;
  const building: Building = {
    project,
    x: 0,
    width,
    height,
    shape,
    windows: [],
    chimney: shape === 'gable' && random() > 0.3,
    scale: scale * small,
    pane,
    dice: Array.from({ length: 8 }, random),
    beside: [],
  };
  building.windows = windowsFor(building, random);
  return building;
}

/** An even grid of windows, centered, inside a part of the wall. */
function grid(
  b: Building,
  area: { left: number; right: number; top: number; bottom: number },
  random: () => number,
  gap = Math.max(2, Math.round(b.pane * 1.2)),
) {
  const step = b.pane + gap;
  const across = Math.floor((area.right - area.left + gap) / step);
  const down = Math.floor((area.bottom - area.top + gap) / step);
  if (across < 1 || down < 1) return [];
  const x0 = area.left + Math.round((area.right - area.left - (across * step - gap)) / 2);
  return Array.from({ length: across * down }, (_, i) => ({
    x: x0 + (i % across) * step,
    y: area.top + Math.floor(i / across) * step,
    lit: random(),
  }));
}
const u = (b: Building, n: number) => Math.max(1, Math.round(n * b.scale));
const ground = (b: Building) => u(b, 7);

function windowsFor(b: Building, random: () => number): Building['windows'] {
  const { width: w, height: h } = b;
  const bottom = h - ground(b) - 1;
  const walls = { left: 2, right: w - 2, top: 3, bottom };
  switch (b.shape) {
    case 'gable':
      return grid(b, { ...walls, top: 2 }, random);
    case 'flat':
      return grid(b, { ...walls, top: 4 }, random);
    case 'tower':
      return grid(b, { ...walls, top: Math.round(h * 0.18) + 2, bottom: h - u(b, 6) }, random, 2);
    case 'shed':
      return grid(b, { ...walls, top: u(b, 5), bottom: u(b, 5) + b.pane }, random);
    case 'shop':
      return grid(b, { ...walls, bottom: h - u(b, 15) }, random);
    case 'cinema':
      return grid(b, { left: u(b, 4), right: w - 2, top: 4, bottom: h - u(b, 13) }, random);
    case 'clock':
      return Array.from({ length: Math.max(1, Math.floor((h - u(b, 27)) / u(b, 6))) }, (_, i) => ({
        x: Math.round((w - b.pane) / 2),
        y: u(b, 20) + i * u(b, 6),
        lit: random(),
      }));
    case 'mill':
      return Array.from({ length: Math.max(1, Math.floor((h - u(b, 14)) / u(b, 6))) }, (_, i) => ({
        x: Math.round(w / 2 - b.pane / 2 + (i % 2 ? 1 : -1) * u(b, 1.5)),
        y: u(b, 8) + i * u(b, 6),
        lit: random(),
      }));
    case 'dome':
      return grid(b, { left: 3, right: w - 3, top: Math.floor(w * 0.52) + 3, bottom }, random);
    default:
      return [];
  }
}

/** How many projects get a building. The rest live in the list. */
export const TOWN_SIZE = 9;

/** Lays out the buildings left to right, in dots, with room for a wire pole between them. */
export function planTown(projects: TownProject[], width: number, scale: number): Building[] {
  // Big screens get a bigger town, not only more of it.
  const roomy = scale * clamp(width / 640, 1, 1.5);
  const list: TownProject[] =
    projects.length > 0 ? projects.slice(0, TOWN_SIZE) : [{ id: 'free', name: '', files: 0, lot: 'free' }];
  const usable = width * 0.95;
  const slot = Math.min(roomy * 58, usable / list.length);
  const make = (size: number) =>
    list.map((project) => plan(project, project.lot ? 'lot' : shapeOf(project.id), project.id, size));
  let middle = make(roomy);
  const widest = Math.max(...middle.map((b) => b.width));
  if (widest > slot - 5) middle = make(Math.max(0.55, (roomy * (slot - 5)) / widest));

  const start = (width - slot * middle.length) / 2;
  for (const [i, b] of middle.entries()) {
    const spare = slot - b.width;
    b.x = Math.round(start + slot * i + spare / 2 + ((b.dice[0] ?? 0.5) - 0.5) * spare * 0.24);
    const side = spare / 2;
    if (side < b.scale * 9) continue;
    const kind = (['tree', 'poplar', 'lamp'] as const)[Math.floor((b.dice[1] ?? 0) * 3)] ?? 'tree';
    const left = (b.dice[2] ?? 0) > 0.5;
    const away = kind === 'lamp' ? u(b, 3) : u(b, 5);
    b.beside.push({ kind, x: left ? -away : b.width + away, size: 0.8 + (b.dice[3] ?? 0) * 0.5 });
  }

  // Low cottages and trees at the edges, so the projects stay the tall ones.
  let last: Shape | null = null;
  const quiet = (seed: string) => {
    const roll = seeded(`kind ${seed}`)();
    const shape = roll < 0.45 ? 'trees' : roll < 0.82 ? 'gable' : 'barn';
    last = shape === last && shape !== 'trees' ? 'trees' : shape;
    return plan(null, last, seed, roomy);
  };
  const before: Building[] = [];
  let left = start - Math.round(roomy * 6);
  for (let i = 0; left > -roomy * 6; i++) {
    const b = quiet(`left${i}`);
    left -= b.width;
    b.x = Math.round(left);
    before.unshift(b);
    left -= Math.round(roomy * (5 + (b.dice[4] ?? 0) * 17));
  }
  const after: Building[] = [];
  let right = start + slot * middle.length + Math.round(roomy * 6);
  for (let i = 0; right < width + roomy * 6; i++) {
    const b = quiet(`right${i}`);
    b.x = Math.round(right);
    after.push(b);
    right += b.width + Math.round(roomy * (5 + (b.dice[4] ?? 0) * 17));
  }
  return [...before, ...middle, ...after];
}

export interface TownInks {
  town: Ink;
  window: Ink;
  ground: Ink;
}

/** Draws from a building's bottom left corner, up from the ground. Nothing shows below it. */
class Pen {
  constructor(
    private dots: Dots,
    private x: number,
    private ground: number,
    /** Dots still below the ground while a building rises. */
    private sunk: number,
    /** One ink for everything, to draw the shape alone. */
    private only: Ink | null = null,
  ) {}
  rect(x: number, up: number, w: number, h: number, ink: Ink) {
    const bottom = this.ground - Math.round(up) + this.sunk;
    const top = bottom - Math.round(h);
    const end = Math.min(bottom, this.ground);
    if (end > top) this.dots.rect(this.x + Math.round(x), top, Math.round(w), end - top, this.only ?? ink);
  }
  dot(x: number, up: number, ink: Ink) {
    this.rect(x, up, 1, 1, ink);
  }
  /** A share of the dots, in the same pattern as the sky. */
  tone(x: number, up: number, w: number, h: number, ink: Ink, share: number) {
    if (this.only !== null) return this.rect(x, up, w, h, ink);
    // From very near, most of it is outside of the picture.
    const left = this.x + Math.round(x);
    const top = this.ground - Math.round(up);
    const end = Math.min(Math.round(w), this.dots.width - left);
    const high = Math.min(Math.round(h), top + 1);
    for (let i = Math.max(0, -left); i < end; i++) {
      for (let j = Math.max(0, top - this.sunk - this.dots.height); j < high; j++) {
        const px = left + i;
        if (threshold(px, this.ground - Math.round(up) - j) < share) this.dot(x + i, up + j, ink);
      }
    }
  }
  disc(cx: number, cy: number, r: number, ink: Ink) {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.round(Math.sqrt(Math.max(0, (r + 0.35) ** 2 - dy * dy)));
      this.rect(cx - half, cy + dy, half * 2 + 1, 1, ink);
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, ink: Ink) {
    const { width, height } = this.dots;
    const [left, right] = [this.x + Math.min(x0, x1), this.x + Math.max(x0, x1)];
    const [top, bottom] = [this.ground - Math.max(y0, y1) + this.sunk, this.ground - Math.min(y0, y1)];
    if (right < -1 || left > width + 1 || bottom < -1 || top > height + 1) return;
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++)
      this.dot(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, ink);
  }
}

interface Light {
  time: number;
  hovered: boolean;
  /** Share of windows with light in them. */
  share: number;
  dark: boolean;
}

/** The same place and moment always give the same number, 0 to 1. */
const chance = (a: number, b: number) => {
  const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return n - Math.floor(n);
};
const blinks = (light: Light, index: number) => Math.floor(light.time / 420 + index * 1.7) % 5 < 2;
function isLit(b: Building, index: number, lit: number, light: Light): boolean {
  if (light.hovered) return true;
  // The town is still growing, and nobody is in yet.
  if (light.share <= 0) return false;
  if (b.project?.busy) return blinks(light, index);
  // Now and then someone turns a light on or off.
  const turn = Math.floor(light.time / 14_000 + lit * 9);
  return chance(index + (b.seed ?? b.x), turn) < 0.12 ? lit >= light.share : lit < light.share;
}

type Paint = (pen: Pen, b: Building, inks: TownInks, light: Light) => void;

const drawWindows: Paint = (pen, b, inks, light) => {
  for (const [index, win] of b.windows.entries()) {
    const ink = isLit(b, index, win.lit, light) ? inks.window : inks.ground;
    pen.rect(win.x, b.height - win.y - b.pane, b.pane, b.pane, ink);
  }
};
const door = (pen: Pen, b: Building, x: number, inks: TownInks) =>
  pen.rect(x, 0, u(b, 2.6), u(b, 5), inks.ground);
/** Marks that look like lettering from across the street. */
function lettering(pen: Pen, b: Building, x: number, up: number, w: number, h: number, ink: Ink) {
  let at = x;
  for (let i = 0; at < x + w - 1; i++) {
    const wide = 1 + Math.floor(chance(i, (b.dice[5] ?? 0) * 100) * 2.4);
    pen.rect(at, up, Math.min(wide, x + w - at), h, ink);
    at += wide + 1;
  }
}

const paints: Record<Shape, Paint> = {
  gable(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const roof = Math.round(w / 3);
    pen.rect(0, 0, w, h, inks.town);
    pen.rect(-1, h - 1, w + 2, 2, inks.town);
    for (let i = 0; i < roof; i++) pen.rect((i * w) / (2 * roof), h + i, w - (i * w) / roof, 1, inks.town);
    const stack = chimneyOf(b);
    if (stack) pen.rect(stack.x, h, stack.width, stack.top - h, inks.town);
    const attic = Math.max(2, b.pane - 1);
    if (roof > 5) {
      const lit = isLit(b, 40, b.dice[4] ?? 1, light);
      pen.rect((w - attic) / 2, h + 1, attic, attic, lit ? inks.window : inks.ground);
    }
    drawWindows(pen, b, inks, light);
    door(pen, b, w * ((b.dice[3] ?? 0) > 0.5 ? 0.18 : 0.62), inks);
  },
  flat(pen, b, inks, light) {
    const { width: w, height: h } = b;
    pen.rect(0, 0, w, h, inks.town);
    pen.rect(-1, h - 2, w + 2, 2, inks.town);
    if ((b.dice[3] ?? 0) > 0.5) {
      // A little tank on the roof.
      const at = w * 0.6;
      const wide = u(b, 4);
      pen.rect(at, h, 1, u(b, 2), inks.town);
      pen.rect(at + wide - 1, h, 1, u(b, 2), inks.town);
      pen.rect(at, h + u(b, 2), wide, u(b, 3), inks.town);
      pen.rect(at + 1, h + u(b, 5), wide - 2, 1, inks.town);
    } else {
      pen.rect(w * 0.18, h, u(b, 4), u(b, 2), inks.town);
      pen.rect(w * 0.7, h, 1, u(b, 6), inks.town);
      pen.rect(w * 0.7 - 1, h + u(b, 4), 3, 1, inks.town);
    }
    drawWindows(pen, b, inks, light);
    const wide = u(b, 2.6);
    door(pen, b, (w - wide) / 2, inks);
    pen.rect((w - wide) / 2 - 1, u(b, 5) + 1, wide + 2, 1, light.dark ? inks.window : inks.ground);
  },
  tower(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const crown = Math.round(h * 0.18);
    pen.rect(0, 0, w, h - crown, inks.town);
    pen.rect(1, 0, w - 2, h - Math.round(crown / 2), inks.town);
    pen.rect(Math.round(w * 0.22), 0, w - 2 * Math.round(w * 0.22), h, inks.town);
    const mast = Math.floor(w / 2);
    pen.rect(mast, h, 1, u(b, 8), inks.town);
    if (Math.floor(light.time / 900) % 2 === 0) pen.dot(mast, h + u(b, 8), inks.window);
    drawWindows(pen, b, inks, light);
    const wide = u(b, 3);
    pen.rect((w - wide) / 2, 0, wide, u(b, 4), light.dark ? inks.window : inks.ground);
  },
  shed(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const tooth = u(b, 5);
    const teeth = Math.max(2, Math.round(w / u(b, 8)));
    const wall = h - tooth;
    pen.rect(0, 0, w, wall, inks.town);
    for (let i = 0; i < teeth; i++) {
      const from = Math.round((i * w) / teeth);
      const wide = Math.round(((i + 1) * w) / teeth) - from;
      for (let x = 0; x < wide; x++) {
        pen.rect(from + x, wall, 1, Math.max(1, Math.round(tooth * (1 - x / wide))), inks.town);
      }
      pen.rect(from + 1, wall, 1, tooth - 2, isLit(b, 60 + i, 0.3, light) ? inks.window : inks.ground);
    }
    pen.rect(w - u(b, 4), wall, u(b, 2), tooth + u(b, 7), inks.town);
    drawWindows(pen, b, inks, light);
    const gate = u(b, 8);
    const gateHigh = Math.min(u(b, 6), wall - 3);
    const at = Math.round(w * 0.16);
    pen.rect(at, 0, gate, gateHigh, inks.ground);
    for (let up = 2; up < gateHigh; up += 2) pen.rect(at, up, gate, 1, inks.town);
    door(pen, b, w * 0.68, inks);
  },
  tank(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const cap = u(b, 4);
    const drum = u(b, 9);
    const legs = h - cap - drum;
    const middle = Math.floor(w / 2);
    for (const [top, foot] of [
      [1, -1],
      [w - 2, w],
    ] as const) {
      pen.line(foot, 0, top, legs, inks.town);
      if (b.scale > 1.2) pen.line(foot + (foot < 0 ? 1 : -1), 0, top + (foot < 0 ? 1 : -1), legs, inks.town);
    }
    pen.rect(middle, 0, 1, legs, inks.town);
    const braces = Math.max(1, Math.round(legs / u(b, 9)));
    for (let i = 0; i < braces; i++) {
      const low = Math.round((i * legs) / braces);
      const high = Math.round(((i + 1) * legs) / braces);
      pen.line(0, low, w - 1, high, inks.town);
      pen.line(w - 1, low, 0, high, inks.town);
      pen.rect(0, high - 1, w, 1, inks.town);
    }
    pen.rect(0, legs, w, drum, inks.town);
    pen.rect(-1, legs, w + 2, 1, inks.town);
    pen.rect(0, legs + Math.round(drum * 0.72), w, 1, inks.ground);
    const name = b.project?.busy && !blinks(light, 0) ? inks.ground : inks.window;
    lettering(pen, b, 2, legs + Math.round(drum * 0.28), w - 4, Math.max(1, u(b, 2)), name);
    for (let i = 0; i < cap; i++) {
      const inset = Math.round((i / cap) * (w / 2 - 1));
      pen.rect(inset - (i === 0 ? 1 : 0), legs + drum + i, w - 2 * inset + (i === 0 ? 2 : 0), 1, inks.town);
    }
    pen.rect(middle, h, 1, 2, inks.town);
  },
  shop(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const front = u(b, 6);
    const awning = u(b, 3);
    const stripe = Math.max(2, u(b, 1.6));
    pen.rect(0, 0, w, h, inks.town);
    pen.rect(-1, h - 1, w + 2, 1, inks.town);
    pen.rect(w * 0.28, h, w * 0.44, u(b, 2), inks.town);
    pen.rect(2, 1, w * 0.58, front - 1, light.dark || light.hovered ? inks.window : inks.ground);
    for (let i = 0; i < 3; i++) pen.rect(3 + i * u(b, 3.4), 1, u(b, 1.8), 1 + ((i * 2) % 3), inks.town);
    pen.rect(w * 0.74, 0, u(b, 2.8), front, inks.ground);
    for (let x = -1, i = 0; x < w + 1; x += stripe, i++) {
      const wide = Math.min(stripe, w + 1 - x);
      pen.rect(x, front + (i % 2), wide, awning, i % 2 ? inks.window : inks.town);
    }
    pen.rect(-1, front + awning, w + 2, 1, inks.town);
    const board = front + awning + 2;
    if (h > board + u(b, 4)) lettering(pen, b, 3, board, w - 6, Math.max(2, u(b, 1.8)), inks.ground);
    drawWindows(pen, b, inks, light);
  },
  greenhouse(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const curve = (x: number) =>
      Math.round(h * (0.52 + 0.48 * Math.sqrt(Math.max(0, 1 - ((2 * x + 1) / w - 1) ** 2))));
    const step = Math.max(4, u(b, 4));
    const bar = Math.round(h * 0.5);
    const bright = light.hovered || (b.project?.busy && blinks(light, 0));
    const glass = bright ? 1 : light.dark ? 0.5 : 0.62;
    for (let x = 0; x < w; x++) {
      const top = curve(x);
      pen.rect(x, 0, 1, top, inks.town);
      if (x === 0 || x === w - 1) continue;
      pen.tone(x, 2, 1, top - 3, inks.window, glass);
      const leaf = 2 + Math.round((Math.sin(x * 1.3 + (b.dice[3] ?? 0) * 9) + 1) * 1.4 * b.scale);
      pen.rect(x, 2, 1, Math.min(leaf, top - 4), inks.ground);
      if (x % step === Math.floor(step / 2)) pen.rect(x, 0, 1, top, inks.town);
    }
    pen.rect(0, bar, w, 1, inks.town);
    pen.rect(-1, 0, w + 2, 2, inks.town);
    const wide = u(b, 4);
    pen.rect((w - wide) / 2 - 1, 0, wide + 2, u(b, 6) + 1, inks.town);
    pen.rect((w - wide) / 2, 0, wide, u(b, 6), light.dark ? inks.window : inks.ground);
  },
  clock(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const roof = u(b, 6);
    const head = u(b, 11);
    const neck = h - roof - head;
    pen.rect(0, 0, w, h - roof, inks.town);
    pen.rect(-1, neck, w + 2, head, inks.town);
    pen.rect(-2, neck, w + 4, 1, inks.town);
    pen.rect(-2, h - roof, w + 4, 1, inks.town);
    for (let i = 0; i < roof; i++) {
      const inset = Math.round((i / roof) * (w / 2 + 1));
      pen.rect(-1 + inset, h - roof + i, w + 2 - 2 * inset, 1, inks.town);
    }
    pen.rect(Math.floor(w / 2), h - 1, 1, 3, inks.town);
    // It tells the right time.
    const r = Math.max(3, Math.min(Math.round(head / 2) - 1, Math.round(w / 2)));
    const cx = Math.floor(w / 2);
    const cy = neck + Math.round(head / 2);
    pen.disc(cx, cy, r, inks.window);
    const now = new Date();
    const hand = (turns: number, length: number) => {
      const angle = turns * Math.PI * 2;
      pen.line(cx, cy, cx + Math.sin(angle) * length, cy + Math.cos(angle) * length, inks.town);
    };
    hand(now.getMinutes() / 60, r - 1);
    hand(((now.getHours() % 12) + now.getMinutes() / 60) / 12, r * 0.55);
    if (r > 4) pen.rect(cx - 1, cy, 2, 2, inks.town);
    drawWindows(pen, b, inks, light);
    door(pen, b, (w - u(b, 2.6)) / 2, inks);
  },
  mill(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const cap = u(b, 4);
    const wall = h - cap;
    for (let up = 0; up < wall; up++) {
      const inset = Math.round((up / wall) * w * 0.2);
      pen.rect(inset, up, w - 2 * inset, 1, inks.town);
    }
    const top = Math.round(w * 0.2);
    for (let i = 0; i < cap; i++) {
      const inset = Math.round((i / cap) ** 2 * (w / 2 - top - 1));
      pen.rect(top - 1 + inset, wall + i, w - 2 * top + 2 - 2 * inset, 1, inks.town);
    }
    drawWindows(pen, b, inks, light);
    door(pen, b, (w - u(b, 2.6)) / 2, inks);
    const cx = Math.floor(w / 2);
    const long = u(b, 11);
    // From near, there are more dots to fill.
    const step = b.scale > 2.5 ? Math.min(0.07, 0.8 / long) : 0.07;
    const turn = light.time / 5200 + (b.dice[3] ?? 0) * 3;
    for (let i = 0; i < 4; i++) {
      const a = turn * Math.PI + (i * Math.PI) / 2 + 0.45;
      const [dx, dy] = [Math.cos(a), Math.sin(a)];
      pen.line(cx, wall, cx + dx * long, wall + dy * long, inks.town);
      // Cloth on one side of each arm.
      for (let n = 0.35; n <= 1; n += step) {
        for (let side = 1; side <= u(b, 1.6); side++) {
          const [px, py] = [cx + dx * long * n - dy * side, wall + dy * long * n + dx * side];
          pen.dot(px, py, side === 1 && Math.round(n * 14) % 3 === 0 ? inks.window : inks.town);
        }
      }
    }
    pen.rect(cx - 1, wall - 1, 2, 2, inks.window);
  },
  barn(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const [steep, flat] = gambrel(b);
    pen.rect(0, 0, w, h, inks.town);
    pen.rect(-2, h - 1, w + 4, 1, inks.town);
    // Two slopes: steep first, then almost flat, with an edge where they meet.
    for (let i = 0; i < steep; i++) {
      const inset = Math.round(-1 + (i / steep) * w * 0.15);
      pen.rect(inset, h + i, w - 2 * inset, 1, inks.town);
    }
    pen.rect(w * 0.15 - 2, h + steep - 1, w * 0.7 + 4, 1, inks.town);
    for (let i = 0; i < flat; i++) {
      const inset = Math.round(w * 0.15 + (i / flat) * w * 0.33);
      pen.rect(inset, h + steep + i, w - 2 * inset, 1, inks.town);
    }
    const peak = Math.floor(w / 2);
    pen.rect(peak, h + steep + flat, 1, u(b, 3), inks.town);
    pen.rect(peak - 1, h + steep + flat + u(b, 2), 4, 1, inks.town);
    const loft = u(b, 3);
    const lit = isLit(b, 50, b.dice[4] ?? 1, light);
    pen.rect((w - loft) / 2, h + 1, loft, loft, lit ? inks.window : inks.ground);
    const gate = u(b, 8);
    const high = Math.min(u(b, 7), h - 2);
    const at = Math.round((w - gate) / 2);
    pen.rect(at, 0, gate, high, inks.ground);
    pen.line(at, 0, at + gate - 1, high - 1, inks.town);
    pen.line(at + gate - 1, 0, at, high - 1, inks.town);
    pen.rect(at + Math.floor(gate / 2), 0, 1, high, inks.town);
  },
  dome(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const r = Math.floor(w * 0.52);
    const wall = h - r;
    pen.rect(1, 0, w - 2, wall, inks.town);
    pen.rect(-1, 0, w + 2, Math.max(1, u(b, 1.4)), inks.town);
    pen.rect(-2, wall - 1, w + 4, 2, inks.town);
    pen.rect(1, wall + 1, w - 2, 1, inks.ground);
    for (let i = 1; i < r; i++) {
      const half = Math.sqrt(r * r - i * i);
      pen.rect(w / 2 - half, wall + 1 + i, half * 2, 1, inks.town);
    }
    // The slit is open, and a telescope looks out of it.
    const lean = (b.dice[3] ?? 0) > 0.5 ? 1 : -1;
    const slit = Math.max(2, u(b, 2.6));
    const far = u(b, 4);
    for (let i = 0; i < u(b, 2.4); i++) {
      pen.line(
        w / 2 + lean * r * 0.2,
        wall + r * 0.5 + i,
        w / 2 + lean * (r * 0.72 + far * 0.7),
        wall + r * 0.85 + far * 0.8 + i,
        inks.town,
      );
    }
    for (let i = Math.round(r * 0.22); i < r * 0.92; i++) {
      const half = Math.sqrt(r * r - i * i);
      pen.rect(w / 2 + lean * half * 0.42 - slit / 2, wall + 1 + i, slit, 1, inks.window);
    }
    drawWindows(pen, b, inks, light);
    door(pen, b, (w - u(b, 2.6)) / 2, inks);
  },
  cinema(pen, b, inks, light) {
    const { width: w, height: h } = b;
    const canopy = u(b, 7);
    pen.rect(0, 0, w, h, inks.town);
    pen.rect(1, h, w - 2, 1, inks.town);
    pen.rect(w * 0.3, h + 1, w * 0.4, u(b, 1.5), inks.town);
    const sign = u(b, 3);
    const low = canopy + u(b, 5);
    const tall = h - low + u(b, 5);
    pen.rect(-1, low, sign + 1, tall, inks.town);
    const beat = Math.floor(light.time / 260);
    for (let i = 0; i * 2 < tall - 2; i++) {
      const on = light.dark || light.hovered ? (i + beat) % 3 !== 0 : (i + beat) % 3 === 0;
      if (on) pen.rect(0, low + tall - 2 - i * 2, sign - 1, 1, inks.window);
    }
    pen.rect(-2, canopy, w + 4, u(b, 3), inks.town);
    pen.rect(-1, canopy + 1, w + 2, Math.max(1, u(b, 3) - 2), inks.window);
    lettering(pen, b, 1, canopy + 1, w - 2, Math.max(1, u(b, 3) - 2), inks.town);
    for (let x = -1, i = 0; x < w + 2; x += 2, i++) {
      if ((i + beat) % 2 === 0) pen.dot(x, canopy - 1, inks.window);
    }
    const glass = u(b, 3);
    for (const at of [w * 0.2, w * 0.5 - glass / 2, w * 0.8 - glass]) {
      pen.rect(at, 0, glass, u(b, 5), light.dark || light.hovered ? inks.window : inks.ground);
    }
    drawWindows(pen, b, inks, light);
  },
  lot(pen, b, inks, light) {
    const { width: w } = b;
    const free = b.project?.lot === 'free';
    // Under the pointer the house on the board is standing there.
    if (free && light.hovered) return firstHouse(pen, b, inks);
    const post = u(b, 5);
    const board = free ? { w: u(b, 16), h: u(b, 13) } : { w: u(b, 13), h: u(b, 9) };
    const at = Math.round((w - board.w) / 2);
    pen.rect(at + 1, 0, u(b, 1), post, inks.town);
    pen.rect(at + board.w - 1 - u(b, 1), 0, u(b, 1), post, inks.town);
    pen.rect(at, post, board.w, board.h, inks.town);
    const glyph = free ? HOUSE_PLAN : ASKING;
    const wideGlyph = glyph[0]?.length ?? 0;
    const dot = Math.max(
      1,
      Math.min(Math.floor((board.h - 2) / glyph.length), Math.floor((board.w - 2) / wideGlyph)),
    );
    const wide = wideGlyph * dot;
    for (const [row, marks] of glyph.entries()) {
      for (const [column, mark] of [...marks].entries()) {
        if (mark !== '#') continue;
        const x = at + Math.round((board.w - wide) / 2) + column * dot;
        const up = post + Math.round((board.h + glyph.length * dot) / 2) - (row + 1) * dot;
        pen.rect(x, up, dot, dot, inks.window);
      }
    }
    // Survey stakes with a string between them.
    const stake = u(b, 6);
    for (const x of [0, w - 1]) {
      pen.rect(x, 0, 1, stake, inks.town);
      pen.rect(x === 0 ? 1 : w - 3, stake - 2, 2, 2, inks.window);
    }
    for (let x = 1; x < w - 1; x++) {
      if (x % 2) pen.dot(x, stake - 2 - Math.sin((x / w) * Math.PI) * 1.6, inks.town);
    }
    for (const n of [0.12, 0.2, 0.83]) pen.rect(w * n, 0, 1, 1 + Math.round(n * 2), inks.town);
  },
  trees(pen, b, inks) {
    const count = Math.max(1, Math.round(b.width / u(b, 8)));
    for (let i = 0; i < count; i++) {
      const size = 0.75 + (b.dice[i] ?? 0.5) * 0.6;
      const x = ((i + 0.5) * b.width) / count;
      if ((b.dice[(i + 3) % 8] ?? 0) > 0.6) poplar(pen, b, x, size, inks);
      else tree(pen, b, x, size, inks);
    }
  },
};

/** A free lot has the plan of a house on its board. A question mark hangs where a folder used to be. */
const HOUSE_PLAN = [
  '.....#.....',
  '...##.##...',
  '.##.....##.',
  '#.........#',
  '.#.......#.',
  '.#.###...#.',
  '.#.#.#...#.',
  '.#.#.#...#.',
  '.#########.',
];
const ASKING = ['.##.', '#..#', '..#.', '....', '..#.'];

/** What's drawn on the board of the free lot, built. */
function firstHouse(pen: Pen, b: Building, inks: TownInks) {
  const wide = u(b, 17);
  const left = Math.round((b.width - wide) / 2);
  const wall = Math.round(b.height * 0.52);
  const eaves = u(b, 1.6);
  const half = (wide - 1) / 2;
  pen.rect(left, 0, wide, wall, inks.town);
  for (let x = -eaves; x < wide + eaves; x++) {
    const share = Math.max(0, 1 - Math.abs(x - half) / (half + eaves));
    pen.rect(left + x, wall - 1, 1, 2 + Math.round((b.height - wall - 1) * share), inks.town);
  }
  pen.rect(left + wide * 0.72, wall, u(b, 2), Math.round((b.height - wall) * 0.85), inks.town);
  const door = u(b, 3.4);
  pen.rect(left + wide * 0.2, 0, door, u(b, 5.6), inks.window);
  const pane = u(b, 4.2) | 1;
  const x = left + Math.round(wide * 0.56);
  const up = Math.round(wall * 0.36);
  pen.rect(x, up, pane, pane, inks.window);
  pen.rect(x + (pane >> 1), up, 1, pane, inks.town);
  pen.rect(x, up + (pane >> 1), pane, 1, inks.town);
}

function tree(pen: Pen, b: Building, x: number, size: number, inks: TownInks) {
  const r = Math.max(2, Math.round(u(b, 3.6) * size));
  const trunk = Math.max(2, Math.round(u(b, 3) * size));
  pen.rect(x, 0, Math.max(1, u(b, 0.9)), trunk + r, inks.town);
  pen.disc(Math.round(x), trunk + r, r, inks.town);
  pen.disc(Math.round(x - r * 0.7), trunk + Math.round(r * 0.6), Math.max(1, Math.round(r * 0.6)), inks.town);
}
function poplar(pen: Pen, b: Building, x: number, size: number, inks: TownInks) {
  const h = Math.round(u(b, 14) * size);
  const half = Math.max(1.4, u(b, 2.4) * size);
  pen.rect(x, 0, 1, 3, inks.town);
  for (let up = 2; up < h; up++) {
    const at = (up - 2) / (h - 2);
    const w =
      half *
      Math.sin(Math.min(1, at * 1.9 + 0.12) * (Math.PI / 2)) *
      (at > 0.45 ? 1 - (at - 0.45) / 0.55 : 1);
    pen.rect(Math.round(x) - Math.round(w), up, Math.round(w) * 2 + 1, 1, inks.town);
  }
}
function lamp(pen: Pen, b: Building, x: number, inks: TownInks, light: Light) {
  const h = u(b, 9);
  pen.rect(x, 0, 1, h, inks.town);
  pen.rect(x - 1, h, 3, 1, inks.town);
  pen.rect(x - 1, h + 1, 3, 2, light.dark ? inks.window : inks.town);
  pen.rect(x - 1, h + 3, 3, 1, inks.town);
}

/** How a crane stands. In dots, from the building's left side and up from the ground. */
export interface CranePose {
  /** Where the mast comes into view. */
  foot: number;
  /** Where the arm is, and how far it reaches from the mast. */
  top: number;
  reach: number;
  /** Where the hook hangs, and how long its rope is. */
  hook: number;
  rope: number;
  /** How many times nearer than in the town. Its beams get thicker, and show how they're made. */
  zoom: number;
}
/** The mast's place, and which way the long arm points: over the building. */
export function mastOf(b: Building): { at: number; way: 1 | -1; thick: number } {
  const at = Math.round(b.width * ((b.dice[6] ?? 0) > 0.5 ? 0.74 : 0.26));
  return { at, way: at > b.width / 2 ? -1 : 1, thick: Math.max(2, u(b, 1.6)) };
}
/** Work in progress in the town: the hook goes back and forth over the roof. */
export function craneIn(b: Building, time: number): CranePose {
  const { at, way } = mastOf(b);
  const reach = b.width * 0.8 + u(b, 5);
  const travel = (Math.sin(time / 6000 + (b.dice[7] ?? 0) * 6) + 1) / 2;
  return {
    foot: Math.round(b.height * 0.6),
    top: topOf(b) + u(b, 9),
    reach,
    hook: at + way * (u(b, 5) + travel * (reach - u(b, 8))),
    rope: u(b, 3) + Math.round(((Math.sin(time / 4100) + 1) / 2) * u(b, 2)),
    zoom: 1,
  };
}
function crane(pen: Pen, b: Building, inks: TownInks, pose: CranePose) {
  const { at: mast, way, thick } = mastOf(b);
  const { foot, reach, hook, rope, zoom } = pose;
  const top = Math.round(pose.top);
  const n = (dots: number) => Math.max(1, Math.round(dots * zoom));
  const beam = Math.max(1, Math.round(zoom * 0.36));
  const near = zoom > 1.8;
  const every = n(3);
  pen.rect(mast, foot, beam, top - foot, inks.town);
  pen.rect(mast + thick + 1 - beam, foot, beam, top - foot, inks.town);
  for (let up = foot; up < top; up++) if (up % every === 0) pen.rect(mast, up, thick, beam, inks.town);
  if (near) {
    for (let up = foot - (foot % every), i = 0; up + every <= top; up += every, i++) {
      const [a, z] = i % 2 ? [mast, mast + thick] : [mast + thick, mast];
      pen.line(a, up, z, up + every, inks.town);
    }
  }
  const back = u(b, 6);
  const [from, to] = way < 0 ? [mast - reach, mast + thick + back] : [mast - back, mast + thick + reach];
  pen.rect(from, top, to - from, beam, inks.town);
  if (near) {
    // From near, the arm is made of two beams with a zigzag between them.
    const deep = n(1.3);
    const [start, end] = way < 0 ? [from + n(2), mast] : [mast + thick, to - n(2)];
    pen.rect(start, top + deep, end - start, beam, inks.town);
    for (let x = start, i = 0; x + deep <= end; x += deep, i++)
      pen.line(x, top + (i % 2 ? deep : 0), x + deep, top + (i % 2 ? 0 : deep), inks.town);
  }
  const middle = mast + thick / 2;
  pen.rect(mast - n(1), top - n(1), thick + n(3), n(3), inks.town);
  if (near) pen.rect(mast + (way < 0 ? 0 : thick - n(1)), top, n(1.2), n(1.2), inks.window);
  pen.rect(middle, top, beam, u(b, 4), inks.town);
  pen.line(middle, top + u(b, 4), way < 0 ? from + reach * 0.3 : to - reach * 0.3, top, inks.town);
  pen.line(middle, top + u(b, 4), way < 0 ? to : from, top, inks.town);
  pen.rect(way < 0 ? to - u(b, 3) : from, top - u(b, 2), u(b, 3), u(b, 2), inks.town);
  if (near) pen.rect(hook - n(1), top - beam, n(2), beam * 2, inks.town);
  pen.rect(hook, top - rope, 1, rope, inks.town);
  if (!near) return pen.rect(hook - 1, top - rope - 2, 3, 2, inks.window);
  // A block with a stripe, and the hook under it.
  const low = top - rope;
  pen.rect(hook - n(0.9), low - n(1.1), n(1.8), n(1.1), inks.town);
  pen.rect(hook - n(0.9), low - n(0.8), n(1.8), n(0.4), inks.window);
  pen.rect(hook - n(0.2), low - n(1.8), n(0.45), n(0.9), inks.town);
  pen.rect(hook - n(0.9), low - n(2.2), n(1.3), n(0.45), inks.town);
  pen.rect(hook - n(0.9), low - n(1.9), n(0.45), n(0.4), inks.town);
}
function flag(pen: Pen, b: Building, inks: TownInks, light: Light) {
  const x =
    b.shape === 'tank' || b.shape === 'greenhouse' ? Math.floor(b.width / 2) : Math.round(b.width * 0.3);
  const foot = b.shape === 'greenhouse' || b.shape === 'tank' ? b.height - 1 : b.height * 0.8;
  const top = topOf(b) + u(b, 6);
  pen.rect(x, foot, 1, top - foot, inks.town);
  const long = u(b, 6);
  const high = Math.max(3, u(b, 3));
  const wave = Math.floor(light.time / 380) % 2;
  for (let i = 1; i <= long; i++) {
    // Two halves that take turns being the lower one.
    const down = light.time !== 0 && (i > long / 2 ? 1 : 0) === wave ? 1 : 0;
    pen.rect(x + i, top - high - down, 1, high, inks.window);
  }
}

const gambrel = (b: Building) => [Math.round(b.width * 0.26), Math.round(b.width * 0.13)] as const;

/** Where the chimney stands, from the building's left side, and how high it reaches. */
export const chimneyOf = (b: Building) =>
  b.chimney ? { x: b.width - Math.max(4, Math.round(b.width / 4)), width: u(b, 1.7), top: topOf(b) } : null;

/** The highest dot of the building itself, roof included. */
export function topOf(b: Building): number {
  if (b.shape === 'gable') return b.height + Math.round(b.width / 3);
  if (b.shape === 'barn') return b.height + gambrel(b)[0] + gambrel(b)[1];
  return b.height;
}

export function drawBuilding(
  dots: Dots,
  b: Building,
  groundAt: number,
  inks: TownInks,
  time: number,
  rise: number,
  hovered: boolean,
  litShare: number,
) {
  if (rise <= 0) return;
  const light: Light = { time, hovered, share: litShare, dark: litShare > 0.3 };
  const sunk = Math.round((1 - rise) * (topOf(b) + (b.project?.today ? u(b, 14) : u(b, 8))));
  const whole = (pen: Pen) => {
    if (b.project?.today && !b.project.lot) crane(pen, b, inks, craneIn(b, light.time));
    if (b.project?.pinned && !b.project.lot) flag(pen, b, inks, light);
    besides(pen, b, inks, light);
    paints[b.shape](pen, b, inks, light);
  };
  if (hovered) {
    // A line of light around the building, one dot wide.
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [-1, -1],
      [1, -1],
    ] as const) {
      paints[b.shape](new Pen(dots, b.x + dx, groundAt + dy, sunk, inks.window), b, inks, light);
    }
  }
  whole(new Pen(dots, b.x, groundAt, sunk));
}

function besides(pen: Pen, b: Building, inks: TownInks, light: Light) {
  for (const { kind, x, size } of b.beside) {
    if (kind === 'lamp') lamp(pen, b, x, inks, light);
    else if (kind === 'poplar') poplar(pen, b, x, size, inks);
    else tree(pen, b, x, size, inks);
  }
}

/** The same building from nearer: all its parts grow. `x` is where its left side is seen. */
export function closer(b: Building, zoom: number, x = b.x): Building {
  if (zoom === 1 && x === b.x) return b;
  const times = (n: number) => Math.round(n * zoom);
  return {
    ...b,
    x: Math.round(x),
    seed: b.seed ?? b.x,
    width: times(b.width),
    height: times(b.height),
    scale: b.scale * zoom,
    pane: Math.max(1, times(b.pane)),
    windows: b.windows.map((w) => ({ ...w, x: times(w.x), y: times(w.y) })),
    beside: b.beside.map((thing) => ({ ...thing, x: thing.x * zoom })),
  };
}
/** Dots for a length that belongs to this building, like a door's. At least one. */
export const unitsOf = u;
/** Only its crane, for someone who moves it. */
export function drawCrane(dots: Dots, b: Building, groundAt: number, inks: TownInks, pose: CranePose) {
  crane(new Pen(dots, b.x, groundAt, 0), b, inks, pose);
}
/** Only the tree or the lamp next to it. */
export function drawBeside(dots: Dots, b: Building, groundAt: number, inks: TownInks, lit: number) {
  besides(new Pen(dots, b.x, groundAt, 0), b, inks, { time: 0, hovered: false, share: lit, dark: lit > 0.3 });
}
/** The way in, from the building's left side and up from the ground. A water tank has a hatch in its drum. */
export function doorOf(b: Building): { x: number; up: number; width: number; height: number } {
  const { width: w, height: h } = b;
  const middle = (width: number, height: number) => ({ x: (w - width) / 2, up: 0, width, height });
  switch (b.shape) {
    case 'gable':
      return { x: w * ((b.dice[3] ?? 0) > 0.5 ? 0.18 : 0.62), up: 0, width: u(b, 2.6), height: u(b, 5) };
    case 'tower':
      return middle(u(b, 3), u(b, 4));
    case 'shed':
      return { x: w * 0.68, up: 0, width: u(b, 2.6), height: u(b, 5) };
    case 'tank':
      return { ...middle(u(b, 3), u(b, 4)), up: h - u(b, 4) - u(b, 9) + u(b, 2) };
    case 'shop':
      return { x: w * 0.74, up: 0, width: u(b, 2.8), height: u(b, 6) };
    case 'greenhouse':
      return middle(u(b, 4), u(b, 6));
    case 'barn':
      return { ...middle(u(b, 8), Math.min(u(b, 7), h - 2)), x: Math.round((w - u(b, 8)) / 2) };
    case 'cinema':
      return middle(u(b, 3), u(b, 5));
    default:
      return middle(u(b, 2.6), u(b, 5));
  }
}

/** The parts of the first film that are drawn dot by dot: paper, roll, boxes, wires and the last move. */
import type { LayerFrame } from '../../../field';
import { type Dots, type Ink, mix, type Shape, seeded, threshold } from '../../../field/dots';
import { clamp, easeOut, lerp, type Point } from '../score';
import { lengthOf, type Net, type Rect } from './score';

export interface PaperInks {
  paper: Ink;
  line: Ink;
  grid: Ink;
  deep: Ink;
  back: Ink;
  heads: Ink[];
}
/** A dark dot you can see the desktop through. */
const SHADE: Ink = 0x66000000;
export const NOTHING: Ink = 0;

/** Lines to draft on. They come closer together as we step back, like everything on the paper. */
export function drawGrid(
  dots: Dots,
  close: number,
  anchor: Point,
  inks: PaperInks,
  printed: LayerFrame['printed'] | null,
) {
  const { width, height } = dots;
  const step = Math.max(8, Math.round(height / 22.5)) * close;
  const lines = (gap: number, every: number, share: number) => {
    const may = (x: number, y: number) => threshold(x, y) < share && !printed?.(x, y);
    for (let i = Math.ceil(-anchor.x / gap); anchor.x + i * gap < width; i++) {
      const x = Math.round(anchor.x + i * gap);
      for (let y = 0; y < height; y += every) if (may(x, y)) dots.set(x, y, inks.grid);
    }
    for (let i = Math.ceil(-anchor.y / gap); anchor.y + i * gap < height; i++) {
      const y = Math.round(anchor.y + i * gap);
      for (let x = 0; x < width; x += every) if (may(x, y)) dots.set(x, y, inks.grid);
    }
  };
  const fine = step / 4;
  if (fine > 7) lines(fine, 4, clamp((fine - 7) / 8));
  lines(step, 2, 1);
}

/**
 * The sheet up to the roll, the roll itself, and what's still the person's desktop.
 * The roll leans a little, because nobody rolls paper out perfectly straight.
 */
export function rollOut(dots: Dots, at: number, inks: PaperInks) {
  const { width, height, data } = dots;
  const radius = Math.max(8, Math.round(height * 0.052));
  const lean = width * 0.035 * clamp(1.02 - at / width);
  const shadow = Math.round(radius * 0.9);
  const middle = mix(inks.back, inks.paper, 0.42);
  const dark = mix(inks.paper, inks.deep, 0.7);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const x0 = Math.round(at + (0.5 - y / height) * lean);
    // The paper lifts off the desk just before the roll.
    for (let x = Math.max(0, x0 - radius - shadow); x < Math.min(width, x0 - radius); x++)
      if (threshold(x, y) < ((x - (x0 - radius - shadow)) / shadow) * 0.75) data[row + x] = inks.deep;
    for (let x = Math.max(0, x0 - radius); x <= Math.min(width - 1, x0 + radius); x++) {
      const u = (x - x0) / radius;
      // Light from the upper left on a round thing, in three flat inks.
      const light = Math.sqrt(Math.max(0, 1 - u * u)) * 0.72 - u * 0.62 + 0.16;
      const level = clamp(light) * 2;
      const [low, high, share] = level < 1 ? [dark, middle, level] : [middle, inks.back, level - 1];
      data[row + x] = Math.abs(u) > 1 - 1 / radius ? dark : threshold(x, y) < share ? high : low;
    }
    for (let x = Math.max(0, x0 + radius + 1); x < width; x++) {
      const away = (x - x0 - radius) / shadow;
      data[row + x] = away < 1 && threshold(x, y) < 1 - away ? SHADE : NOTHING;
    }
  }
}

/** A box of the blueprint: a strip with its kind's color, its name, some lines of code and two plugs. */
export function drawBox(
  dots: Dots,
  { x, y, width, height }: Rect,
  look: { open: number; typed: number; share?: number; seed: number; head: Ink; plugs: number },
  inks: PaperInks,
) {
  const { open, typed, share = 1, seed, head, plugs } = look;
  if (open <= 0 || share <= 0) return;
  // It unfolds sideways, then up and down.
  const w = Math.round(lerp(1, width, easeOut(open / 0.5)));
  const h = Math.round(lerp(1, height, easeOut((open - 0.3) / 0.7)));
  const left = Math.round(x - w / 2);
  const top = Math.round(y - h / 2);
  const pen = Math.max(1, Math.round(height / 34));
  const fill = (fx: number, fy: number, fw: number, fh: number, color: Ink) =>
    share < 1 ? dots.tone(fx, fy, fw, fh, color, share) : dots.rect(fx, fy, fw, fh, color);
  // Corners have a dot missing, so it doesn't look cut out with a knife.
  fill(left + pen, top, w - pen * 2, h, inks.line);
  fill(left, top + pen, w, h - pen * 2, inks.line);
  if (h < pen * 2 + 2) return;
  const strip = Math.max(2, Math.round(h * 0.26));
  fill(left + pen, top + pen, w - pen * 2, strip, head);
  fill(left + pen, top + strip + pen * 2, w - pen * 2, Math.max(0, h - strip - pen * 3), inks.paper);
  if (open >= 1 && share === 1) {
    const random = seeded(`box ${seed}`);
    const line = Math.max(1, Math.round(height / 22));
    const inset = Math.round(width * 0.11);
    if (strip > line * 3)
      dots.rect(
        left + inset,
        top + pen + (strip - line * 2) / 2,
        width * (0.3 + random() * 0.2) * clamp(typed * 3),
        line * 2,
        inks.paper,
      );
    const room = h - strip - pen * 3;
    const rows = Math.max(1, Math.min(3, Math.floor(room / (line * 3))));
    for (let i = 0; i < rows; i++) {
      const long = (width - inset * 2.4) * (0.45 + random() * 0.55);
      const shown = clamp(typed * rows - i);
      const step = i && random() > 0.4 ? inset : 0;
      dots.rect(
        left + inset + step,
        top + strip + pen * 2 + (room * (i + 0.5)) / rows - line / 2,
        (long - step) * shown,
        line,
        inks.grid,
      );
    }
  }
  if (plugs > 0) {
    const r = Math.max(1, Math.round(height / 17)) * plugs;
    for (const side of [left, left + w - 1]) dots.block({ x: side, y, w: r, h: r, round: 0 }, inks.line);
  }
}

/** A part of a line, from one way along it to another. */
export function drawPath(dots: Dots, path: Point[], from: number, to: number, pen: number, color: Ink) {
  let along = 0;
  const half = Math.floor(pen / 2);
  for (const [i, b] of path.entries()) {
    const a = path[i - 1];
    if (!a) continue;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    const start = clamp((from - along) / (span || 1));
    const end = clamp((to - along) / (span || 1));
    along += span;
    if (end <= start) continue;
    const [x0, x1] = [lerp(a.x, b.x, start), lerp(a.x, b.x, end)];
    const [y0, y1] = [lerp(a.y, b.y, start), lerp(a.y, b.y, end)];
    const left = Math.round(Math.min(x0, x1)) - half;
    const top = Math.round(Math.min(y0, y1)) - half;
    dots.rect(left, top, Math.round(Math.abs(x1 - x0)) + pen, Math.round(Math.abs(y1 - y0)) + pen, color);
  }
}
export function pointOn(path: Point[], along: number): Point {
  let left = along;
  for (const [i, b] of path.entries()) {
    const a = path[i - 1];
    if (!a) continue;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= span && span > 0) return { x: lerp(a.x, b.x, left / span), y: lerp(a.y, b.y, left / span) };
    left -= span;
  }
  return path.at(-1) ?? { x: 0, y: 0 };
}

/** The wires that are drawn by now. When the boxes let go, they pull back into them. */
export function drawNet(dots: Dots, net: Net, time: number, close: number, loose: number, inks: PaperInks) {
  const pen = Math.max(1, Math.round(close * 0.75));
  for (const wire of net.wires) {
    const t = clamp((time - wire.starts) / wire.lasts);
    if (t <= 0 || loose >= 1) continue;
    const long = lengthOf(wire.path);
    // The one from the edge of the desk is only a line. All others go from box to box.
    drawPath(dots, wire.path, long * loose, long * easeOut(t * 0.9 + t * t * 0.1), pen, inks.line);
  }
}

/** The cursor. On someone's own desktop it needs an edge, or it couldn't be seen on every picture. */
export function drawCursor(dots: Dots, shape: Shape, color: Ink, edge?: Ink) {
  if (edge !== undefined) dots.block({ ...shape, w: shape.w + 1, h: shape.h + 1 }, edge);
  dots.block(shape, color);
}

/** A little dust to both sides where something lands. */
export function drawDust(dots: Dots, x: number, ground: number, half: number, since: number, color: Ink) {
  const t = since / 380;
  if (t <= 0 || t >= 1) return;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const far = (3 + i * 2.1) * easeOut(t);
      const up = Math.sin(Math.PI * Math.min(1, t * 1.15)) * (6 - i * 0.7);
      if (threshold(i * 3, i * 5 + (side > 0 ? 2 : 0)) > t * 1.1 - 0.15)
        dots.set(x + side * (half + far), ground - 1 - up, color);
    }
  }
}

/**
 * The whole picture, drawn smaller into a part of the screen. The dots keep their size, so it's printed
 * anew every time, and what's around it is the desktop again. `gone` takes it away dot by dot.
 */
export function drawTogether(
  from: Uint32Array,
  dots: Dots,
  to: Rect,
  look: { corner: number; edge: Ink; edged: number; gone: number },
  /** The picture without anything that moves, and the row where its open sky ends. */
  sky: { still: Uint32Array; to: number },
  /** Lines in these inks are one dot wide, and would get holes where a dot is left out. */
  lines: Set<Ink>,
) {
  const { width, height, data } = dots;
  const { corner, edge, edged, gone } = look;
  const x0 = Math.round(to.x);
  const y0 = Math.round(to.y);
  const x1 = Math.round(to.x + to.width);
  const y1 = Math.round(to.y + to.height);
  const across = new Int32Array(width);
  for (let x = Math.max(0, x0); x < Math.min(width, x1); x++)
    across[x] = Math.min(width - 1, Math.floor(((x + 0.5 - to.x) / to.width) * width));
  const line = Math.round(edged);
  const open = sky.still.length === from.length ? sky.to * width : 0;
  data.fill(NOTHING);
  for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
    const row = y * width;
    const source =
      Math.min(height - 1, Math.max(0, Math.floor(((y + 0.5 - to.y) / to.height) * height))) * width;
    const middle = Math.floor(source / width);
    const nextRow = Math.floor(((y + 1.5 - to.y) / to.height) * height);
    const skipsY = nextRow - middle > 1 && nextRow < height;
    // The nearest row with the same part of the pattern in it.
    const fresh = Math.max(y & 7, middle + (((y - middle + 4) & 7) - 4)) * width;
    const near = Math.min(y - y0, y1 - 1 - y);
    // Round corners, like the window it's going to be.
    const cut =
      near < corner
        ? Math.round(corner - Math.sqrt(Math.max(0, corner ** 2 - (corner - near - 0.5) ** 2)))
        : 0;
    const a = Math.max(0, x0 + cut);
    const b = Math.min(width, x1 - cut);
    for (let x = a; x < b; x++) {
      if (gone > 0 && threshold(x, y) < gone) continue;
      const rim = near < line || x - x0 - cut < line || x1 - cut - 1 - x < line;
      const at = source + Math.max(0, across[x] ?? 0);
      let dot = from[at] ?? 0;
      if (lines.size > 0 && !lines.has(dot)) {
        // The dot beside it or below it may be the one that has no place in the smaller picture.
        const [right, below] = [from[at + 1] ?? 0, from[at + width] ?? 0];
        const skipsX = (across[x + 1] ?? 0) - (across[x] ?? 0) > 1;
        if (skipsX && lines.has(right)) dot = right;
        else if (skipsY && lines.has(below)) dot = below;
      }
      // A pattern that's drawn smaller gets stripes. The sky's repeats every eight dots, so it's laid anew.
      if (at < open && dot === sky.still[at]) dot = sky.still[fresh + (x & 7)] ?? dot;
      data[row + x] = rim ? edge : dot;
    }
  }
}

/** Small helpers for drawing on the dot grid: a picture where every dot is one flat ink. */

export type Ink = number;

/** `#RRGGBB` as the little-endian ABGR number ImageData wants. */
export function ink(hex: string): Ink {
  const n = Number.parseInt(hex.slice(1), 16);
  return (0xff000000 | ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
}

/** A flat ink between two others. `share` is how much of the second one goes in. */
export function mix(a: Ink, b: Ink, share: number): Ink {
  const part = (shift: number) => {
    const from = (a >>> shift) & 0xff;
    return Math.round(from + (((b >>> shift) & 0xff) - from) * share) << shift;
  };
  return (0xff000000 | part(16) | part(8) | part(0)) >>> 0;
}

/** 8x8 ordered dither pattern, 0 to 1. The same trick old printers and handhelds used. */
export const BAYER = (() => {
  const base = [0, 2, 3, 1];
  const out = new Float32Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let bit = 0; bit < 3; bit++) {
        const qx = (x >> bit) & 1;
        const qy = (y >> bit) & 1;
        v += (base[qy * 2 + qx] ?? 0) * 4 ** (2 - bit);
      }
      out[y * 8 + x] = (v + 0.5) / 64;
    }
  }
  return out;
})();
export const threshold = (x: number, y: number): number => BAYER[(y & 7) * 8 + (x & 7)] ?? 0;

/** The same seed always gives the same numbers. */
export function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/** A middle, half a width, half a height, and how round it is. In dots. */
export interface Shape {
  x: number;
  y: number;
  w: number;
  h: number;
  round: number;
}

export class Dots {
  readonly data: Uint32Array<ArrayBuffer>;
  constructor(
    readonly width: number,
    readonly height: number,
    readonly image: ImageData = new ImageData(width, height),
  ) {
    this.data = new Uint32Array(image.data.buffer as ArrayBuffer);
  }
  set(x: number, y: number, color: Ink) {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px >= 0 && py >= 0 && px < this.width && py < this.height) this.data[py * this.width + px] = color;
  }
  rect(x: number, y: number, w: number, h: number, color: Ink) {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let row = y0; row < y1; row++)
      this.data.fill(color, row * this.width + x0, row * this.width + Math.max(x0, x1));
  }
  /** Fills with a pattern: `share` of the dots get the color. */
  tone(x: number, y: number, w: number, h: number, color: Ink, share: number) {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let row = y0; row < y1; row++) {
      for (let col = x0; col < x1; col++) {
        if (threshold(col, row) < share) this.data[row * this.width + col] = color;
      }
    }
  }
  /** A round disc whose middle sits on a dot, so it never gets flat sides. */
  disc(cx: number, cy: number, r: number, color: Ink) {
    const x = Math.round(cx);
    const y = Math.round(cy);
    const reach = Math.floor(r);
    for (let dy = -reach; dy <= reach; dy++) {
      const half = Math.floor(Math.sqrt(Math.max(0, (r + 0.35) ** 2 - dy * dy)));
      this.rect(x - half, y + dy, half * 2 + 1, 1, color);
    }
  }
  /**
   * A block that can turn into a disc: `round` goes from 0 to 1. Sizes are from the middle outwards.
   * `may` decides dot by dot.
   */
  block(
    { x, y, w, h, round }: Shape,
    color: Ink,
    may: (x: number, y: number, index: number) => boolean = () => true,
  ) {
    const corner = Math.min(w, h) * round;
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let dy = -Math.floor(h); dy <= h; dy++) {
      const over = Math.max(0, Math.abs(dy) - (h - corner));
      const half = Math.floor(w - corner + Math.sqrt(Math.max(0, (corner + 0.35) ** 2 - over * over)));
      const row = cy + dy;
      if (row < 0 || row >= this.height) continue;
      for (let col = Math.max(0, cx - half); col <= Math.min(this.width - 1, cx + half); col++) {
        const index = row * this.width + col;
        if (may(col, row, index)) this.data[index] = color;
      }
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, color: Ink) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++)
      this.set(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, color);
  }
}

/** A small drawing made once and stamped many times. Dots left at 0 are see-through. */
export class Stamp {
  readonly data: Uint32Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint32Array(width * height);
  }
  set(x: number, y: number, color: Ink) {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.data[y * this.width + x] = color;
  }
  /**
   * Stamps it with its top left corner on a dot. It goes behind the dots marked in `front`.
   * `share` prints only some of its dots.
   */
  draw(dots: Dots, left: number, top: number, front?: Uint8Array, share = 1) {
    const x0 = Math.round(left);
    const y0 = Math.round(top);
    const from = Math.max(0, -x0);
    const to = Math.min(this.width, dots.width - x0);
    for (let y = Math.max(0, -y0); y < this.height && y + y0 < dots.height; y++) {
      const row = y * this.width;
      const out = (y + y0) * dots.width + x0;
      for (let x = from; x < to; x++) {
        const color = this.data[row + x];
        if (color && !front?.[out + x] && threshold(x, y) < share) dots.data[out + x] = color;
      }
    }
  }
}

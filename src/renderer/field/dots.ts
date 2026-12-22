/** Small helpers for drawing on the dot grid: a picture where every dot is one flat ink. */

export type Ink = number;

/** `#RRGGBB` as the little-endian ABGR number ImageData wants. */
export function ink(hex: string): Ink {
  const n = Number.parseInt(hex.slice(1), 16);
  return (0xff000000 | ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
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
  disc(cx: number, cy: number, r: number, color: Ink) {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.sqrt(Math.max(0, r * r - dy * dy));
      this.rect(cx - half, cy + dy, half * 2, 1, color);
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, color: Ink) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++)
      this.set(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, color);
  }
}

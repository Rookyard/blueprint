/**
 * The picture beside the installer's words: the town at night, printed in flat inks and dots like the
 * app's own opening. Drawn here, so it always matches the themes. Windows wants a 164 by 314 bitmap.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { themes } from '../src/renderer/styles/themes';

const WIDTH = 164;
const HEIGHT = 314;
const HORIZON = 262;
type Ink = string;
/** Which dots of a 4 by 4 patch are printed first. */
const DOTS = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export function drawInstallerArt(file: string): string {
  const { sky, colors } = themes.night;
  const picture: Ink[] = new Array(WIDTH * HEIGHT).fill(sky.ground);
  const put = (x: number, y: number, ink: Ink) => {
    if (x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT) picture[Math.floor(y) * WIDTH + Math.floor(x)] = ink;
  };
  const box = (x: number, y: number, w: number, h: number, ink: Ink) => {
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) put(x + i, y + j, ink);
  };

  // The sky: each ink gives way to the next through chunky dots, two pixels wide.
  for (let y = 0; y < HORIZON; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const at = (Math.floor(y / 2) / (HORIZON / 2)) * (sky.bands.length - 1);
      const share = DOTS[(Math.floor(y / 2) % 4) * 4 + (Math.floor(x / 2) % 4)] ?? 0;
      const step = Math.min(sky.bands.length - 1, Math.floor(at) + (at % 1 > (share + 0.5) / 16 ? 1 : 0));
      put(x, y, sky.bands[step] ?? sky.ground);
    }
  }
  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 34; i++) {
    const [x, y] = [Math.floor(random() * 80) * 2, Math.floor(random() * 88) * 2];
    box(x, y, 2, 2, i % 3 === 0 && sky.star ? sky.star : colors.line2);
  }
  // The moon, with a bite of shade made of dots.
  for (let x = -24; x <= 24; x++) {
    for (let y = -24; y <= 24; y++) {
      if (Math.hypot(x, y) > 23) continue;
      const shade =
        Math.hypot(x + 9, y - 7) > 27 && Math.floor(x / 2 + 40) % 2 === Math.floor(y / 2 + 40) % 2;
      put(116 + x, 78 + y, shade ? (sky.bands.at(-1) ?? sky.sun) : sky.sun);
    }
  }

  // The town. Each house: where, how wide, how tall, and its roof.
  const houses: Array<[number, number, number, 'flat' | 'point' | 'tank']> = [
    [6, 26, 48, 'flat'],
    [36, 22, 78, 'point'],
    [62, 34, 36, 'flat'],
    [100, 20, 96, 'tank'],
    [124, 34, 56, 'flat'],
  ];
  const tops: Array<[number, number]> = [];
  for (const [x, w, h, roof] of houses) {
    const top = HORIZON - h;
    box(x, top, w, h + 4, sky.town);
    if (roof === 'point') for (let i = 0; i < w / 2; i++) box(x + i, top - i, w - i * 2, 1, sky.town);
    if (roof === 'tank') {
      box(x + 4, top - 14, 12, 9, sky.town);
      box(x + 5, top - 5, 1, 5, sky.town);
      box(x + 14, top - 5, 1, 5, sky.town);
    }
    tops.push([x + w / 2, top - (roof === 'point' ? w / 2 : roof === 'tank' ? 14 : 0)]);
    for (let wy = top + 8; wy < HORIZON - 8; wy += 10) {
      for (let wx = x + 5; wx < x + w - 5; wx += 7) {
        box(wx, wy, 3, 5, random() < 0.27 ? sky.window : colors.panel3);
      }
    }
  }
  // Wires from roof to roof, hanging a little.
  for (let i = 0; i + 1 < tops.length; i++) {
    const [ax, ay] = tops[i] ?? [0, 0];
    const [bx, by] = tops[i + 1] ?? [0, 0];
    for (let t = 0; t <= 1; t += 0.004) {
      put(ax + (bx - ax) * t, ay + (by - ay) * t + Math.sin(t * Math.PI) * 9, colors.frameInk2);
    }
    box(ax - 1, ay - 2, 3, 3, colors.frameInk2);
  }
  // The mark: two boxes and the wire between them.
  const mark = (x: number, y: number, w: number, h: number) =>
    box(14 + x * 1.5, 14 + y * 1.5, w * 1.5, h * 1.5, colors.frameInk);
  mark(2, 2, 6, 6);
  mark(4, 8, 2, 8);
  mark(4, 14, 8, 2);
  mark(10, 10, 12, 2);
  mark(10, 20, 12, 2);
  mark(10, 10, 2, 12);
  mark(20, 10, 2, 12);

  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bitmap(picture));
  return file;
}

/** A plain 24-bit bitmap, the only kind the installer reads. Rows go from the bottom up. */
function bitmap(picture: Ink[]): Buffer {
  const row = Math.ceil((WIDTH * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * HEIGHT);
  out.write('BM');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(WIDTH, 18);
  out.writeInt32LE(HEIGHT, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * HEIGHT, 34);
  picture.forEach((ink, index) => {
    const x = index % WIDTH;
    const y = HEIGHT - 1 - Math.floor(index / WIDTH);
    const n = Number.parseInt(ink.slice(1), 16);
    out.writeUIntLE(n, 54 + y * row + x * 3, 3);
  });
  return out;
}

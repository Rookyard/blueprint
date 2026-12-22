/**
 * Draws the app icon from the mark in src/renderer/app/mark.ts:
 *
 *   node scripts/icon.mjs            writes icon.svg, icon.png (1024), icon.ico and icon.icns to resources/icons
 *
 * Needs Node 22.18 or newer, which reads the TypeScript file as it is.
 *
 * The big sizes carry the dot-art sky. The small ones are drawn for their own pixels, because a
 * shrunken big icon turns to mud at 16. No image library: every size is made of whole pixels.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { MARK, SMALL_MARK } from '../src/renderer/app/mark.ts';

const INK = {
  sky: ['#0C3B78', '#1257B8', '#4E9FD8', '#A9D5EF'],
  ground: '#0F2F47',
  line: '#FFFFFF',
  cursor: '#FFD54A',
};

/** Inside a tile of 16 pixels there's room for a mark of 9 by 12. */
const TINY_MARK = {
  cursor: [4, 2, 4, 4],
  lines: [
    [5, 6, 2, 8],
    [7, 8, 6, 2],
    [11, 10, 2, 2],
    [7, 12, 6, 2],
  ],
};
/** `unit` is how many pixels one unit of the mark takes, `dot` how many a dot of the sky takes. */
const SIZES = {
  16: { mark: TINY_MARK, at: [0, 0], unit: 1, dot: 1, round: 3, floor: 14 },
  24: { mark: SMALL_MARK, at: [4, 4], unit: 1, dot: 1, round: 5, floor: 20 },
  32: { mark: MARK, at: [4, 3], unit: 1, dot: 1, round: 6, floor: 26 },
  48: { mark: SMALL_MARK, at: [9, 7], unit: 2, dot: 1, round: 10, floor: 39 },
  64: { mark: MARK, at: [8, 5], unit: 2, dot: 2, round: 13, floor: 51 },
  128: { mark: MARK, at: [16, 10], unit: 4, dot: 2, round: 26, floor: 102 },
  256: { mark: MARK, at: [44, 34], unit: 7, dot: 4, round: 54, floor: 195 },
  1024: { mark: MARK, at: [176, 136], unit: 28, dot: 16, round: 216, floor: 780 },
};

/**
 * On a Mac an icon is a smaller tile with room around it, so ours lines up with the others in the Dock:
 * 824 of 1024 pixels. `tile` is drawn like the sizes above and put in the middle.
 */
const MAC_SIZES = {
  16: { tile: 14, mark: TINY_MARK, at: [-1, -1], unit: 1, dot: 1, round: 3, floor: 12 },
  32: { tile: 28, mark: SMALL_MARK, at: [7, 6], unit: 1, dot: 1, round: 6, floor: 23 },
  64: { tile: 52, mark: SMALL_MARK, at: [10, 8], unit: 2, dot: 2, round: 12, floor: 42 },
  128: { tile: 104, mark: MARK, at: [16, 13], unit: 3, dot: 2, round: 23, floor: 80 },
  256: { tile: 208, mark: MARK, at: [32, 26], unit: 6, dot: 4, round: 47, floor: 160 },
  512: { tile: 412, mark: MARK, at: [62, 48], unit: 12, dot: 8, round: 93, floor: 320 },
  1024: { tile: 824, mark: MARK, at: [136, 112], unit: 23, dot: 16, round: 186, floor: 640 },
};

const bayer = (x, y) => {
  let v = 0;
  for (let bit = 0; bit < 3; bit++) {
    const qx = (x >> bit) & 1;
    const qy = (y >> bit) & 1;
    v += [0, 2, 3, 1][qy * 2 + qx] * 4 ** (2 - bit);
  }
  return (v + 0.5) / 64;
};

/** Which ink a pixel gets, before the corners are cut. */
function inkAt(size, x, y, sizes = SIZES) {
  const { mark, at, unit, dot, floor } = sizes[size];
  const inside = ([rx, ry, rw, rh]) => {
    const px = (x - at[0]) / unit;
    const py = (y - at[1]) / unit;
    return px >= rx && px < rx + rw && py >= ry && py < ry + rh;
  };
  if (inside(mark.cursor)) return INK.cursor;
  if (mark.lines.some(inside)) return INK.line;
  const dx = Math.floor(x / dot);
  const dy = Math.floor(y / dot);
  if (y >= floor) return INK.ground;
  // Under 48 pixels dots would only be noise, so the sky is flat bands.
  const t = (y / floor) * (INK.sky.length - 1);
  if (size < 48) return INK.sky[Math.min(2, Math.floor(t * 0.86))];
  const band = Math.min(INK.sky.length - 2, Math.floor(t));
  const share = Math.max(0, (t - band - 0.25) / 0.75);
  return INK.sky[bayer(dx, dy) < share ? band + 1 : band];
}

/** How much of a pixel is inside the rounded square. */
function cover(size, x, y, r = SIZES[size].round) {
  const cx = Math.max(r, Math.min(size - r, x + 0.5));
  const cy = Math.max(r, Math.min(size - r, y + 0.5));
  if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < r - 1) return 1;
  let hits = 0;
  for (let i = 0; i < 64; i++) {
    const px = x + ((i % 8) + 0.5) / 8;
    const py = y + (Math.floor(i / 8) + 0.5) / 8;
    const nx = Math.max(r, Math.min(size - r, px));
    const ny = Math.max(r, Math.min(size - r, py));
    if (Math.hypot(px - nx, py - ny) <= r) hits++;
  }
  return hits / 64;
}
function pixels(size) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = Number.parseInt(inkAt(size, x, y).slice(1), 16);
      out.set([n >> 16, (n >> 8) & 255, n & 255, Math.round(cover(size, x, y) * 255)], (y * size + x) * 4);
    }
  }
  return out;
}

/** The tile in the middle of nothing. */
function macPixels(size) {
  const { tile, round } = MAC_SIZES[size];
  const edge = (size - tile) / 2;
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < tile; y++) {
    for (let x = 0; x < tile; x++) {
      const n = Number.parseInt(inkAt(size, x, y, MAC_SIZES).slice(1), 16);
      const alpha = Math.round(cover(tile, x, y, round) * 255);
      out.set([n >> 16, (n >> 8) & 255, n & 255, alpha], ((y + edge) * size + x + edge) * 4);
    }
  }
  return out;
}

const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(size, data = pixels(size)) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) data.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, body) => {
    const named = Buffer.concat([Buffer.from(type), body]);
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    named.copy(out, 4);
    out.writeUInt32BE(crc(named), body.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
/** The older format Windows reads everywhere: a bitmap, bottom row first, then a one-bit mask. */
function bitmap(size) {
  const data = pixels(size);
  const maskRow = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  out.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = 40 + ((size - 1 - y) * size + x) * 4;
      out.set([data[from + 2], data[from + 1], data[from], data[from + 3]], to);
      if (data[from + 3] === 0)
        out[40 + size * size * 4 + (size - 1 - y) * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}
function ico(sizes) {
  const images = sizes.map((size) => (size === 256 ? png(size) : bitmap(size)));
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let at = head.length;
  for (const [i, image] of images.entries()) {
    const entry = 6 + i * 16;
    head.set([sizes[i] & 255, sizes[i] & 255, 0, 0], entry);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(image.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += image.length;
  }
  return Buffer.concat([head, ...images]);
}
/** What a Mac reads: named blocks, big sizes as PNG and the two smallest as plain color planes. */
function icns() {
  const block = (name, body) => {
    const head = Buffer.alloc(8);
    head.write(name, 0, 'latin1');
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
  };
  /** Each plane goes in runs of up to 128 bytes: how many, less one, then the bytes themselves. */
  const planes = (size) => {
    const data = macPixels(size);
    const parts = [Buffer.from('ARGB')];
    for (const channel of [3, 0, 1, 2]) {
      const plane = Buffer.from(Array.from({ length: size * size }, (_, i) => data[i * 4 + channel]));
      for (let at = 0; at < plane.length; at += 128) {
        const run = plane.subarray(at, at + 128);
        parts.push(Buffer.from([run.length - 1]), run);
      }
    }
    return Buffer.concat(parts);
  };
  const picture = (size) => png(size, macPixels(size));
  return block(
    'icns',
    Buffer.concat([
      block('ic04', planes(16)),
      block('ic05', planes(32)),
      block('ic07', picture(128)),
      block('ic08', picture(256)),
      block('ic09', picture(512)),
      block('ic10', picture(1024)),
      // The same sizes in points, for sharp screens.
      block('ic11', picture(32)),
      block('ic12', picture(64)),
      block('ic13', picture(256)),
      block('ic14', picture(512)),
    ]),
  );
}
/** The same picture as the 1024 one, as shapes: one path for each ink. */
function svg() {
  const size = 1024;
  const { mark, at, unit, dot, round } = SIZES[size];
  const paths = new Map();
  for (let y = 0; y < size; y += dot) {
    for (let x = 0; x < size; ) {
      const color = skyAt(size, x, y);
      const from = x;
      while (x < size && skyAt(size, x, y) === color) x += dot;
      paths.set(color, `${paths.get(color) ?? ''}M${from} ${y}h${x - from}v${dot}H${from}z`);
    }
  }
  const rect = ([x, y, w, h], color) =>
    `<rect x="${at[0] + x * unit}" y="${at[1] + y * unit}" width="${w * unit}" height="${h * unit}" fill="${color}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
<clipPath id="tile"><rect width="${size}" height="${size}" rx="${round}"/></clipPath>
<g clip-path="url(#tile)" shape-rendering="crispEdges">
${[...paths].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join('\n')}
${mark.lines.map((r) => rect(r, INK.line)).join('\n')}
${rect(mark.cursor, INK.cursor)}
</g>
</svg>
`;
}
function skyAt(size, x, y) {
  const { mark, ...rest } = SIZES[size];
  SIZES[size] = { ...rest, mark: { ...mark, cursor: [0, 0, 0, 0], lines: [] } };
  const color = inkAt(size, x, y);
  SIZES[size] = { ...rest, mark };
  return color;
}

const out = path.resolve(import.meta.dirname, '../resources/icons');
await mkdir(out, { recursive: true });
await writeFile(path.join(out, 'icon.svg'), svg());
await writeFile(path.join(out, 'icon.png'), png(1024));
await writeFile(path.join(out, 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256]));
await writeFile(path.join(out, 'icon.icns'), icns());
if (process.argv.includes('--sizes')) {
  const folder = path.resolve(import.meta.dirname, '../shots/icon');
  await mkdir(folder, { recursive: true });
  for (const size of Object.keys(SIZES)) await writeFile(path.join(folder, `${size}.png`), png(Number(size)));
  for (const size of Object.keys(MAC_SIZES))
    await writeFile(path.join(folder, `mac-${size}.png`), png(Number(size), macPixels(Number(size))));
}
console.log(`Wrote icon.svg, icon.png, icon.ico and icon.icns to ${out}`);

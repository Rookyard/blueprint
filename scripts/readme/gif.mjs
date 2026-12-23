/**
 * Pictures of the app into a GIF. Our art is flat, so one list of colors is enough for all of it, and a
 * frame only holds the dots that changed since the one before.
 */
import { writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import gifenc from 'gifenc';

const { GIFEncoder, quantize, applyPalette } = gifenc;

/** The dots of a PNG as Chromium writes them: 8 bits, with or without a see-through part, not interlaced. */
export function readPng(file) {
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const deep = { 2: 3, 6: 4 }[file[25]];
  if (file[24] !== 8 || !deep || file[28] !== 0) throw new Error('This kind of PNG is new to us.');
  const parts = [];
  for (let at = 8; at < file.length; ) {
    const long = file.readUInt32BE(at);
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + long));
    at += long + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = width * deep;
  const plain = new Uint8Array(line * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    const from = y * (line + 1) + 1;
    const to = y * line;
    for (let i = 0; i < line; i++) {
      const left = i >= deep ? plain[to + i - deep] : 0;
      const up = y ? plain[to + i - line] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = i >= deep && y ? plain[to + i - line - deep] : 0;
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      plain[to + i] = raw[from + i] + guess;
    }
  }
  const data = new Uint32Array(width * height);
  for (let i = 0, at = 0; i < data.length; i++, at += deep)
    data[i] = 0xff000000 | (plain[at + 2] << 16) | (plain[at + 1] << 8) | plain[at];
  return { width, height, data };
}

/**
 * `frames` are `{ data, ms }` of the same size. Ones that look like the one before only make it stay longer.
 * `close`: how many frames the end takes to turn into the beginning, dot by dot, so the loop has no jump.
 */
export async function writeGif(file, { width, height, frames, close = 0, dot = 4 }) {
  const all = [];
  for (const { data, ms } of frames) {
    const last = all.at(-1);
    if (last && same(last.data, data)) last.ms += ms;
    else all.push({ data, ms });
  }
  const [first, end] = [all[0], all.at(-1)];
  for (let n = 1; n < close; n++) {
    const data = Uint32Array.from(end.data, (color, i) => {
      const [x, y] = [Math.floor((i % width) / dot), Math.floor(Math.floor(i / width) / dot)];
      return bayer(x, y) < n / close ? first.data[i] : color;
    });
    all.push({ data, ms: 40 });
  }

  const palette = colorsOf(all);
  const clear = palette.length;
  const table = [...palette, [0, 0, 0]];
  const gif = GIFEncoder();
  const known = new Map();
  let shown = null;
  let owed = 0;
  for (const { data, ms } of all) {
    const index = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const color = data[i];
      if (shown && shown[i] === color) {
        index[i] = clear;
        continue;
      }
      let place = known.get(color);
      if (place === undefined) {
        place = applyPalette(new Uint8Array(Uint32Array.of(color).buffer), palette)[0];
        known.set(color, place);
      }
      index[i] = place;
    }
    // GIF counts in hundredths of a second. What gets lost in rounding is made up for later.
    const exact = ms + owed;
    const delay = Math.max(20, Math.round(exact / 10) * 10);
    owed = exact - delay;
    gif.writeFrame(index, width, height, {
      ...(shown ? {} : { palette: table, repeat: 0 }),
      delay,
      transparent: shown !== null,
      transparentIndex: clear,
      dispose: 1,
    });
    shown = data;
  }
  gif.finish();
  const bytes = gif.bytes();
  await writeFile(file, bytes);
  const seconds = all.reduce((sum, frame) => sum + frame.ms, 0) / 1000;
  console.log(
    `${file}  ${all.length} frames, ${seconds.toFixed(1)} s, ${(bytes.length / 1e6).toFixed(2)} MB`,
  );
}

const same = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
/** Colors that are there a lot stay exactly as they are. The soft edges of letters share the rest. */
function colorsOf(frames) {
  const counts = new Map();
  for (let f = 0; f < frames.length; f += Math.max(1, Math.floor(frames.length / 24)))
    for (const color of frames[f].data) counts.set(color, (counts.get(color) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]).map(([color]) => color);
  const exact = sorted.slice(0, 96);
  const rest = sorted.slice(96);
  const parts = (color) => [color & 255, (color >> 8) & 255, (color >> 16) & 255];
  const soft = rest.length
    ? quantize(new Uint8Array(Uint32Array.from(rest).buffer), 159, { format: 'rgb565' })
    : [];
  return [...exact.map(parts), ...soft];
}
const FOUR = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer = (x, y) => ((FOUR[(y & 3) * 4 + (x & 3)] ?? 0) + 0.5) / 16;

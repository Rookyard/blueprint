/**
 * Draws a plain app icon while `resources/icons/icon.ico` doesn't exist, so an installer can be built.
 * Does nothing once the real one is there.
 */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
if (!existsSync(path.join(root, 'resources/icons/icon.ico'))) {
  const folder = path.join(root, 'out/stand-in');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256]));
  console.log('Made a stand-in icon: resources/icons/icon.ico is missing.');
}

/** Two boxes and a wire on a 24 by 24 grid. */
function color(x, y) {
  const inside = (l, t, r, b) => x >= l && x < r && y >= t && y < b;
  const corner = Math.min(x, 24 - x) + Math.min(y, 24 - y) < 2.2;
  if (corner) return [0, 0, 0, 0];
  const ink = [255, 248, 230, 255];
  if (inside(5, 5, 9.5, 9.5)) return ink;
  if (inside(6.5, 9.5, 8, 17)) return ink;
  if (inside(6.5, 15.5, 12, 17)) return ink;
  if (inside(11.5, 11, 19, 19) && !inside(13.5, 13, 17, 17)) return ink;
  return [18, 87, 184, 255];
}
function png(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    rows.push(0);
    for (let x = 0; x < size; x++) rows.push(...color(((x + 0.5) / size) * 24, ((y + 0.5) / size) * 24));
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function ico(sizes) {
  const images = sizes.map(png);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    head.set([size % 256, size % 256, 0, 0, 1, 0, 32, 0], at);
    head.writeUInt32LE(images[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

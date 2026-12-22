/**
 * Draws the pictures of the README from the app's own parts: its inks, its sky and town, its icons and
 * its typeface. So when the look changes, run this again:
 *
 *   npm run readme:pictures                 all of them, in docs/pictures
 *   npm run readme:pictures -- hero parts   only these
 *
 * GitHub shows an SVG as a picture and nothing more: no scripts, no fonts or images from elsewhere. So
 * letters are outlines, dots are lines, and what moves is CSS inside the file, for people who like motion.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runnerImport } from 'vite';

const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(root, 'docs/pictures');
const { module } = await runnerImport(path.join(import.meta.dirname, 'draw/index.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const wanted = process.argv.slice(2);
await mkdir(out, { recursive: true });
for (const [name, draw] of Object.entries(module.pictures)) {
  if (wanted.length > 0 && !wanted.includes(name)) continue;
  for (const time of ['day', 'night']) {
    const svg = draw(module.themes[time]);
    const file = path.join(out, `${name}-${time}.svg`);
    await writeFile(file, svg);
    console.log(`${path.relative(root, file)}  ${Math.ceil(svg.length / 1024)} KB`);
  }
}

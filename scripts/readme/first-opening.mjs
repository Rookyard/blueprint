/**
 * Records the film of the very first start on a made-up desk, picture by picture on a clock of our own:
 *
 *   node scripts/look.mjs --size 1280x720 --script scripts/readme/first-opening.mjs
 *
 * THEME=night   another time of day          OUT=film.gif      where it goes
 * SHEET=1       eight moments as pictures in shots/ instead of a film
 */
import path from 'node:path';
import { readPng, writeGif } from './gif.mjs';

const STEP = 50;
const STAYS = 2600;
const MOMENTS = [2100, 3900, 5650, 6450, 9700, 11800, 14500, 17800];
const { THEME: theme = 'day', OUT: out = 'shots/first-opening.gif', SHEET: sheet } = process.env;

export default async ({ page, open, shot }) => {
  await page.clock.install({ time: new Date('2026-06-05T10:00:00') });
  await page.clock.pauseAt(new Date('2026-06-05T10:00:01'));
  await open({ at: 'first', theme, name: '' });
  // The window on the desk loads by the real clock.
  await page.frameLocator('iframe').locator('canvas').waitFor({ state: 'attached' });
  let time = 0;
  const go = async (to) => {
    for (; time < to; time += Math.min(STEP, to - time)) await page.clock.runFor(Math.min(STEP, to - time));
  };
  if (sheet) {
    for (const at of MOMENTS) {
      await go(at);
      await shot(`shots/first-${String(at).padStart(5, '0')}.png`);
    }
    return;
  }
  const frames = [];
  let size = null;
  const take = async () => {
    await go(time + STEP);
    const { data, width, height } = readPng(await page.screenshot());
    size = { width, height };
    frames.push({ data, ms: STEP });
  };
  while ((await page.getByRole('dialog').count()) > 0 || frames.length < 10) await take();
  // The question finishes arriving.
  for (let i = 0; i < 12; i++) await take();
  frames.at(-1).ms = STAYS;
  await writeGif(path.resolve(out), { ...size, frames, close: 8 });
};

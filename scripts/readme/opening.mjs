/**
 * Records the opening for the README, picture by picture on a clock of our own, so no computer is too slow
 * for it:  npm run readme:opening
 */
import path from 'node:path';
import { readPng, writeGif } from './gif.mjs';

const STEP = 40;
const LASTS = 3480;
const STAYS = 2600;
const out = path.resolve(import.meta.dirname, '../../docs/pictures/opening.gif');

export default async ({ page, open }) => {
  await page.clock.install({ time: new Date('2026-06-05T09:00:00') });
  await page.clock.pauseAt(new Date('2026-06-05T09:00:01'));
  await open({ at: 'opening', theme: process.env.THEME ?? 'sunrise', name: '' });
  const { width, height } = page.viewportSize() ?? { width: 1440, height: 900 };
  const frames = [];
  for (let at = 0; at <= LASTS; at += STEP) {
    await page.clock.runFor(STEP);
    const { data } = readPng(await page.screenshot());
    frames.push({ data, ms: STEP });
  }
  frames.at(-1).ms = STAYS;
  await writeGif(out, { width, height, frames, close: 14 });
};

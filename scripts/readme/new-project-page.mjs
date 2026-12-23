/**
 * Records how a person makes a new project, on the real page, on a clock of our own:
 *
 *   node scripts/look.mjs --size 1280x720 --script scripts/readme/new-project-page.mjs
 *
 * THEME=night   another time of day          OUT=film.gif      where it goes
 * SHEET=1       moments as pictures in shots/ instead of a film
 */
import path from 'node:path';
import { readPng, writeGif } from './gif.mjs';

const STEP = 50;
const {
  THEME: theme = 'day',
  OUT: out = 'shots/new-project-page.gif',
  SHEET: sheet,
  NAME: name = 'tea-garden',
} = process.env;

export default async ({ page, open, shot }) => {
  await page.clock.install({ time: new Date('2026-06-05T10:00:00') });
  await open({ at: 'home', theme, projects: '6' });
  await page.waitForTimeout(400);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 100)));
  const frames = [];
  let size = null;
  let count = 0;
  let next = null;
  const film = async (ms, isOpening = false) => {
    for (let at = 0; at < ms; at += STEP) {
      await page.clock.runFor(STEP);
      if (isOpening) {
        await page.waitForTimeout(60);
        // The workspace comes up by an animation that doesn't know our clock, and nobody sees it.
        await page.evaluate(() => {
          for (const animation of document.getAnimations())
            if (animation.effect.target?.closest('#root')) animation.finish();
        });
      }
      if (sheet) continue;
      const { data, width, height } = readPng(await page.screenshot());
      size = { width, height };
      frames.push({ data, ms: STEP });
    }
  };
  const still = async (label) =>
    sheet && (await shot(`shots/np-${String(count++).padStart(2, '0')}-${label}.png`));
  const type = async (text) => {
    for (const letter of text) {
      await page.keyboard.type(letter);
      await film(STEP * 2);
    }
  };
  await film(600);
  await page.getByRole('button', { name: 'More ways to start' }).click();
  await film(200);
  await page.getByRole('menuitem', { name: /New project/ }).click();
  await film(1400);
  await still('empty');
  await type(name);
  await film(900);
  await still('name');
  await page.keyboard.press('Tab');
  await film(300);
  next = page.getByRole('dialog', { name: 'New project' });
  await next.getByText('Python', { exact: true }).first().click();
  await film(1500);
  await still('language');
  await next.getByText('Yes', { exact: true }).click();
  await film(1500);
  await still('baseplate');
  await next
    .getByRole('textbox', { name: /message|start/i })
    .last()
    .click();
  await type('Plan my tea garden');
  await film(1500);
  await still('message');
  await next.getByRole('button', { name: /Create project/ }).click();
  for (const [ms, label] of [
    [400, 'go-1'],
    [500, 'go-2'],
    [500, 'go-3'],
    [600, 'go-4'],
    [700, 'go-5'],
    [700, 'go-6'],
    [700, 'go-7'],
    [1400, 'there'],
  ]) {
    await film(ms, true);
    await still(label);
  }
  if (sheet) return;
  frames.at(-1).ms = 2200;
  await writeGif(path.resolve(out), { ...size, frames, close: 8 });
};

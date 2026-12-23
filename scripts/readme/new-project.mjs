/**
 * Records how a new project is made, picture by picture on a clock of our own: the building that goes up
 * with every answer, and its way to the town and into the workspace.
 *
 *   node scripts/look.mjs --size 1280x720 --script scripts/readme/new-project.mjs
 *
 * THEME=night   another time of day          OUT=film.gif      where it goes
 * SHAPE=mill    another kind of building      PROJECTS=0        how many others are in the town
 * SHEET=1       moments as pictures in shots/ instead of a film. SHEET=500,3200 picks them, in milliseconds
 * OPENS=5000    the project takes that long   FAILS=1           it can't be made
 */
import path from 'node:path';
import { readPng, writeGif } from './gif.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const STEP = 50;
const {
  THEME: theme = 'day',
  OUT: out = 'shots/new-project.gif',
  SHEET: sheet,
  SHAPE: shape = 'gable',
} = process.env;
const {
  PROJECTS: projects = '6',
  OPENS: opens = '1500',
  FAILS: fails,
  NAME: name = 'tea-garden',
} = process.env;
const {
  MOTION: motion = 'full',
  LANGUAGE: language = 'typescript',
  LABEL: label = 'new-project',
} = process.env;

/** What's answered when, in milliseconds. */
const letters = [...name].map((_, i) => [700 + i * 110, { name: name.slice(0, i + 1) }]);
const typed = 700 + name.length * 110;
const ANSWERS = [
  ...letters,
  [typed + 300, { settled: { name: true } }],
  [typed + 1500, { settled: { place: true } }],
  [typed + 2900, { language, settled: { language: true } }],
  [typed + 4300, { baseplate: true, settled: { baseplate: true } }],
  [typed + 5700, { message: 'Plan my garden', settled: { message: true } }],
];
const GO = typed + 7700;
const MOMENTS = [
  600,
  typed + 200,
  typed + 1200,
  typed + 3500,
  typed + 6300,
  GO - 100,
  GO + 300,
  GO + 800,
  GO + 1300,
  GO + 1800,
  GO + 2350,
  GO + 2850,
  GO + 3300,
  GO + 3550,
];

export default async ({ page, open, shot }) => {
  await page.clock.install({ time: new Date('2026-06-05T10:00:00') });
  await open({ at: 'home', theme, projects, motion });
  await page.waitForTimeout(500);
  await page.evaluate(
    async ([file, town, shape]) => {
      const { shapeOf } = await import(town);
      const id = Array.from({ length: 400 }, (_, i) => `site ${i}`).find((id) => shapeOf(id) === shape);
      window.newProject = (await import(file)).show({ id });
    },
    ['/site-page.tsx', `/@fs${root}/src/renderer/field/town.ts`, shape],
  );
  await page.waitForTimeout(700);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 100)));
  let time = 0;
  const waiting = [...ANSWERS];
  const go = async (to) => {
    while (time < to) {
      for (; waiting[0] && waiting[0][0] <= time; waiting.shift())
        await page.evaluate((next) => window.newProject.say(next), waiting[0][1]);
      if (time < GO && time + STEP >= GO)
        await page.evaluate(
          ([opens, works]) => void window.newProject.go(opens, works),
          [Number(opens), !fails],
        );
      await page.clock.runFor(STEP);
      time += STEP;
      // The workspace is loaded by the real clock.
      const open = time - GO - Number(opens);
      if (open < 0 || open > 1300) continue;
      await page.waitForTimeout(90);
      // It comes up by an animation that doesn't know our clock, and nobody sees it behind the picture.
      await page.evaluate(() => {
        for (const animation of document.getAnimations())
          if (animation.effect.target?.closest('#root')) animation.finish();
      });
    }
  };
  if (sheet) {
    for (const at of sheet === '1'
      ? MOMENTS
      : sheet.split(',').map((at) => (at.startsWith('+') ? GO + Number(at) : Number(at)))) {
      await go(at);
      await shot(`shots/${label}-${String(at).padStart(5, '0')}.png`);
    }
    return;
  }
  const frames = [];
  let size = null;
  while (time < GO + 5200) {
    await go(time + STEP);
    const { data, width, height } = readPng(await page.screenshot());
    size = { width, height };
    frames.push({ data, ms: STEP });
  }
  frames.at(-1).ms = 2200;
  await writeGif(path.resolve(out), { ...size, frames, close: 8 });
};

/**
 * Records an agent at work for the README: a request, a question, and a function that joins the blueprint.
 *
 *   npm run readme:watch
 *
 * It's the app with its practice project and its practice agent. The clock is ours, so every picture is taken
 * at exactly the right moment, however slow the computer is.
 */
import path from 'node:path';
import { readPng, writeGif } from './gif.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const STEP = 80;
/** Small, so everything is easy to read, and sharp for screens with small dots. */
const SIZE = { width: 1120, height: 700 };
const REQUEST = 'Let me keep a favorite tea';
const source = (file) => `/@fs${root}/src/renderer/${file}`;

export default async ({ page, open }) => {
  await page.clock.install({ time: new Date('2026-06-05T10:00:00') });
  await open({ at: 'workspace', theme: 'day', agent: 'practice' });
  await page.evaluate(async (file) => {
    const { toggleSidebar, togglePanel, useWorkspace } = await import(file);
    toggleSidebar();
    useWorkspace.setState((s) => ({ right: { ...s.right, width: 420 } }));
    // Once in between, so it's there at once when it's needed.
    togglePanel('right', 'watch', true);
    await new Promise((done) => setTimeout(done, 900));
    togglePanel('right', 'chat', true);
  }, source('workspace/store.ts'));
  await page.waitForTimeout(900);
  await page.keyboard.press('Alt+1');
  await page.waitForTimeout(400);
  const run = (id) =>
    page.evaluate(
      async ([file, id]) => {
        const { commandById } = await import(file);
        await commandById(id)?.run();
      },
      [source('workspace/registry.ts'), id],
    );
  await run('blueprint.fit');
  await page.waitForTimeout(900);
  const composer = page.getByRole('textbox', { name: /message|tell|request/i }).last();
  await composer.focus();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 500)));
  await page.evaluate(startPlaying);

  const frames = [];
  let size = SIZE;
  /** One picture. `tempo` is how much faster the app's clock goes than the film. */
  const frame = async (tempo = 1) => {
    await page.clock.runFor(STEP * tempo);
    await page.evaluate((ms) => window.play(ms), STEP * tempo);
    const { width, height, data } = readPng(await page.screenshot({ scale: 'device' }));
    size = { width, height };
    frames.push({ data, ms: STEP });
  };
  const film = async (ms, tempo) => {
    for (let at = 0; at < ms; at += STEP) await frame(tempo);
  };
  const hold = (ms) => {
    frames.at(-1).ms += ms;
  };
  let hand = { x: SIZE.width * 0.4, y: SIZE.height * 0.8 };
  /** The pointer goes there in a gentle way. */
  const point = async (to, steps = 9) => {
    const from = hand;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ease = t * t * (3 - 2 * t);
      hand = { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease };
      await page.mouse.move(hand.x, hand.y);
      await page.evaluate(([x, y]) => window.point(x, y), [hand.x, hand.y]);
      await frame();
    }
  };
  const middle = ({ x, y, width, height }) => ({ x: x + width * 0.6, y: y + height * 0.6 });
  const press = async (place, clickCount = 1) => {
    await point(middle(await place.boundingBox()));
    hold(200);
    await page.mouse.click(hand.x, hand.y, { clickCount });
    await frame();
  };
  const away = () => point({ x: SIZE.width * 0.4, y: SIZE.height * 0.8 });

  await film(900);
  for (const letter of REQUEST) {
    await page.keyboard.type(letter);
    await frame();
  }
  await press(page.getByRole('button', { name: 'Send', exact: true }));
  await away();

  const yes = page.getByRole('button', { name: /^(Allow|Yes)/ }).first();
  const done = page.getByText('Practice agent is done').first();
  for (let i = 0; i < 500; i++) {
    if (await done.isVisible().catch(() => false)) break;
    if (await yes.isVisible().catch(() => false)) {
      await film(700);
      await press(yes);
      await away();
      continue;
    }
    // Agents need their time. A film about one can go a little faster.
    await frame(2);
  }
  await film(2200);
  // Into the box where it landed, and what the agent wrote down about the new function.
  const box = (name) =>
    page.locator('[data-view]:visible .react-flow__node').getByText(name, { exact: true }).first();
  await press(box('Library'), 2);
  await film(1300);
  await point(middle(await box('favoriteTea').boundingBox()));
  await film(1300);
  hold(3400);

  await writeGif(path.join(root, 'docs/pictures/watch.gif'), { ...size, frames, close: 10, dot: 8 });
};

/** Runs in the page: animations go by our clock instead of the computer's, and there's a pointer to see. */
function startPlaying() {
  const times = new WeakMap();
  window.play = (ms) => {
    for (const animation of document.getAnimations()) {
      const at = times.has(animation) ? times.get(animation) + ms : 0;
      times.set(animation, at);
      if (at >= animation.effect.getComputedTiming().endTime) animation.finish();
      else {
        if (animation.playState !== 'paused') animation.pause();
        animation.currentTime = at;
      }
    }
  };
  const hand = document.createElement('div');
  hand.innerHTML =
    '<svg width="22" height="26" viewBox="0 0 22 26"><path d="M2 2v18.5l5-4.6 3.2 7.6 3.6-1.5-3.2-7.5h6.9z" fill="#10151c" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  hand.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;display:none';
  document.documentElement.append(hand);
  window.point = (x, y) => {
    hand.style.display = 'block';
    hand.style.transform = `translate(${x - 2}px, ${y - 2}px)`;
  };
}

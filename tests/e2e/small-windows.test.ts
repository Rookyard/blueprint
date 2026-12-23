/** The smallest windows, with everything a little bigger too: nothing may lie over something else. */
import { expect, type Page, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const mac = process.platform === 'darwin';

let home: Home;
let app: App;
test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
  const appearance = { opening: 'never', theme: 'day', motion: 'calm' };
  await app.call('settings', 'update', { name: 'Sam', setupDone: true, appearance });
  await app.call('projects', 'openSample');
  await app.call('git', 'init');
  await app.page.reload();
  await expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});

/** Where the buttons of the title bar are, from left to right. */
const places = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-part="title"] button')].map((button) => {
      const { left, right } = button.getBoundingClientRect();
      return { name: button.getAttribute('aria-label') ?? '', left, right };
    }),
  );
/** Two buttons over each other, and whatever is under the window's own buttons. */
async function trouble(page: Page, room: number) {
  const all = await places(page);
  const end = (await page.evaluate(() => innerWidth)) - room;
  return all.flatMap(({ name, left, right }, i) => {
    const before = all[i - 1];
    if (before && left < before.right - 0.5) return [`${name} is over ${before.name}`];
    return right > end + 0.5 ? [`${name} is under the window's buttons`] : [];
  });
}

for (const [width, height, uiScale] of [
  [1000, 640, 1],
  [860, 560, 1],
  [1000, 640, 1.25],
  [860, 560, 1.25],
] as const) {
  test(`${width} by ${height} at ${uiScale * 100}%`, async () => {
    const { page } = app;
    await app.call('settings', 'update', { appearance: { uiScale } });
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(Math.round(width / uiScale));
    // Three buttons at the right, as wide as on Windows. A Mac has its own at the left.
    const buttons = mac ? 0 : 138;
    const root = page.locator('html');
    await root.evaluate((html, px) => html.style.setProperty('--buttons-right', px), `${buttons}px`);
    const room = buttons / uiScale;
    await expect.poll(() => trouble(page, room)).toEqual([]);
    const tiles = page.getByRole('navigation', { name: 'Views' }).getByRole('button');
    const tops = await tiles.evaluateAll((all) => all.map((tile) => tile.getBoundingClientRect().top));
    expect(tops.length).toBeGreaterThan(5);
    expect(new Set(tops).size).toBe(1);

    // The button that starts it is there without scrolling.
    await page.keyboard.press('F5');
    const run = page.getByRole('dialog').getByRole('button', { name: 'Run it' });
    await expect(run).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(run).toBeHidden();
  });
}
test('nothing went wrong in the window on the way', () => {
  expect(app.problems).toEqual([]);
});

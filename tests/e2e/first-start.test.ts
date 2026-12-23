/** The very first start takes over the whole screen, and always gives it back. */
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome, settingsFile } from './app';
import * as screens from './screens';

let home: Home;
let app: App;
test.beforeEach(async () => {
  home = await makeHome({ brandNew: true });
  app = await App.start(home, undefined, { asItIs: true });
});
test.afterEach(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});

const film = async () => {
  await expect.poll(() => app.film() !== null, { timeout: 10_000 }).toBe(true);
  const page = app.film();
  if (!page) throw new Error('The film was over before it could be looked at.');
  await expect(page.getByRole('dialog')).toBeVisible();
  return page;
};
const over = (timeout = 25_000) => expect.poll(() => app.film() === null, { timeout }).toBe(true);

test('a key goes to the window, with the first question in it', async () => {
  const page = await film();
  await expect(page.getByRole('dialog')).toHaveAccessibleName(/Press any key to skip/);
  // It covers all of the screen the window is on.
  const missing = await page.evaluate(() =>
    Math.max(window.screen.width - innerWidth, window.screen.height - innerHeight),
  );
  // Linux makes such a window one dot smaller.
  expect(missing).toBeLessThanOrEqual(1);
  // Paper is on the desk by now.
  await page.waitForTimeout(2600);
  await page.keyboard.press('Escape');
  await over();
  const { name } = screens.setup(app.page);
  await expect(name).toBeVisible();
  // The key that skipped didn't also answer something.
  await expect(name).toHaveValue(/^\p{L}*$/u);
  expect(app.problems).toEqual([]);
});

test('it plays to its end by itself, once, and again when asked', async () => {
  test.setTimeout(90_000);
  await film();
  await over();
  await expect(screens.setup(app.page).name).toBeVisible();
  expect(existsSync(settingsFile(home))).toBe(true);

  await app.call('app', 'playFirstOpening');
  const again = await film();
  await again.waitForTimeout(1200);
  await again.getByRole('button', { name: 'Skip' }).click();
  await over();
  // The room underneath is the one that was there.
  await expect(screens.setup(app.page).name).toBeVisible();

  await app.stop();
  app = await App.start(home, undefined, { asItIs: true });
  await expect(app.page.locator('[data-opening], h1').first()).toBeAttached();
  expect(app.film()).toBeNull();
});

test('a film that breaks gives the screen back', async () => {
  const page = await film();
  // Nobody answers this one: the page is gone.
  await page.goto('chrome://crash').catch(() => {});
  await over();
  await expect(screens.setup(app.page).name).toBeVisible({ timeout: 10_000 });
});

test('a film that hangs gives the screen back, whatever happens', async () => {
  test.setTimeout(90_000);
  const page = await film();
  await page.evaluate(() => {
    setTimeout(() => {
      for (;;);
    }, 50);
  });
  await over(40_000);
  await expect(screens.setup(app.page).name).toBeVisible({ timeout: 10_000 });
});

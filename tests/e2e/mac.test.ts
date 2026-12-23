/** What only a Mac has: an app without a window, the Dock, and a menu at the top of the screen. */
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { PRODUCT } from '../../src/shared/product';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });
const program = process.env.BLUEPRINT_EXE;
test.skip(
  process.platform !== 'darwin' || !program,
  'Needs the installed app on a Mac: BLUEPRINT_EXE=/Applications/Blueprint.app/Contents/MacOS/Blueprint',
);
const bundle = path.resolve(program ?? '.', '../../..');

let home: Home;
let app: App;
/** What the Dock does: a click on the icon, or a folder dropped on it. */
const open = (...folders: string[]) => spawnSync('open', ['-a', bundle, ...folders], { encoding: 'utf8' });
/** Uses the screen like a person. Skips the test where macOS doesn't allow that. */
const press = (script: string) => {
  const inApp = `tell application "System Events" to tell process "${PRODUCT.name}"\n${script}\nend tell`;
  const { status, stdout, stderr } = spawnSync('osascript', ['-e', inApp], {
    encoding: 'utf8',
    timeout: 20_000,
  });
  test.skip(/not allowed|assistive|-1743|-25211/.test(stderr), 'This Mac lets no script press buttons.');
  expect(stderr).toBe('');
  expect(status).toBe(0);
  return stdout.trim();
};
/** The whole screen, with the menu bar and the real window buttons. */
const picture = (name: string) =>
  spawnSync('screencapture', ['-x', path.resolve('shots/e2e', `${name}.png`)], { timeout: 10_000 });

test.beforeAll(async () => {
  await mkdir('shots/e2e', { recursive: true });
  home = await makeHome();
  app = await App.start(home, undefined, { asItIs: true });
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', theme: 'day' },
  });
  await app.page.reload();
  await app.call('projects', 'openSample');
  await expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});

test('leaves room for the window buttons, and none at the right', async () => {
  const room = await app.page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:env(titlebar-area-x, 0px);width:env(titlebar-area-width, 0px)';
    document.body.append(probe);
    const { left, right } = probe.getBoundingClientRect();
    probe.remove();
    const logo = document.querySelector('[data-part="title"] button')?.getBoundingClientRect().left ?? 0;
    return { left, right, logo, width: innerWidth };
  });
  console.log('window buttons', JSON.stringify(room));
  expect(room.left).toBeGreaterThan(60);
  expect(room.left).toBeLessThan(110);
  expect(room.right).toBe(room.width);
  expect(room.logo).toBeGreaterThanOrEqual(room.left);
  picture('50-mac-window');
});

test('has a menu at the top of the screen that runs our own commands', async () => {
  const names = press('get name of every menu bar item of menu bar 1');
  console.log('menus', names);
  for (const name of [PRODUCT.name, 'File', 'Edit', 'View', 'Go', 'Window', 'Help'])
    expect(names).toContain(name);
  const file = press('get name of every menu item of menu 1 of menu bar item "File" of menu bar 1');
  console.log('file menu', file);
  expect(file).toContain('Open Recent');
  press(`click menu item "Settings…" of menu 1 of menu bar item "${PRODUCT.name}" of menu bar 1`);
  await expect(app.page.getByPlaceholder('Search settings')).toBeVisible();
  picture('51-mac-menu');
  await app.page.keyboard.press('Escape');
});

test('its red button closes the window, and the Dock icon brings it back with the same project', async () => {
  press('perform action "AXPress" of (first button of window 1 whose subrole is "AXCloseButton")');
  await expect.poll(() => app.page.isClosed(), { timeout: 15_000 }).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(open().stderr).toBe('');
  const page = await app.nextWindow();
  await expect(page).toHaveTitle(new RegExp(screens.PRACTICE), { timeout: 20_000 });
  await expect(screens.files(page).area).toBeVisible({ timeout: 20_000 });
});

test('opens a folder that is dropped on its icon', async () => {
  const folder = path.join(home.documents, 'dropped café');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'a.ts'), 'export const a = 1;\n');
  expect(open(folder).stderr).toBe('');
  const page = await app.nextWindow();
  await expect(page).toHaveTitle(/dropped caf/, { timeout: 20_000 });
  picture('52-mac-dropped');
});

test('quits when macOS asks', async () => {
  const asked = spawnSync('osascript', ['-e', `tell application id "${PRODUCT.appId}" to quit`], {
    encoding: 'utf8',
    timeout: 20_000,
  });
  test.skip(/not allowed|-1743/.test(asked.stderr), 'This Mac lets no script ask.');
  expect(await app.closed).toBe(0);
});

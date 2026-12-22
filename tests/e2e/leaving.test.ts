/** Closing the app: never with work lost, and never leaving anything running. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const FILE = 'README.md';
let home: Home;
let app: App;
const read = () => readFile(path.join(home.documents, screens.PRACTICE, FILE), 'utf8');

const settle = async () => {
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', theme: 'day' },
  });
  await app.page.reload();
};

test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
  await settle();
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});

test('closing with unsaved work asks, and Cancel keeps everything', async () => {
  await app.call('projects', 'openSample');
  const original = await read();
  await screens.files(app.page).item(FILE).click();
  const { code } = screens.editor(app.page);
  await code.focus();
  await app.page.keyboard.type('not saved yet ');
  await app.pressClose();
  const question = screens.question(app.page);
  await expect(question.box).toContainText(FILE);
  await app.shot('30-unsaved');
  await question.cancel.click();
  await expect(question.box).toBeHidden();
  await expect(code).toContainText('not saved yet');
  expect(await read()).toBe(original);
});

test("Don't save closes the app and leaves the file alone", async () => {
  await app.pressClose();
  await screens.question(app.page).dontSave.click();
  expect(await app.closed).toBe(0);
  expect(await read()).not.toContain('not saved yet');
});

test('the next start goes straight home and remembers the project', async () => {
  app = await App.start(home);
  await expect(screens.home(app.page).open).toBeVisible({ timeout: 20_000 });
  await expect(screens.home(app.page).words).toContainText('Sam');
  await screens.home(app.page).recent(screens.PRACTICE).click();
  await expect(screens.files(app.page).area).toBeVisible();
});

test('closing with nothing to save is immediate, also with a terminal open', async () => {
  await screens.terminal(app.page).toggle.click();
  await expect(screens.terminal(app.page).tabs).toHaveCount(1);
  const before = Date.now();
  await app.pressClose();
  expect(await app.closed).toBe(0);
  expect(Date.now() - before).toBeLessThan(6000);
});

test('unsaved text is there again after the app was killed', async () => {
  app = await App.start(home);
  await app.call('projects', 'openSample');
  await screens.files(app.page).item(FILE).click();
  await screens.editor(app.page).code.focus();
  await app.page.keyboard.type('typed right before the crash ');
  await expect(screens.editor(app.page).code).toContainText('typed right before the crash');
  await app.page.waitForTimeout(600);
  await app.stop();
  expect(await read()).not.toContain('typed right before the crash');

  app = await App.start(home);
  await app.call('projects', 'openSample');
  await expect(screens.editor(app.page).code).toContainText('typed right before the crash', {
    timeout: 20_000,
  });
  await expect(app.page.getByText('Your text from last time is back.')).toBeVisible();
});

/** Making projects on the page over the whole window: going back, a name that's taken, and all the way in. */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });
let home: Home;
let app: App;
const at = (...parts: string[]) => path.join(home.documents, ...parts);

test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
  const appearance = { theme: 'day', opening: 'never', motion: 'calm' };
  await app.call('settings', 'update', { name: 'Sam', setupDone: true, appearance });
  await app.call('agents', 'connect', { kind: 'practice', name: 'Practice agent', auth: 'none' });
  await app.page.reload();
  await expect(screens.home(app.page).open).toBeVisible({ timeout: 20_000 });
});
test.afterAll(async () => {
  await app?.stop();
  await dropHome(home);
});

test('going back leaves nothing behind, and asks when something was typed', async () => {
  const { page } = app;
  const making = screens.newProject(page);
  await screens.home(page).moreWays.click();
  await making.menu.click();
  await expect(making.name).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(making.area).toHaveCount(0);

  await screens.home(page).moreWays.click();
  await making.menu.click();
  await expect(making.name).toBeFocused();
  await page.keyboard.type('Never made');
  await making.back.click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(making.area).toHaveCount(0);
  await expect(screens.home(page).open).toBeVisible();
  expect(await readdir(home.documents)).toEqual([]);
});

test('a folder that exists is said before anything is made', async () => {
  const { page } = app;
  const making = screens.newProject(page);
  await mkdir(at('Taken'));
  await screens.home(page).moreWays.click();
  await making.menu.click();
  await making.name.fill('Taken');
  await expect(making.area).toContainText("There's already a folder called Taken there.");
  await making.create.click();
  await expect(making.name).toBeFocused();
  expect(await readdir(at('Taken'))).toEqual([]);
  expect(await app.barriers()).toEqual([]);
});

test('a project on a baseplate, with a message that reaches the agent', async () => {
  const { page } = app;
  const making = screens.newProject(page);
  await making.name.fill('Bird book');
  await expect(making.area).not.toContainText('already a folder');
  await making.name.press('Enter');
  await expect(making.language).toBeFocused();
  await page.keyboard.type('rust');
  await page.keyboard.press('Enter');
  await expect(making.baseplate('Yes')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(making.message).toBeFocused();
  await page.keyboard.type('Count the birds near me');
  await app.shot('new-project');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(screens.files(page).item('Cargo.toml')).toBeVisible({ timeout: 20_000 });
  await expect(making.area).toHaveCount(0, { timeout: 20_000 });
  expect(await readFile(at('Bird book', 'README.md'), 'utf8')).toMatch(/^# Bird book\n/);
  expect(existsSync(at('Bird book', 'src', 'main.rs'))).toBe(true);
  // Nothing was built or fetched.
  expect((await readdir(at('Bird book'))).sort()).toEqual(['.gitignore', 'Cargo.toml', 'README.md', 'src']);
  await expect(page.getByText('Count the birds near me').first()).toBeVisible();
  const sessions = await app.call<Array<{ id: string; status: string }>>('agents', 'sessions');
  expect(sessions).toHaveLength(1);
  await expect
    .poll(() => app.call<Array<{ type: string }>>('agents', 'transcript', sessions[0]?.id))
    .toContainEqual(expect.objectContaining({ type: 'you', input: { text: 'Count the birds near me' } }));
  await screens.workspace(page).view('Blueprint').click();
  await expect(screens.blueprint(page).box('count_words')).toBeVisible({ timeout: 20_000 });
});

test('another one from inside a project, empty, and the first one is still what it was', async () => {
  const { page } = app;
  const making = screens.newProject(page);
  await page.keyboard.press(`${screens.mod}+Shift+P`);
  await page.keyboard.type('make a new project');
  await page.keyboard.press('Enter');
  await expect(making.name).toBeFocused();
  await page.keyboard.type('Second');
  await making.create.click();
  await expect(making.area).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => app.call('projects', 'current')).toMatchObject({ name: 'Second' });
  expect(await readdir(at('Second'))).toEqual([]);
  expect(await app.call('agents', 'sessions')).toEqual([]);
  expect(app.problems).toEqual([]);
});

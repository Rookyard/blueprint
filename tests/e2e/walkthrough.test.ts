/** Someone opens their first project, and is shown around in the real app with real code. */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome, settingsFile } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

let home: Home;
let app: App;
const note = (page: Page) => screens.walkthrough(page);
/** What's kept on disk, which is what the next start goes by. */
const kept = async () =>
  JSON.parse(await readFile(settingsFile(home), 'utf8')).walkthrough as {
    state: string;
    step: string;
  };
const start = async () => {
  app = await App.start(home, undefined, { asItIs: true });
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', motion: 'calm' },
  });
  await app.page.reload();
  await expect(screens.home(app.page).words).toBeVisible({ timeout: 20_000 });
};

test.beforeAll(async () => {
  home = await makeHome({ walkthrough: true });
  await start();
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});

test('it starts when the first project stands, about a box that is there', async () => {
  const { page } = app;
  await screens.home(page).moreWays.click();
  await screens.home(page).practice.click();
  await expect(note(page).title).toHaveText(`This is ${screens.PRACTICE}`, { timeout: 20_000 });
  expect(await app.barriers('[data-walkthrough]')).toEqual([]);
  await app.shot('tour-1');
  const name = (await note(page).go.innerText()).replace('Open ', '');
  await screens
    .blueprint(page)
    .box(name)
    .click({ position: { x: 40, y: 12 } });
  await expect(note(page).title).toHaveText(/^This is [\w.]+$/);
  await expect(note(page).title).not.toHaveText(`This is ${screens.PRACTICE}`);
});

test('it follows into the code, and to what a function is tied to', async () => {
  const { page } = app;
  const name = (await note(page).title.innerText()).replace('This is ', '');
  await note(page).go.click();
  await expect(note(page).title).toHaveText("See what it's tied to");
  await expect(screens.editor(page).code).toContainText(name);
  await note(page).go.click();
  // The card is up, and the note is about that now.
  await expect(note(page).title).toHaveText("What it's tied to");
  await app.shot('tour-2');
  await page.keyboard.press('Escape');
  await expect(note(page).title).not.toHaveText(/tied to/);
});

test('with a debugger, it stops on a line', async () => {
  const { page } = app;
  const halts = (await note(page).title.innerText()).startsWith('Stop the program');
  test.skip(!halts, 'This version has no debugger yet.');
  await note(page).go.click();
  await expect(note(page).title).toHaveText('Bring your agent');
  const points = await app.call<unknown[]>('debug', 'breakpoints');
  expect(points).toHaveLength(1);
});

test('the practice agent builds something, but only when asked to', async () => {
  test.setTimeout(240_000);
  const { page } = app;
  await expect(note(page).title).toHaveText('Bring your agent');
  expect(await app.call<unknown[]>('agents', 'connected')).toEqual([]);
  await note(page).go.click();
  await expect(note(page).title).toHaveText("Tell it what you'd like");
  await note(page).go.click();
  await expect(note(page).title).toHaveText("Send it when you're ready");
  expect(await app.call<unknown[]>('agents', 'sessions')).toEqual([]);
  await page.locator('[data-tour="send"]').click();
  await expect(note(page).title).toHaveText('Now watch it build');
  await note(page).go.click();
  await expect(note(page).putAway).toContainText('The way back comes next');
  await app.shot('tour-3');
  // It asks before it goes on, right where it's being watched.
  const asks = page.getByRole('region', { name: /is asking$/ });
  await asks.getByRole('button').first().click({ timeout: 90_000 });
  await expect(note(page).title).toHaveText('You can always go back', { timeout: 90_000 });
});

test('it shows the way back and the rest, and is over for good', async () => {
  const { page } = app;
  await note(page).go.click();
  await expect(note(page).title).toHaveText('Every change is a point here');
  await app.shot('tour-4');
  await note(page).go.click();
  await expect(note(page).title).toHaveText('The rest is in one box');
  await note(page).go.click();
  await expect(note(page).all).toHaveCount(0);
  await expect.poll(kept).toEqual({ state: 'done', step: '' });
});

test('it comes back where it was when the app closed in the middle, by keyboard alone', async () => {
  await app.page.keyboard.press(`${screens.mod}+P`);
  await app.page.keyboard.type('> show me around');
  await app.page.keyboard.press('Enter');
  await expect(note(app.page).title).toHaveText(`This is ${screens.PRACTICE}`);
  // The keyboard goes to the note, and on from stop to stop.
  await expect(note(app.page).go).toBeFocused();
  await app.page.keyboard.press('ArrowRight');
  await expect(note(app.page).go).toHaveText('Go to its code');
  await expect(note(app.page).go).toBeFocused();
  await expect.poll(kept).toEqual({ state: 'going', step: 'code' });
  expect(app.problems).toEqual([]);
  await app.stop();
  await start();
  await screens.home(app.page).recent(screens.PRACTICE).click();
  await expect(note(app.page).region).toHaveAccessibleName(/^Show me around, [2-9]/, { timeout: 20_000 });
});

test('Escape ends it, and the next project opens without it', async () => {
  const { page } = app;
  await page.locator('body').press('Escape');
  await expect(note(page).all).toHaveCount(0);
  await expect(page.getByText('It\'s called "Show me around"')).toBeVisible();
  await expect.poll(kept).toEqual({ state: 'done', step: '' });
  await app.call('projects', 'create', { parent: home.documents, name: 'second' });
  await expect(page.getByText('This folder is empty.').first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2500);
  await expect(note(page).all).toHaveCount(0);
  expect(app.problems).toEqual([]);
});

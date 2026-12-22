/** One person's first day with the app, in order, in one running app. */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const FILE = 'src/lib/clock.ts';
const MARK = '// written by hand in a test';

let home: Home;
let app: App;
let original: string;
const onDisk = (file: string) => path.join(home.documents, screens.PRACTICE, ...file.split('/'));
const read = async (file: string) => (await readFile(onDisk(file), 'utf8')).replaceAll('\r\n', '\n');

test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});

test('the opening can be skipped, and setup asks for a name first', async () => {
  await app.page.waitForTimeout(600);
  await app.shot('01-opening');
  await app.page.keyboard.press('Space');
  await expect(screens.setup(app.page).name).toBeVisible();
  await app.shot('02-setup-name');
});

test('setup takes a name, a look and an agent, and ends at home', async () => {
  const setup = screens.setup(app.page);
  await setup.name.fill('Sam');
  await setup.next.click();
  await setup.theme('Night').click();
  await expect(app.page.locator('html')).toHaveAttribute('data-theme', 'night');
  await app.shot('03-setup-look');
  await setup.next.click();
  await app.shot('04-setup-agent');
  await setup.practiceAgent.click();
  await expect(screens.home(app.page).open).toBeVisible({ timeout: 20_000 });
  const settings = await app.call<{ name: string; setupDone: boolean }>('settings', 'get');
  expect(settings).toMatchObject({ name: 'Sam', setupDone: true });
  await app.shot('05-home');
});

test('the practice project opens from home', async () => {
  const home_ = screens.home(app.page);
  await home_.moreWays.click();
  await home_.practice.click();
  await expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });
  expect((await stat(onDisk('src/App.tsx'))).isFile()).toBe(true);
  // The ignore file travels under another name, so packaging tools don't drop it.
  expect(existsSync(onDisk('.gitignore'))).toBe(true);
  original = await read(FILE);
});

test('the blueprint draws boxes for it', async () => {
  await screens.workspace(app.page).view('Blueprint').click();
  await expect(screens.blueprint(app.page).boxes.first()).toBeVisible({ timeout: 20_000 });
  expect(await screens.blueprint(app.page).boxes.count()).toBeGreaterThan(1);
  await app.shot('06-blueprint');
});

test('a file opens, takes an edit, and saves', async () => {
  const files = screens.files(app.page);
  for (const part of FILE.split('/')) {
    const item = files.item(part);
    await expect(item).toBeVisible();
    // A folder that's already open must not be closed by the click.
    if ((await item.getAttribute('aria-expanded')) !== 'true') await item.click();
  }
  const { code } = screens.editor(app.page);
  await expect(code).toContainText('export');
  await code.click();
  await app.page.keyboard.press(`${screens.mod}+End`);
  await app.page.keyboard.type(`\n${MARK}`);
  await app.page.keyboard.press(`${screens.mod}+S`);
  await expect.poll(() => read(FILE)).toContain(MARK);
  await app.shot('07-editor');
});

test('the timeline shows the edit, and going back takes it out again', async () => {
  await screens.workspace(app.page).view('Timeline').click();
  const timeline = screens.timeline(app.page);
  await expect(timeline.stop(/clock\.ts/)).toBeVisible();
  await app.shot('08-timeline');
  // The oldest moment is the project as it was opened.
  const { items } = await app.call<{ items: Array<{ id: string; kind: string }> }>('history', 'list');
  const first = items.at(-1);
  if (!first) throw new Error('The timeline is empty.');
  await app.page.evaluate((id) => {
    document.querySelector<HTMLElement>(`[data-moment="${CSS.escape(id)}"]`)?.click();
  }, first.id);
  await timeline.goBack.click();
  await timeline.confirm.click();
  await expect.poll(() => read(FILE)).toBe(original);
});

test('the practice agent does a turn, asks first, and changes real files', async () => {
  const before = await app.call<{ items: unknown[] }>('history', 'list');
  const chat = screens.chat(app.page);
  if (!(await chat.message.isVisible())) await screens.workspace(app.page).panel(/^chat/i).click();
  await chat.suggestions.first().click();
  // A suggestion is either sent right away or put in the writing box.
  if ((await chat.message.inputValue().catch(() => '')) !== '') await app.page.keyboard.press('Enter');
  await expect(chat.question).toBeVisible({ timeout: 40_000 });
  await app.shot('09-agent-asks');
  await chat.question.getByRole('button').first().click();
  await expect(chat.whatChanged).toBeVisible({ timeout: 40_000 });
  await app.shot('10-agent-done');
  const after = await app.call<{ items: unknown[] }>('history', 'list');
  expect(after.items.length).toBeGreaterThan(before.items.length);
});

test('nothing went wrong in the window on the way', () => {
  expect(app.problems).toEqual([]);
});

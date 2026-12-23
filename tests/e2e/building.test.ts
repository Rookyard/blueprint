/**
 * Someone builds something: their own small project with git in it, a coding agent (a pretend one), a
 * change asked for and watched, a note read, a change by hand, back and forth on the timeline, one
 * function taken apart, another theme, and everything still there the next time.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import { type Pretend, pretendComputer } from './pretend';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const FILES = {
  'package.json': '{ "name": "corner-shop", "type": "module" }\n',
  'README.md': '# Corner shop\n',
  'src/price.ts': `export interface Item {
  name: string;
  cents: number;
  count: number;
}

export function priceOf(item: Item): number {
  return item.cents * item.count;
}
`,
  'src/cart.ts': `import { type Item, priceOf } from './price';

export function receipt(items: Item[]): string {
  return items.map((item) => \`\${item.name} \${priceOf(item)}\`).join('\\n');
}

// The total goes here.
`,
};
const MARK = '// Prices are in cents.';

let home: Home;
let computer: Pretend;
let app: App;
let root: string;
const read = async (file: string) => (await readFile(path.join(root, file), 'utf8')).replaceAll('\r\n', '\n');
const git = (...args: string[]) => {
  const who = ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', '-c', 'core.autocrlf=false'];
  const { stdout, status, stderr } = spawnSync('git', [...who, ...args], { cwd: root, encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr);
  return stdout;
};
const isOpen = () => expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });

test.beforeAll(async () => {
  home = await makeHome();
  computer = await pretendComputer(home);
  root = path.join(home.documents, 'corner-shop');
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the shop');
  app = await App.start(home, computer.env);
  const appearance = { opening: 'never', theme: 'day' };
  await app.call('settings', 'update', { name: 'Sam', setupDone: true, appearance });
  await app.page.reload();
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});

test('an agent on this computer is found, and signs in with its own program', async () => {
  const { page } = app;
  await page.getByRole('button', { name: 'Connect an agent' }).click();
  await page.getByRole('button', { name: 'Sign in to Claude Code' }).click();
  await app.shot('41-sign-in');
  await expect
    .poll(async () => (await app.call<Array<{ kind: string }>>('agents', 'connected')).map((a) => a.kind), {
      timeout: 20_000,
    })
    .toEqual(['claude-code']);
  await expect(page.getByRole('dialog', { name: /^sign in/i })).toBeHidden({ timeout: 20_000 });
  await app.shot('42-connected');
  await page.keyboard.press('Escape');
});

test('their own project opens, with its functions as boxes', async () => {
  await app.call('projects', 'open', root);
  await isOpen();
  await expect(screens.blueprint(app.page).boxes.first()).toBeVisible({ timeout: 20_000 });
  await expect(screens.blueprint(app.page).boxes.filter({ hasText: 'price.ts' })).not.toHaveCount(0);
  await app.shot('43-own-project');
});

test('it makes the change that was asked for, where it can be watched', async () => {
  const chat = screens.chat(app.page);
  if (!(await chat.message.isVisible())) await screens.workspace(app.page).panel(/^chat/i).click();
  await chat.message.fill('Add a total to the cart');
  await app.page.keyboard.press('Enter');
  // Editing files inside the project needs no question: the timeline can take it out again.
  await expect(chat.done).toBeVisible({ timeout: 30_000 });
  await expect(chat.question).toBeHidden();
  // Watch opens by itself, except in a small window, where it would lie over the code.
  const noted = app.page.getByText('Left a note on').first();
  if (!(await noted.isVisible()))
    await screens
      .workspace(app.page)
      .panel(/^watch/i)
      .click();
  await expect(noted).toContainText('total');
  await app.shot('44-done');
  expect(await read('src/cart.ts')).toContain('sum += priceOf(item)');
});

test('its note is there to read, and the new function has a box', async () => {
  const workspace = screens.workspace(app.page);
  await workspace.view('Notes').click();
  await expect(app.page.getByText('Prices are added up in cents').first()).toBeVisible();
  await app.shot('46-note');
  await workspace.view('Blueprint').click();
  await app.page.keyboard.press(`${screens.mod}+P`);
  await app.page.keyboard.type('total');
  await expect(app.page.getByRole('option', { name: /total/ }).first()).toBeVisible();
  await app.page.keyboard.press('Enter');
  await expect(screens.editor(app.page).code).toContainText('export function total');
  await app.shot('47-found');
});

test('a change by hand goes on the timeline next to it', async () => {
  await app.page.keyboard.press(`${screens.mod}+P`);
  await app.page.keyboard.type('price.ts');
  await app.page.keyboard.press('Enter');
  const { code } = screens.editor(app.page);
  // The file from before uses `priceOf` too, so only this says that the new one is there.
  await expect(code).toContainText('export function priceOf');
  await code.focus();
  await app.page.keyboard.press(`${screens.mod}+Home`);
  await app.page.keyboard.type(`${MARK}\n`);
  await app.page.keyboard.press(`${screens.mod}+S`);
  await expect.poll(() => read('src/price.ts')).toContain(MARK);
  await screens.workspace(app.page).view('Timeline').click();
  await expect(screens.timeline(app.page).stop(/price\.ts/)).toBeVisible();
  await app.shot('48-timeline');
});

test('going back takes both changes out, and that can be undone', async () => {
  const timeline = screens.timeline(app.page);
  await timeline.stop(/^opened/i).click();
  await timeline.goBack.click();
  await app.shot('49-going-back');
  await timeline.confirm.click();
  await expect.poll(() => read('src/cart.ts')).toBe(FILES['src/cart.ts']);
  expect(await read('src/price.ts')).toBe(FILES['src/price.ts']);
  await app.shot('50-went-back');
  await app.page.getByRole('button', { name: /^undo/i }).first().click();
  await expect.poll(() => read('src/cart.ts')).toContain('export function total');
  expect(await read('src/price.ts')).toContain(MARK);
});

test('one function comes apart into steps in plain words', async () => {
  await app.page.keyboard.press(`${screens.mod}+P`);
  await app.page.keyboard.type('total');
  await expect(app.page.getByRole('option', { name: /total/ }).first()).toBeVisible();
  await app.page.keyboard.press('Enter');
  await expect(screens.editor(app.page).code).toContainText('export function total');
  // The search puts the cursor in the function a moment after the code is there, and the path above it says so.
  await expect(app.page.locator('[data-crumb="function"]:visible').last()).toContainText('total');
  await screens.editor(app.page).code.focus();
  await app.page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+A' : 'Alt+A');
  await expect(app.page.getByText(/for each|go through/i).first()).toBeVisible();
  await app.shot('51-apart');
});

test('another theme, and everything is still there the next time', async () => {
  const { page } = app;
  await page.keyboard.press(`${screens.mod}+Shift+P`);
  await page.keyboard.type('Theme: Night');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await app.shot('52-night');
  expect(app.problems).toEqual([]);
  await app.pressClose();
  await app.closed;

  app = await App.start(home, computer.env);
  await expect(app.page.locator('html')).toHaveAttribute('data-theme', 'night');
  await screens.home(app.page).recent('corner-shop').click();
  await isOpen();
  await app.shot('53-next-time');
  await screens.workspace(app.page).view('Notes').click();
  await expect(app.page.getByText('Prices are added up in cents').first()).toBeVisible();
  await screens.workspace(app.page).view('Timeline').click();
  await expect(screens.timeline(app.page).stop(/add a total/i)).toBeVisible();
  await expect(
    app.page
      .getByRole('region', { name: 'What changed' })
      .or(app.page.getByText('Add a total to the cart'))
      .first(),
  ).toBeVisible();
});

test("git only sees the two files that changed, and nothing of the app's own", async () => {
  expect(
    git('status', '--porcelain')
      .trim()
      .split('\n')
      .map((line) => line.trim()),
  ).toEqual(['M src/cart.ts', 'M src/price.ts']);
  expect(git('log', '--oneline').trim().split('\n')).toHaveLength(1);
  expect((await readdir(root)).sort()).toEqual(['.git', 'README.md', 'package.json', 'src']);
  expect(app.problems).toEqual([]);
});

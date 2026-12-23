/**
 * Nothing in the app is a dead end: every button, menu item, link and command does something you can
 * see, and nothing goes wrong inside while it does. What it found is in `test-results/pressed.txt`.
 *
 *   npx playwright test everything                     what each screen shows, two and a half minutes at most
 *   CRAWL=. npx playwright test everything             also what's behind it: menus, dialogs, all of it
 *   CRAWL='blueprint|chat' npx playwright test everything       all of it, for these screens
 *
 * Not on Windows: there it would open real web pages and Explorer windows.
 */
import { appendFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import { Crawler, type Rules, type Scene } from './crawler';
import { type Pretend, pretendComputer, realPrograms } from './pretend';
import * as screens from './screens';

test.skip(process.platform !== 'linux', 'It would open real web pages and real folders.');
test.describe.configure({ mode: 'serial' });

const picker = 'It opens the folder picker of the system, which only a person can close.';
const RULES: Omit<Rules, 'opened' | 'tell'> = {
  leave: [
    { item: /it's somewhere else|use another copy/i, because: "it opens the system's window to pick a file" },
    {
      item: /\|button\|(Open a project|Open a folder|Open another folder|Choose another place)/,
      because: picker,
    },
    { item: /\|button\|(Open your first project|A folder you already have)/, because: picker },
    { item: /\|(menuitem|option)\|(Open a project|Open another folder|Open a folder)/, because: picker },
  ],
  quiet: [
    { item: /^section Notes\|button\|Practice agent/, because: 'Its conversation is next to it already.' },
    { item: /button\|Press the new keys/, because: 'The field listens from the start.' },
    { item: /button\|Fit to screen/, because: 'It fits already.' },
    { item: /button\|> commands/, because: 'They are showing already.' },
    {
      item: /^section Nothing open\|button\|Chat with/,
      because: 'The cursor may be in the message already.',
    },
  ],
  few: [
    // Every command is one of a kind.
    { item: /^dialog Go anywhere\|option/, most: 200 },
    { item: /^section [A-Z]\w+\|button\|(Ctrl|Alt|Shift|F#|None)/, most: 3 },
    { item: /^dialog Keys for/, most: 6 },
  ],
  deepest: process.env.CRAWL ? 4 : 1,
  seconds: process.env.CRAWL ? 600 : 150,
};

let home: Home;
let computer: Pretend;
let app: App;

const calm = { theme: 'day', opening: 'never', motion: 'calm' };
const settle = async (app: App) => {
  await app.call('settings', 'update', { name: 'Sam', setupDone: true, appearance: calm });
};
const inProject = async (app: App) => {
  // The project that was open fades out while the next one comes in.
  await expect(app.page.locator('[data-stage]')).toHaveCount(1, { timeout: 20_000 });
  // For a moment the last project is still leaving while the next one comes.
  await expect(app.page.locator('[data-stage]')).toHaveCount(1, { timeout: 20_000 });
  await expect(app.page.locator('[data-stage]')).toBeVisible();
  await app.page.waitForTimeout(250);
  // The app remembers that something before this put the sidebar away.
  const { area } = screens.files(app.page);
  if (!(await area.isVisible())) await app.page.keyboard.press(`${screens.mod}+B`);
  await expect(area).toBeVisible();
};
const agents = async (app: App, ...wanted: string[]) => {
  const connected = await app.call<Array<{ id: string; kind: string }>>('agents', 'connected');
  for (const agent of connected)
    if (!wanted.includes(agent.kind)) await app.call('agents', 'disconnect', agent.id);
  if (wanted.includes('practice') && !connected.some((a) => a.kind === 'practice'))
    await app.call('agents', 'connect', { kind: 'practice', auth: 'none' });
};
const project = async (app: App) => {
  await settle(app);
  await agents(app, 'practice');
  await app.call('projects', 'openSample');
  await inProject(app);
};
const view = (name: string) => async (app: App) => {
  await project(app);
  await screens.workspace(app.page).view(name).click();
  await app.page.waitForTimeout(400);
};
const panel = (name: RegExp) => async (app: App) => {
  await project(app);
  const button = screens.workspace(app.page).panel(name);
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await app.page.waitForTimeout(400);
};
const command =
  (words: string, before = project) =>
  async (app: App) => {
    await before(app);
    await app.page.keyboard.press(`${screens.mod}+P`);
    await app.page.keyboard.type(words);
    await app.page.waitForTimeout(400);
    if (words !== '>') await app.page.keyboard.press('Enter');
    await app.page.waitForTimeout(400);
  };
const nowhere = async (app: App) => {
  await project(app);
  const close = app.page.getByRole('button', { name: /^close /i });
  for (let i = 0; i < 20 && (await close.count()) > 0; i++) await app.page.keyboard.press(`${screens.mod}+W`);
};
const atHome = async (app: App) => {
  await settle(app);
  await app.call('projects', 'close');
  await expect(screens.home(app.page).open).toBeVisible();
};
const rightClick =
  (go: Scene['go'], what: (page: Page) => Locator): Scene['go'] =>
  async (app) => {
    await go(app);
    await what(app.page).click({ button: 'right' });
    await app.page.waitForTimeout(200);
  };
const commandsAgain = async (app: App) => {
  await app.page.keyboard.press('Escape');
  await app.page.keyboard.press(`${screens.mod}+Shift+P`);
  await app.page.waitForTimeout(150);
};
const file = command('clock.ts');

const SCENES: Scene[] = [
  {
    name: 'first home',
    go: async (app) => {
      for (const { id } of await app.call<Array<{ id: string }>>('projects', 'recent'))
        await app.call('projects', 'forget', id);
      await agents(app);
      await atHome(app);
    },
  },
  {
    name: 'empty project',
    go: async (app) => {
      await settle(app);
      await agents(app);
      await mkdir(path.join(home.documents, 'empty'), { recursive: true });
      await app.call('projects', 'open', path.join(home.documents, 'empty'));
      await inProject(app);
    },
  },
  { name: 'home', go: (app) => agents(app, 'practice').then(() => atHome(app)) },
  { name: 'nothing open', go: nowhere },
  { name: 'blueprint', go: view('Blueprint') },
  {
    name: 'blueprint menu',
    go: rightClick(view('Blueprint'), (page) => screens.blueprint(page).boxes.nth(1)),
  },
  { name: 'timeline', go: view('Timeline') },
  { name: 'timeline menu', go: rightClick(view('Timeline'), (page) => screens.timeline(page).stop(/cup/)) },
  { name: 'notes', go: view('Notes') },
  { name: 'search', go: view('Search in files') },
  { name: 'agents', go: view('Agents') },
  { name: 'file', go: file },
  { name: 'file menu', go: rightClick(project, (page) => screens.files(page).item('README.md')) },
  { name: 'folder menu', go: rightClick(project, (page) => screens.files(page).item('tools')) },
  { name: 'code menu', go: rightClick(file, (page) => screens.editor(page).code.locator('.cm-line').nth(3)) },
  { name: 'chat', go: panel(/^chat/i) },
  { name: 'watch', go: panel(/^watch/i) },
  { name: 'notes panel', go: panel(/^notes/i) },
  { name: 'terminal', go: panel(/^terminal/i) },
  { name: 'commands', go: command('>'), back: commandsAgain },
  { name: 'commands at home', go: command('>', atHome), back: commandsAgain },
  {
    name: 'setup',
    go: async (app) => {
      await app.call('projects', 'close');
      await app.call('settings', 'update', { setupDone: false, setupStep: 'name', appearance: calm });
      await app.page.reload();
      await expect(screens.setup(app.page).name).toBeVisible();
    },
  },
];

test.beforeAll(async () => {
  home = await makeHome();
  computer = await pretendComputer(home);
  // This presses "Sign in" too, so a real program must be out of reach.
  expect(realPrograms(home, computer)).toEqual([]);
  app = await App.start(home, computer.env);
  // Without this, a scene that lost its way would wait for good.
  app.page.setDefaultTimeout(15_000);
  const found = await app.call<Array<{ kind: string; program?: string }>>('agents', 'detect');
  expect(found.filter((f) => f.program).map((f) => f.program)).toEqual([
    path.join(home.folder, 'bin/claude'),
  ]);
});
/** One piece of work by the practice agent, so there's something on the timeline, in the notes and to watch. */
test('there is something to look at', async () => {
  await project(app);
  const chat = screens.chat(app.page);
  await chat.suggestions.first().click();
  await expect(chat.message).toBeFocused();
  await app.page.keyboard.press('Enter');
  await chat.question.getByRole('button').first().click({ timeout: 40_000 });
  await expect(chat.done).toBeVisible({ timeout: 40_000 });
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});

test('everything that can be pressed does something', async () => {
  test.setTimeout(15 * 60_000);
  const file = path.join('test-results', 'pressed.txt');
  await mkdir('test-results', { recursive: true });
  await writeFile(file, '');
  const tell = (line: string) => appendFileSync(file, `${line}\n`);
  const crawler = new Crawler(app, { ...RULES, opened: computer.opened, tell });
  for (const scene of SCENES) {
    if (process.env.CRAWL && !new RegExp(process.env.CRAWL).test(scene.name)) continue;
    if (crawler.ranOutOfTime) break;
    const from = crawler.pressed.length;
    const start = Date.now();
    await crawler.crawl(scene);
    console.log(`${scene.name}: ${crawler.pressed.length - from} pressed in ${Date.now() - start} ms`);
  }
  expect(crawler.findings.map((f) => `${f.what} ${f.path.join(' > ')}`)).toEqual([]);
  // The short run gets as far as it gets. The long one has to see everything.
  if (process.env.CRAWL) expect(crawler.ranOutOfTime).toBe(false);
});

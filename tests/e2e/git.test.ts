/** Git from the first commit to a clash, with real repositories: the project's, a server's and someone else's. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome, settingsFile } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const OVEN = `export function preheat(oven) {
  oven.on = true;
  oven.target = 180;
  return oven;
}

export function bake(cake, minutes) {
  cake.minutes = minutes;
  cake.done = minutes > 30;
  return cake;
}

export function cool(cake) {
  cake.warm = false;
  return cake;
}
`;
const MAIN = `import { bake, cool, preheat } from './oven.js';

export function makeCake() {
  preheat({});
  return cool(bake({}, 40));
}
`;

let home: Home;
let app: App;
let root: string;
let server: string;
let other: string;
const old = { ...process.env };

function run(cwd: string, ...args: string[]): string {
  const ran = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (ran.status !== 0) throw new Error(`git ${args.join(' ')}\n${ran.stderr}`);
  return ran.stdout;
}
const sh = (...args: string[]) => run(root, ...args);
const read = (file = 'src/oven.js') => readFileSync(path.join(root, file), 'utf8');
const write = (text: string, file = 'src/oven.js') => writeFile(path.join(root, file), text);
const answer = (page: Page, name: string) =>
  page
    .getByRole('dialog')
    .or(page.getByRole('alertdialog'))
    .getByRole('button', { name, exact: true })
    .click();
/** What someone else sends to the server. */
async function theirs(text: string, title: string) {
  run(other, 'pull', '-q');
  await writeFile(path.join(other, 'src/oven.js'), text);
  run(other, '-c', 'user.name=Noor', '-c', 'user.email=noor@example.com', 'commit', '-qam', title);
  run(other, 'push', '-q');
}

test.beforeAll(async () => {
  home = await makeHome();
  // Nobody's own settings: this person never used git before.
  const settings = path.join(home.folder, '.gitconfig');
  await writeFile(settings, '[core]\n\tautocrlf = false\n');
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: settings, GIT_CONFIG_NOSYSTEM: '1' });
  await writeFile(
    settingsFile(home),
    JSON.stringify({ name: 'Sam', setupDone: true, walkthrough: { state: 'done' } }),
  );
  root = path.join(home.documents, 'bakery');
  server = path.join(home.folder, 'server.git');
  other = path.join(home.folder, 'noor');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await write(OVEN);
  await write(MAIN, 'src/main.js');
  await write('{ "name": "bakery", "type": "module" }\n', 'package.json');
  run(home.folder, 'init', '-q', '--bare', '-b', 'main', server);
  app = await App.start(home);
  await app.call('projects', 'open', root);
});
test.afterAll(async () => {
  await app?.stop();
  process.env = old;
  if (home) await dropHome(home);
});
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});

test('a project starts using git, and the first commit gets a name', async () => {
  const { page } = app;
  const git = screens.git(page);
  await screens.workspace(page).view('Git').click();
  await expect(page.getByText("bakery doesn't use git yet")).toBeVisible();
  await app.shot('git-1-none');
  await page.getByRole('button', { name: 'Start using git here' }).click();
  await expect(git.row('oven.js')).toBeVisible();
  await page.getByRole('textbox', { name: 'Name' }).fill('Sam');
  await page.getByRole('textbox', { name: 'Email' }).fill('sam@example.com');
  await app.shot('git-2-who');
  await page.getByRole('button', { name: 'Sign with this' }).click();
  await git.title.fill('A small bakery');
  await git.commit.click();
  await expect(page.getByRole('heading', { name: 'Everything is in a commit' })).toBeVisible();
  expect(sh('log', '--format=%s %an %ae %D').trim()).toBe('A small bakery Sam sam@example.com HEAD -> main');
  expect(sh('ls-files').trim().split('\n')).toEqual([
    '.gitignore',
    'package.json',
    'src/main.js',
    'src/oven.js',
  ]);
});

test('a server gets the first commits', async () => {
  const { page } = app;
  await page.getByRole('button', { name: 'Add a server' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Address' }).fill(server);
  await dialog.getByRole('button', { name: 'Add it' }).click();
  await page.getByRole('button', { name: 'Send it', exact: true }).click();
  await expect(page.getByText('Same as the server')).toBeVisible();
  expect(run(server, 'log', '--format=%s', 'main').trim()).toBe('A small bakery');
  run(home.folder, 'clone', '-q', server, other);
});

test('one function and one line of another go in a commit, and the rest stays', async () => {
  const { page } = app;
  const git = screens.git(page);
  await write(
    OVEN.replace('target = 180', 'target = 200').replace(
      '  cake.warm = false;\n',
      "  cake.warm = false;\n  cake.icing = 'lemon';\n  cake.debug = true;\n",
    ),
  );
  await git.row('oven.js').click();
  await git.tick(git.row('preheat')).click();
  await expect(git.row('oven.js', 'in this commit')).toBeVisible();
  await git.row('oven.js').click();
  await git.line("Added: cake.icing = 'lemon';").click();
  await app.shot('git-3-line');
  await git.changes('oven.js').getByRole('button', { name: 'Add 1 line' }).click();
  await git.row('oven.js', 'in this commit').click();
  await expect(git.touches).toContainText('touches 2 functions in 1 file');
  await app.shot('git-4-chosen');
  await git.title.fill('Hotter oven, lemon icing');
  await page.keyboard.press(`${screens.mod}+Enter`);
  await expect.poll(() => sh('log', '-1', '--format=%s').trim()).toBe('Hotter oven, lemon icing');
  const commit = sh('show', '--format=%s', 'HEAD');
  expect(commit).toContain('+  oven.target = 200;');
  expect(commit).toContain("+  cake.icing = 'lemon';");
  expect(commit).not.toContain('debug');
  expect(read()).toContain('cake.debug = true;');
});

test('the history shows the commit and the functions it was about', async () => {
  const { page } = app;
  const git = screens.git(page);
  await git.page('History').click();
  await git.one(/^Hotter oven, lemon icing, by Sam.*not on the server$/).click();
  const detail = git.detail('Hotter oven, lemon icing');
  await expect(detail).toContainText('only on this computer');
  await expect(detail.getByRole('region', { name: /touches$/ })).toContainText('2 functions in 1 file');
  await expect(detail.getByRole('region', { name: 'Changes in oven.js' })).toContainText("'lemon'");
  await app.shot('git-5-history');
  await detail.getByRole('button', { name: 'More for this commit' }).click();
  await page.getByRole('menuitem', { name: 'Tag it' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Tag' }).fill('v0.2');
  await answer(page, 'Tag it');
  await expect(git.one(/tag v0\.2/)).toBeVisible();
});

test('open changes wait on the shelf while another branch is on', async () => {
  const { page } = app;
  const git = screens.git(page);
  await page.keyboard.press(`${screens.mod}+Shift+B`);
  await page.getByRole('combobox', { name: 'Name of a branch' }).fill('bigger-cake');
  await page.keyboard.press('Enter');
  await answer(page, 'Make it and switch');
  await expect.poll(() => sh('branch', '--show-current').trim()).toBe('bigger-cake');
  expect(read()).toContain('cake.debug = true;');
  await page.keyboard.press(`${screens.mod}+Shift+B`);
  await git.branches.getByRole('option', { name: /main/ }).first().click();
  await app.shot('git-6-switch');
  await answer(page, 'Put them on the shelf');
  await expect.poll(() => sh('branch', '--show-current').trim()).toBe('main');
  expect(read()).not.toContain('debug');
  await git.page('Branches').click();
  const shelf = page.getByRole('region', { name: 'On the shelf' });
  await expect(shelf).toContainText('Before switching to main');
  await app.shot('git-7-branches');
  await shelf.getByRole('button', { name: 'Take down' }).click();
  await expect.poll(read).toContain('cake.debug = true;');
  await expect(shelf).toContainText('Empty.');
});

test('throwing a change away keeps it on the timeline', async () => {
  const { page } = app;
  const git = screens.git(page);
  await git.page('Changes').click();
  await git.row('oven.js').click();
  await git.changes('oven.js').getByRole('button', { name: 'Throw away the changes to this file' }).click();
  await answer(page, 'Throw away');
  await expect.poll(read).not.toContain('debug');
  await page.getByRole('button', { name: 'Show it there' }).click();
  const timeline = screens.timeline(page);
  await expect(page.getByRole('article')).toContainText('Before throwing away changes in oven.js');
  await app.shot('git-8-timeline');
  await timeline.goBack.click();
  await timeline.confirm.click();
  await expect.poll(read).toContain('cake.debug = true;');
  sh('checkout', '-q', '--', '.');
});

test('a pull with a clash is settled side by side, and goes to the server', async () => {
  const { page } = app;
  const git = screens.git(page);
  await theirs(OVEN.replace('target = 180', 'target = 220'), 'Very hot oven');
  await screens.workspace(page).view('Git').click();
  await page.getByRole('button', { name: 'More for the server' }).click();
  await page.getByRole('menuitem', { name: /^Look for new commits/ }).click();
  await page.getByRole('button', { name: 'Get 1' }).click();
  const settle = git.settle('oven.js');
  await expect(settle).toContainText('oven.target = 200;');
  await expect(settle).toContainText('oven.target = 220;');
  await app.shot('git-9-clash');
  await settle.getByRole('button', { name: 'Keep theirs' }).click();
  await expect(settle.getByRole('button', { name: 'Write the file' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Finish the merge' }).click();
  await page.getByRole('button', { name: 'Send 2' }).first().click();
  await expect(page.getByText('Same as the server')).toBeVisible();
  expect(read()).toContain('target = 220');
  expect(read()).toContain("'lemon'");
  expect(run(server, 'rev-parse', 'main')).toBe(sh('rev-parse', 'HEAD'));
  expect(sh('log', '-1', '--format=%B')).not.toContain('#');
});

test('a commit is taken out again with a new one', async () => {
  const { page } = app;
  const git = screens.git(page);
  await git.page('History').click();
  await git.one(/^Hotter oven, lemon icing/).click();
  await git.detail('Hotter oven, lemon icing').getByRole('button', { name: 'Take it out' }).click();
  await answer(page, 'Take it out');
  // Someone went on with one of its lines, so that one asks.
  await expect(git.settle('oven.js')).toContainText('from before that commit');
  await expect(page.getByText('Taking out Hotter oven, lemon icing')).toBeVisible();
  await app.shot('git-10-revert');
  await page.getByRole('button', { name: /^Give up/ }).click();
  await answer(page, 'Give up');
  await expect.poll(() => sh('status', '--porcelain')).toBe('');
  expect(existsSync(path.join(root, '.git/REVERT_HEAD'))).toBe(false);
  await write(`${read()}\nexport const plates = 4;\n`);
  sh('commit', '-qam', 'Plates');
  await git.page('History').click();
  await git.one(/^Plates/).click();
  await git.detail('Plates').getByRole('button', { name: 'Take it out' }).click();
  await answer(page, 'Take it out');
  await expect(git.one(/^Revert "Plates"/)).toBeVisible();
  expect(read()).not.toContain('plates');
});

test('a branch made in a terminal shows up, and removing it says how to get its commits back', async () => {
  const { page } = app;
  const git = screens.git(page);
  await git.page('Branches').click();
  const alone = sh('commit-tree', 'HEAD^{tree}', '-m', 'Alone').trim();
  sh('branch', 'alone', alone);
  await page.getByRole('button', { name: 'More for alone' }).click();
  await page.getByRole('menuitem', { name: 'Remove it' }).click();
  await answer(page, 'Remove it');
  await answer(page, 'Remove it anyway');
  await expect(page.getByRole('button', { name: 'More for alone' })).toBeHidden();
  expect(sh('branch', '--list', 'alone')).toBe('');
  await screens.workspace(page).view('Timeline').click();
  await screens
    .timeline(page)
    .stop(/^Removed branch alone, with 1 commit only it had/)
    .click();
  await expect(page.getByRole('article')).toContainText(`git branch alone ${alone}`);
  await app.shot('git-13-removed');
});

test('the editor marks what changed, and puts a line back', async () => {
  const { page } = app;
  await write(read().replace('target = 220', 'target = 10'));
  await page.keyboard.press(`${screens.mod}+P`);
  await page.keyboard.type('oven.js');
  await page.keyboard.press('Enter');
  const { code } = screens.editor(page);
  await expect(code).toContainText('target = 10');
  await page.locator('.cm-gitBar[data-kind="changed"]:visible').first().click();
  const peek = page.getByRole('region', { name: 'Changed since the last commit' });
  await expect(peek).toContainText('oven.target = 220;');
  await app.shot('git-11-editor');
  await peek.getByRole('button', { name: 'Put this back' }).click();
  await expect(code).toContainText('target = 220');
  await expect(page.locator('.cm-gitBar:visible')).toHaveCount(0);
  await page.keyboard.press(`${screens.mod}+S`);
  await expect.poll(() => sh('status', '--porcelain')).toBe('');
});

test('a project with git settings of its own waits for a yes', async () => {
  const { page } = app;
  const flag = path.join(home.folder, 'ran').replaceAll('\\', '/');
  const folder = path.join(home.documents, 'found');
  await mkdir(folder);
  run(folder, 'init', '-q', '-b', 'main');
  await writeFile(path.join(folder, 'a.txt'), 'a\n');
  run(folder, 'add', '-A');
  run(folder, '-c', 'user.name=x', '-c', 'user.email=x@x.x', 'commit', '-qm', 'Found');
  run(folder, 'config', 'core.fsmonitor', `touch '${flag}'; false`);
  await app.call('projects', 'open', folder);
  await expect(
    page
      .locator('header')
      .getByRole('button', { name: /^found/ })
      .first(),
  ).toBeVisible();
  // For a moment the old and the new workspace are both there.
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(1);
  await screens.workspace(page).view('Git').click();
  await expect(page.getByText('This project brought git settings of its own')).toBeVisible();
  await expect(page.getByText('every time git looks for changes')).toBeVisible();
  await app.shot('git-12-held');
  expect(existsSync(flag)).toBe(false);
  await page.getByRole('button', { name: 'Use these settings' }).click();
  await expect(screens.git(page).page('History')).toBeVisible();
  expect(app.problems).toEqual([]);
});

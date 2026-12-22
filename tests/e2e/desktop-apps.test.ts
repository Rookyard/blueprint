/**
 * Someone who has the Claude app and nothing on the PATH, and someone who has nothing at all. On
 * Windows the folders and programs come from `tests/windows/desktop-apps.ps1`, which starts this.
 */
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Detected } from '../../src/shared';
import { App, dropHome, type Home, makeHome } from './app';
import { PROGRAM, pretendComputer } from './pretend';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const windows = process.platform === 'win32';
const built = process.env.PRETEND_APPS ?? '';
test.skip(windows && !built, 'needs the folders tests/windows/desktop-apps.ps1 makes');

const program = async (folder: string, name: string, text: string) => {
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, name), text);
  await chmod(path.join(folder, name), 0o755);
};
/** A computer without a coding agent anywhere the app or a terminal would look. */
async function emptyComputer(home: Home): Promise<NodeJS.ProcessEnv> {
  const { env } = await pretendComputer(home);
  if (!windows) {
    await rm(path.join(home.folder, 'bin', 'claude'));
    return env;
  }
  return {
    ...process.env,
    FAKE_SIGNED_IN: env.FAKE_SIGNED_IN,
    LOCALAPPDATA: path.join(built, 'Local'),
    APPDATA: path.join(built, 'Roaming'),
  };
}
/** As far as the step of setup where agents are connected. */
async function toAgents(app: App) {
  const appearance = { opening: 'never', theme: 'day', motion: 'calm' };
  await app.call('settings', 'update', { name: 'Sam', setupDone: false, appearance });
  await app.page.reload();
  const setup = screens.setup(app.page);
  await setup.next.click();
  await setup.theme('Day').click();
  await setup.next.click();
}
const detect = async (app: App, kind: string) => (await app.call<Detected[]>('agents', 'detect', kind))[0];
/** The sign-in window goes away by itself once the program says that it worked. */
async function signedIn(app: App) {
  await expect(app.page.getByRole('dialog', { name: 'Sign in to Claude Code' })).toBeVisible();
  await expect(app.page.getByRole('dialog', { name: 'Sign in to Claude Code' })).toBeHidden({
    timeout: 40_000,
  });
  expect((await detect(app, 'claude-code'))?.signedIn).toBe('yes');
  expect(await connected(app)).toEqual(['claude-code']);
}
const connected = async (app: App) =>
  (await app.call<Array<{ id: string; kind: string }>>('agents', 'connected')).map((a) => a.kind);

let home: Home;
let app: App;
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app?.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});
const close = async () => {
  await app?.stop();
  if (home) await dropHome(home);
};

test.describe('with the Claude app', () => {
  let versions = '';
  test.beforeAll(async () => {
    home = await makeHome();
    const env = await emptyComputer(home);
    versions =
      process.platform === 'darwin'
        ? path.join(home.folder, 'user/Library/Application Support/Claude/claude-code')
        : path.join(home.folder, 'user/.config/Claude/claude-code');
    if (!windows) {
      await program(path.join(versions, '2.1.99'), 'claude', '#!/bin/sh\necho "2.1.99 (Claude Code)"\n');
      await program(path.join(versions, '2.1.355'), 'claude', PROGRAM);
      await mkdir(path.join(versions, '2.1.360'));
    }
    app = await App.start(home, env);
  });
  test.afterAll(close);

  test('setup offers the newest Claude Code that came with it', async () => {
    await toAgents(app);
    await expect(app.page.getByText('Came with the Claude app, but not signed in')).toBeVisible({
      timeout: 20_000,
    });
    await app.shot('60-came-with-the-app');
    const claude = await detect(app, 'claude-code');
    expect(claude).toMatchObject({ found: true, version: '2.1.355', from: 'desktop-app' });
    if (windows) {
      // The newest copy may not be started, so it's the one before that.
      const codex = await detect(app, 'codex');
      expect(codex).toMatchObject({ found: true, version: '0.179.0', from: 'desktop-app', signedIn: 'no' });
    }
  });
  test('signing in to it works like with any other', async () => {
    await app.page.getByRole('button', { name: 'Sign in to Claude Code' }).click();
    await signedIn(app);
  });
  test('it goes on working when the app updates and takes the old copy away', async () => {
    test.skip(windows, 'the stand-in on Windows can not talk');
    await rename(path.join(versions, '2.1.355'), path.join(versions, '2.1.401'));
    const [agent] = await app.call<Array<{ id: string }>>('agents', 'connected');
    expect(await app.call('agents', 'check', agent?.id)).toMatchObject({ ok: true });
  });
  test('a normal install that comes later goes first, without starting again', async () => {
    const own = windows
      ? path.join(built, 'Local/Microsoft/WinGet/Links')
      : path.join(home.folder, 'user/.local/bin');
    if (windows) {
      await mkdir(own, { recursive: true });
      const from =
        'Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude-code/2.1.355/claude.exe';
      await copyFile(path.join(built, from), path.join(own, 'claude.exe'));
    } else await program(own, 'claude', PROGRAM);
    const claude = await detect(app, 'claude-code');
    expect(path.dirname(claude?.program ?? '')).toBe(own);
    expect(claude?.from).toBeUndefined();
  });
});

test.describe('with nothing', () => {
  test.skip(windows, 'the maker’s own command would really run there');
  test.beforeAll(async () => {
    home = await makeHome();
    const env = await emptyComputer(home);
    const bin = path.join(home.folder, 'bin');
    await program(path.join(home.folder, 'shop'), 'claude', PROGRAM);
    // The commands from the catalog, with a maker that's on this computer.
    const script = [
      'echo "Setting up Claude Code..."',
      'mkdir -p "$HOME/.local/bin"',
      `cp "${path.join(home.folder, 'shop/claude')}" "$HOME/.local/bin/claude"`,
      'sleep 1',
      'echo "Claude Code 2.1.355 is installed."',
    ].join('\n');
    for (const name of ['curl', 'irm']) await program(bin, name, `#!/bin/sh\ncat <<'END'\n${script}\nEND\n`);
    await program(bin, 'iex', '#!/bin/sh\nexec /bin/sh\n');
    for (const name of ['curl', 'irm', 'iex']) {
      const { stdout } = spawnSync('/bin/bash', ['-lic', `command -v ${name}`], { env, encoding: 'utf8' });
      if (stdout.trim() !== path.join(bin, name)) throw new Error(`The real ${name} would run: ${stdout}`);
    }
    app = await App.start(home, env);
  });
  test.afterAll(close);

  test('it says where it looked', async () => {
    await toAgents(app);
    const { page } = app;
    await expect(page.getByText(/didn't find a coding agent it can use yet/)).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: 'Where it looked' }).click();
    await expect(page.getByText(path.join(home.folder, 'user/.local/bin'), { exact: true })).toBeVisible();
    await app.shot('61-where-it-looked');
    await page.getByRole('button', { name: 'Where it looked' }).click();
  });
  test('one press installs Claude Code, and the sign-in follows by itself', async () => {
    const { page } = app;
    await page.getByRole('button', { name: 'How to get Claude Code' }).click();
    await page.getByRole('button', { name: 'Install Claude Code here' }).click();
    await expect(page.getByRole('application', { name: 'Installing Claude Code' })).toBeVisible();
    await page.waitForTimeout(900);
    await app.shot('62-installing');
    const signIn = page.getByRole('button', { name: 'Sign in to Claude Code' });
    await expect(signIn).toBeFocused({ timeout: 30_000 });
    await app.shot('63-installed');
    await signIn.click();
    await signedIn(app);
    expect(app.problems).toEqual([]);
  });
});

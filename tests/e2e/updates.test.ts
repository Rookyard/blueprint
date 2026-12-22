/** New versions, up to the moment the installer would start. `tests/windows/update.ps1` goes on from there. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });
// The installed app would really install it.
test.skip(Boolean(process.env.BLUEPRINT_EXE), 'only for the app from out/');

const setup = Buffer.alloc(500_000, 'a new version ');
const sum = createHash('sha512').update(setup).digest('base64');
const FILE = 'Blueprint-Setup-9.0.0-x64.exe';
const feed = `version: 9.0.0
files:
  - url: ${FILE}
    sha512: ${sum}
    size: ${setup.length}
path: ${FILE}
sha512: ${sum}
releaseNotes: |
  - Boxes have doors now
`;

let home: Home;
let app: App;
let server: http.Server;
const asked: http.IncomingMessage[] = [];
/** Every other computer the app tried to reach. On Linux it goes through whatever these names point to. */
const elsewhere: string[] = [];
const PROXY = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY'];
const before = PROXY.map((name) => [name, process.env[name]] as const);

test.beforeAll(async () => {
  server = http.createServer((request, response) => {
    asked.push(request);
    const isFeed = /\/latest(-\w+)*\.yml/.test(request.url ?? '');
    response.end(isFeed ? feed : setup);
  });
  server.on('connect', (request, socket) => {
    elsewhere.push(request.url ?? '');
    socket.end('HTTP/1.1 403 No\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.BLUEPRINT_UPDATES_FROM = here;
  for (const name of PROXY) process.env[name] = here;
  home = await makeHome();
  app = await App.start(home);
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', theme: 'day' },
    updates: { mode: 'off' },
  });
  await app.pressClose();
  await app.closed;
});
test.afterAll(async () => {
  delete process.env.BLUEPRINT_UPDATES_FROM;
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await app?.stop();
  server.close();
  if (home) await dropHome(home);
});

test('switched off, nobody is asked anything', async () => {
  asked.length = 0;
  app = await App.start(home);
  await expect(screens.home(app.page).open).toBeVisible({ timeout: 20_000 });
  expect(await app.call('updates', 'state')).toEqual({ kind: 'off' });
  // By itself it would have looked after 15 seconds.
  await app.page.waitForTimeout(18_000);
  expect(asked.map((a) => a.url)).toEqual([]);
  expect(elsewhere).toEqual([]);
});

test('switched on, it gets the new version and tells nobody who it is for', async () => {
  await app.call('projects', 'openSample');
  await app.call('settings', 'update', { updates: { mode: 'auto' } });
  await expect.poll(() => app.call('updates', 'state')).toMatchObject({ kind: 'ready', version: '9.0.0' });
  expect(asked.map((a) => a.url?.replace(/\?.*/, ''))).toEqual([
    expect.stringMatching(/^\/latest/),
    `/${FILE}.blockmap`,
    `/${FILE}`,
  ]);
  expect(elsewhere).toEqual([]);
  for (const { headers } of asked) {
    expect(headers['user-agent']).toBe('Blueprint');
    expect(headers['accept-language']).toBe('en');
    expect(headers.cookie).toBeUndefined();
    expect(Object.keys(headers).filter((name) => /^x-|id|auth/.test(name))).toEqual([]);
  }
  expect(existsSync(path.join(home.data, '.updaterId'))).toBe(false);
});

test('the restart asks about unsaved work, and comes back in the same project', async () => {
  await screens.files(app.page).item('README.md').click();
  await screens.editor(app.page).code.focus();
  await app.page.keyboard.type('not saved yet ');
  void app.call('updates', 'restart').catch(() => {});
  const question = screens.question(app.page);
  await expect(question.box).toContainText('README.md');
  await question.cancel.click();
  await expect(question.box).toBeHidden();
  expect(await app.call('updates', 'state')).toMatchObject({ kind: 'ready' });

  void app.call('updates', 'restart').catch(() => {});
  await question.dontSave.click();
  expect(await app.closed).toBe(0);
  const log = await readFile(path.join(home.data, 'updates.log'), 'utf8');
  expect(log).toContain('installer again');

  app = await App.start(home);
  await expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });
  expect(await app.call('projects', 'current')).toMatchObject({ name: screens.PRACTICE });
});

test('an ordinary close puts it in without starting the app again', async () => {
  await expect
    .poll(() => app.call('updates', 'state'), { timeout: 30_000 })
    .toMatchObject({ kind: 'ready', version: '9.0.0' });
  await app.pressClose();
  expect(await app.closed).toBe(0);
  const log = await readFile(path.join(home.data, 'updates.log'), 'utf8');
  expect(log.trim().split('\n').at(-1)).toBe('installer once');
});

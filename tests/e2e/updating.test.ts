/**
 * The installed app finds a newer version, gets it, goes away, and comes back as the new one. Started by
 * `tests/windows/update.ps1`, which installs the old version and says where the newer one lies.
 */
import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { UpdateState } from '../../src/shared';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

const from = process.env.BLUEPRINT_UPDATE_TO ?? '';
const program = process.env.BLUEPRINT_EXE ?? '';
test.describe.configure({ mode: 'serial', timeout: 240_000 });
test.skip(process.platform !== 'win32' || !from || !program, 'only for tests/windows/update.ps1');

let home: Home;
let app: App;
let server: http.Server;
let newer: string;
let moments: unknown[];
const asked: string[] = [];
const ran = async () =>
  JSON.parse(await readFile(path.join(home.data, 'data/updates.json'), 'utf8').catch(() => '{}')).ran;

test.beforeAll(async () => {
  newer = /^version: (.+)$/m.exec(await readFile(path.join(from, 'latest.yml'), 'utf8'))?.[1]?.trim() ?? '';
  server = http.createServer((request, response) => {
    const name = path.basename(new URL(request.url ?? '/', 'http://x').pathname);
    asked.push(name);
    stat(path.join(from, name)).then(
      ({ size }) => {
        response.setHeader('Content-Length', size);
        createReadStream(path.join(from, name)).pipe(response);
      },
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.BLUEPRINT_UPDATES_FROM = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  // The installer starts the new version like a double-click does, so it only knows the usual folder.
  home = {
    ...(await makeHome()),
    data: path.join(process.env.APPDATA ?? '', path.basename(program, '.exe')),
  };
});
test.afterAll(async () => {
  delete process.env.BLUEPRINT_UPDATES_FROM;
  await app?.stop();
  server?.close();
  if (home) await dropHome(home);
});

test('the old version gets the new one by itself', async () => {
  app = await App.start(home);
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', theme: 'night' },
    updates: { mode: 'auto' },
  });
  await app.call('projects', 'openSample');
  ({ moments } = await app.call<{ moments: unknown[] }>('history', 'list', {}));
  expect(moments.length).toBeGreaterThan(0);
  let state: UpdateState | null = null;
  await expect
    .poll(
      async () => {
        state = await app.call<UpdateState>('updates', 'state');
        return state.kind === 'failed' ? state : state.kind;
      },
      { timeout: 150_000, intervals: [1000] },
    )
    .toBe('ready');
  expect(state).toMatchObject({ kind: 'ready', version: newer });
  expect(asked).toEqual(['latest.yml', expect.stringMatching(/Setup.*\.exe$/)]);
});

test('it goes away, and the new version starts by itself', async () => {
  void app.call('updates', 'restart').catch(() => {});
  expect(await app.closed).toBe(0);
  await expect.poll(ran, { timeout: 180_000, intervals: [1000] }).toBe(newer);
  // Closed like a person would, so that the next test can look inside.
  const name = path.basename(program);
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const list = () => spawnSync('tasklist', ['/fi', `imagename eq ${name}`, '/fo', 'csv', '/nh']).stdout;
  expect(String(list())).toContain(name);
  spawnSync('taskkill', ['/im', name]);
  await expect.poll(() => String(list()), { timeout: 30_000 }).not.toContain(name);
});

test('settings, the project and the timeline are still there', async () => {
  app = await App.start(home);
  await expect(screens.home(app.page).open).toBeVisible({ timeout: 30_000 });
  expect(await app.call('app', 'info')).toMatchObject({ version: newer });
  expect(await app.call('settings', 'get')).toMatchObject({ name: 'Sam', appearance: { theme: 'night' } });
  const [recent] = await app.call<Array<{ root: string; name: string }>>('projects', 'recent');
  expect(recent).toMatchObject({ name: screens.PRACTICE });
  await app.call('projects', 'open', recent?.root);
  const after = await app.call<{ moments: unknown[] }>('history', 'list', {});
  expect(after.moments.length).toBeGreaterThanOrEqual(moments.length);
  await mkdir('shots/e2e', { recursive: true });
  await app.shot('updated');
  await writeFile('shots/e2e/updated.txt', `${newer}\n${asked.join('\n')}\n`);
  expect(app.problems).toEqual([]);
});

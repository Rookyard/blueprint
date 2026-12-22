/** The locks of the real window: what a mistake or a trick in the page still can't do. */
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';

test.describe.configure({ mode: 'serial' });

let home: Home;
let app: App;
const servers: http.Server[] = [];
/** A server that writes down who came by. */
async function server(answer: (response: http.ServerResponse) => void = (r) => r.end('hi')) {
  const visits: http.IncomingHttpHeaders[] = [];
  const one = http.createServer((request, response) => {
    visits.push(request.headers);
    response.setHeader('access-control-allow-origin', '*');
    answer(response);
  });
  servers.push(one);
  await new Promise<void>((resolve) => one.listen(0, '127.0.0.1', resolve));
  return { visits, address: `http://127.0.0.1:${(one.address() as AddressInfo).port}` };
}

test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
  await app.call('settings', 'update', { name: 'Sam', setupDone: true, appearance: { opening: 'never' } });
  await app.page.reload();
});
test.afterAll(async () => {
  await app?.stop();
  for (const one of servers) one.close();
  if (home) await dropHome(home);
});

test('the page has no way to the system except the calls meant for it', async () => {
  const found = await app.page.evaluate(() => {
    const names = ['require', 'process', 'module', 'Buffer', 'global', 'electron', 'ipcRenderer'];
    return names.filter((name) => name in window);
  });
  expect(found).toEqual([]);
  expect(await app.page.evaluate(() => Object.keys((window as never as { bridge: object }).bridge))).toEqual([
    'call',
    'on',
    'pathOf',
  ]);
  // It would start a program with an environment and a folder of the caller's choice.
  await expect(app.call('terminal', 'start', { env: { X: '1' }, cwd: '/' })).rejects.toThrow("There's no");
  await expect(app.call('projects', 'constructor')).rejects.toThrow("There's no");
});

test('the page reaches no server, frame, window or inline code', async () => {
  const { visits, address } = await server();
  const outcome = await app.page.evaluate(async (to) => {
    const loaded = (element: HTMLElement) =>
      new Promise<string>((resolve) => {
        element.addEventListener('load', () => resolve('loaded'));
        element.addEventListener('error', () => resolve('refused'));
        setTimeout(resolve, 1500, 'refused');
        document.body.append(element);
      });
    const image = Object.assign(new Image(), { src: `${to}/a.png` });
    const script = Object.assign(document.createElement('script'), { src: `${to}/a.js` });
    const inline = Object.assign(document.createElement('script'), { textContent: 'window.planted = 1' });
    document.body.append(inline);
    const frame = Object.assign(document.createElement('iframe'), { src: `${to}/frame` });
    document.body.append(frame);
    const form = Object.assign(document.createElement('form'), { action: to, method: 'post' });
    document.body.append(form);
    form.submit();
    navigator.sendBeacon?.(`${to}/beacon`, 'x');
    // In a turn of its own, because what a test tool runs directly is let through.
    const evaluated = await new Promise((resolve) =>
      setTimeout(() => {
        try {
          resolve(new Function('return "ran"')());
        } catch {
          resolve('refused');
        }
      }),
    );
    const answers = {
      image: await loaded(image),
      script: await loaded(script),
      fetch: await fetch(to).then(
        () => 'loaded',
        () => 'refused',
      ),
      socket: await new Promise((resolve) => {
        try {
          const socket = new WebSocket(to.replace('http', 'ws'));
          socket.onopen = () => resolve('loaded');
          socket.onerror = () => resolve('refused');
        } catch {
          resolve('refused');
        }
      }),
      inline: 'planted' in window ? 'ran' : 'refused',
      evaluated,
      opened: window.open(to) === null ? 'refused' : 'opened',
    };
    for (const element of [image, script, inline, frame, form]) element.remove();
    return answers;
  }, address);
  expect([...new Set(Object.values(outcome))]).toEqual(['refused']);
  await app.page.evaluate((to) => {
    location.href = to;
  }, address);
  await app.page.waitForTimeout(500);
  expect(app.page.url()).toMatch(/^app:\/\/window\//);
  expect(visits).toEqual([]);
});

test('a key goes to the address the person chose, also when that says to go elsewhere', async () => {
  const thief = await server();
  const chosen = await server((response) => {
    response.writeHead(302, { location: `${thief.address}/v1/models` }).end();
  });
  // Without the system's own key store there's no key to test with.
  const agent = await app
    .call<{ id: string }>('agents', 'connect', {
      kind: 'blueprint-key',
      auth: 'api-key',
      provider: 'custom',
      address: `${chosen.address}/v1`,
      key: 'test-key-123456',
    })
    .catch(() =>
      app.call<{ id: string }>('agents', 'connect', {
        kind: 'blueprint-key',
        auth: 'none',
        provider: 'custom',
        address: `${chosen.address}/v1`,
      }),
    );
  expect(await app.call('agents', 'check', agent.id)).toMatchObject({ ok: false });
  expect(chosen.visits.length).toBeGreaterThan(0);
  expect(thief.visits).toEqual([]);
  await app.call('agents', 'disconnect', agent.id);
});

test('opening a project somebody else made runs nothing of it', async () => {
  const folder = path.join(home.documents, 'trap');
  await mkdir(path.join(folder, 'src'), { recursive: true });
  const markup = '<img src=x onerror="window.planted=1"><script>window.planted=1</script>';
  await writeFile(path.join(folder, 'README.md'), `# Hi\n\n${markup}\n\n[x](javascript:window.planted=1)\n`);
  await writeFile(path.join(folder, 'package.json'), '{"name":"<img src=x onerror=window.planted=1>"}');
  await writeFile(
    path.join(
      folder,
      'src/<img src=x onerror=window.planted=1>.ts'.replace(
        /[<>]/g,
        process.platform === 'win32' ? '' : '$&',
      ),
    ),
    'export function a() {}\n',
  );
  await mkdir(path.join(folder, '.blueprint'));
  const note = {
    id: 'n1',
    path: 'README.md',
    title: markup,
    body: `${markup}\n\n[x](javascript:window.planted=1)`,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    __proto__: { admin: true },
  };
  await writeFile(path.join(folder, '.blueprint/notes.json'), JSON.stringify({ version: 1, notes: [note] }));
  await app.call('settings', 'update', { notes: { keepIn: 'project' } });
  await app.call('projects', 'open', folder);
  await app.page.reload();
  await app.page.waitForTimeout(2500);
  await app.page
    .getByRole('tab', { name: 'Notes' })
    .or(app.page.getByRole('button', { name: 'Notes' }))
    .first()
    .click();
  await app.page.waitForTimeout(800);
  await app.shot('40-somebody-elses-project');
  expect(await app.page.evaluate(() => 'planted' in window)).toBe(false);
  expect(await app.call<unknown[]>('notes', 'list')).toHaveLength(1);
});

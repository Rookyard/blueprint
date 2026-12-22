/** The terminal, with a real shell: the part that differs most between Windows and everything else. */
import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import { mod, terminal } from './screens';

test.describe.configure({ mode: 'serial' });
const windows = process.platform === 'win32';

let home: Home;
let app: App;
/** What the newest terminal printed, without colors and cursor moves. */
const text = async () => {
  const [now] = (await app.call<Array<{ id: string }>>('terminal', 'list')).slice(-1);
  if (!now) return '';
  return stripVTControlCharacters(await app.call<string>('terminal', 'history', now.id)).replaceAll('\r', '');
};

test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', theme: 'night' },
  });
  await app.page.reload();
  await app.call('projects', 'openSample');
  await expect(terminal(app.page).toggle).toBeVisible();
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});

test('finds the shells of this computer', async () => {
  const shells = await app.call<Array<{ id: string; path: string }>>('terminal', 'shells');
  expect(shells.length).toBeGreaterThan(0);
  if (windows) expect(shells.map((s) => s.id)).toEqual(expect.arrayContaining(['powershell', 'cmd']));
});

test('opens with the keyboard, in the project folder, and runs what is typed', async () => {
  await terminal(app.page).toggle.click();
  await expect(terminal(app.page).tabs).toHaveCount(1);
  await expect.poll(text, { timeout: 30_000 }).toContain('Kettle');
  await terminal(app.page).screen.click();
  await app.page.keyboard.type(windows ? 'echo ("he" + "llo")' : 'echo he""llo');
  await app.page.keyboard.press('Enter');
  await expect.poll(text, { timeout: 20_000 }).toContain('hello');
  await app.shot('20-terminal');
});

test('fits the program to the panel', async () => {
  await app.page.keyboard.type(
    windows ? '"wide " + $Host.UI.RawUI.WindowSize.Width' : 'echo wide $(tput cols)',
  );
  await app.page.keyboard.press('Enter');
  await expect.poll(text).toMatch(/wide \d+/);
  const columns = Number(/wide (\d+)/.exec(await text())?.[1]);
  const box = await terminal(app.page).screen.boundingBox();
  expect(columns).toBeGreaterThan(((box?.width ?? 0) / 8) * 0.8);
  expect(columns).toBeLessThan((box?.width ?? 0) / 6);
});

test('copies what is selected and pastes it back', async () => {
  await app.page.keyboard.type('echo copied');
  await app.page.keyboard.press('Enter');
  await expect.poll(text).toContain('copied');
  await app.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+Shift+A');
  await app.page.keyboard.press(`${mod}+C`);
  await expect.poll(() => app.page.evaluate(() => navigator.clipboard.readText())).toContain('copied');
  await app.page.evaluate(() => navigator.clipboard.writeText('echo pas""ted\n'));
  await app.page.keyboard.press(`${mod}+V`);
  // The Enter at the end of a paste is left to the person.
  await app.page.waitForTimeout(500);
  await app.page.keyboard.press('Enter');
  await expect.poll(text).toContain('pasted');
});

test('has no accessibility problems a checker can find', async () => {
  expect(await app.barriers('[role="tablist"][aria-label="Terminals"]', '#terminal-screen')).toEqual([]);
});

test('ends every program inside when a tab closes', async () => {
  await terminal(app.page).new.click();
  await expect(terminal(app.page).tabs).toHaveCount(2);
  await expect.poll(text, { timeout: 30_000 }).toContain('Kettle');
  const mark = `e2e${Date.now()}`;
  await app.page.keyboard.type(`node -e "setInterval(() => {}, 1000)" ${mark}`);
  await app.page.keyboard.press('Enter');
  const running = () => {
    const list = windows
      ? spawnSync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            // One alone has no count of its own, a list always has.
            `@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*${mark}*').Count`,
          ],
          { encoding: 'utf8' },
        )
      : spawnSync('pgrep', ['-f', `setInterval.*${mark}`], { encoding: 'utf8' });
    const out = list.stdout.trim();
    // `pgrep` can't count on every system, but it gives each one a line.
    return windows ? Number(out || 0) : out.split('\n').filter(Boolean).length;
  };
  await expect.poll(running, { timeout: 20_000 }).toBeGreaterThan(0);
  await terminal(app.page).tabs.last().click({ button: 'middle' });
  await expect(terminal(app.page).tabs).toHaveCount(1);
  await expect.poll(running, { timeout: 15_000 }).toBe(0);
});

test('survives a program that prints without end', async () => {
  await terminal(app.page).screen.click();
  await app.page.keyboard.type(
    windows ? 'while ($true) { "runaway line of output" }' : 'yes runaway line of output',
  );
  await app.page.keyboard.press('Enter');
  await app.page.waitForTimeout(3000);
  expect((await text()).length).toBeLessThan(700_000);
  // Also on a Mac, where Command+C only copies.
  await app.page.keyboard.press('Control+C');
  const quiet = async () => {
    const before = await text();
    await app.page.waitForTimeout(400);
    return before === (await text());
  };
  await expect.poll(quiet, { timeout: 20_000 }).toBe(true);
});

test('closes itself after exit', async () => {
  await app.page.keyboard.type('exit');
  await app.page.keyboard.press('Enter');
  await expect(terminal(app.page).tabs).toHaveCount(0, { timeout: 15_000 });
  expect(app.problems).toEqual([]);
});

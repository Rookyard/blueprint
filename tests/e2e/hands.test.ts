/** Small things a hand does all day, on real files: the margin at another zoom, taking back a delete, dropping. */
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });
let home: Home;
let app: App;
const inProject = (...parts: string[]) => path.join(home.documents, screens.PRACTICE, ...parts);

test.beforeAll(async () => {
  home = await makeHome();
  app = await App.start(home);
  const appearance = { theme: 'night', opening: 'never', motion: 'calm' };
  await app.call('settings', 'update', { name: 'Sam', setupDone: true, appearance });
  await app.call('projects', 'openSample');
  await app.page.reload();
  await expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });
});
test.afterAll(async () => {
  await app?.stop();
  await dropHome(home);
});

test('a press on a line number takes that line, at every zoom', async () => {
  const { page } = app;
  // Its tab makes the list above longer, so the second click falls on another file.
  await screens.files(page).item('^main.tsx').dblclick();
  await expect(page.getByRole('region', { name: 'Open tabs' }).getByRole('listitem')).toHaveCount(2);
  const { code } = screens.editor(page);
  await expect(code).toContainText('import');
  for (const zoom of ['', '=', '=']) {
    if (zoom) await page.keyboard.press(`${screens.mod}+${zoom}`);
    await page.waitForTimeout(300);
    await page.locator('.cm-lineNumbers:visible .cm-gutterElement').filter({ hasText: /^3$/ }).click();
    // A narrow window hides these words, but they're still on the page.
    const third = (await code.locator('.cm-line').nth(2).textContent()) ?? '';
    await expect(page.getByText(`${third.length + 1} selected`)).toBeAttached();
  }
  await page.keyboard.press(`${screens.mod}+0`);
});

test('everything selected means the file, and the window stays where it is', async () => {
  const { page } = app;
  await screens.editor(page).code.focus();
  await page.keyboard.press(`${screens.mod}+A`);
  const size = (await readFile(inProject('src', 'main.tsx'), 'utf8')).replace(/\r\n/g, '\n').length;
  await expect(page.getByText(`${size} selected`)).toBeAttached();
  // Outside the text the same keys don't paint the whole window.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    getSelection()?.removeAllRanges();
  });
  await page.keyboard.press(`${screens.mod}+A`);
  expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('');
  const moved = await page.evaluate(() => {
    document.documentElement.scrollTop = 200;
    return document.documentElement.scrollTop;
  });
  expect(moved).toBe(0);
});

test('a folder that was deleted comes back whole, with a file nobody saved to the timeline yet', async () => {
  const { page } = app;
  const { item } = screens.files(page);
  const before = [...(await readdir(inProject('src', 'lib'))), 'just-made.ts'].sort();
  await writeFile(inProject('src', 'lib', 'just-made.ts'), 'export const made = 1;\n');
  await item('^lib').click();
  await item('^lib').press(process.platform === 'darwin' ? 'Meta+Backspace' : 'Delete');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => existsSync(inProject('src', 'lib'))).toBe(false);
  // The keyboard is on the next file already.
  await expect(item('^App.tsx')).toBeFocused();
  await page.keyboard.press(`${screens.mod}+Z`);
  await expect
    .poll(async () => (await readdir(inProject('src', 'lib')).catch(() => [])).sort(), { timeout: 15_000 })
    .toEqual(before);
  expect(await readFile(inProject('src', 'lib', 'just-made.ts'), 'utf8')).toBe('export const made = 1;\n');
});

test('nothing went wrong in the window on the way', () => {
  expect(app.problems).toEqual([]);
});

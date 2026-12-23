/**
 * Someone looks for a mistake in a small shop of their own: a breakpoint, a program that stops there,
 * what everything is worth, step by step through it, a question, another value, and the error at the end.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { App, dropHome, type Home, makeHome } from './app';
import * as screens from './screens';

test.describe.configure({ mode: 'serial' });

const FILES = {
  'package.json': '{ "name": "corner-shop", "type": "module" }\n',
  'src/price.js': `/** What one line of a receipt costs. */
export function priceOf(item) {
  const cents = item.cents * item.count;
  return cents;
}
`,
  'src/receipt.js': `import { priceOf } from './price.js';

export function receipt(items) {
  let total = 0;
  for (const item of items) {
    total += priceOf(item);
  }
  return \`Total \${total}\`;
}
`,
  'src/shop.js': `import { receipt } from './receipt.js';

const items = [
  { name: 'Assam', cents: 450, count: 2 },
  { name: 'Mint', cents: 300, count: 1 },
];
console.log(receipt(items));

function refund(order) {
  return order.receipt.total;
}
refund({});
`,
};
let home: Home;
let app: App;
let root: string;
test.beforeAll(async () => {
  home = await makeHome();
  root = path.join(home.documents, 'corner-shop');
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  app = await App.start(home);
  await app.call('settings', 'update', {
    name: 'Sam',
    setupDone: true,
    appearance: { opening: 'never', theme: 'day' },
  });
  await app.call('agents', 'connect', { kind: 'practice', auth: 'none' });
  await app.call('projects', 'open', root);
  await app.page.reload();
  await expect(screens.files(app.page).area).toBeVisible({ timeout: 20_000 });
});
test.afterAll(async () => {
  await app?.stop();
  if (home) await dropHome(home);
});
test.afterEach(async ({ browserName: _ }, info) => {
  if (info.status !== info.expectedStatus)
    await app.shot(`failed-${info.title.replace(/\W+/g, '-')}`).catch(() => {});
});
/** Opens a file by its name, and puts the cursor into the line with these words. */
async function goTo(name: string, words: string) {
  const { page } = app;
  await page.keyboard.press(`${screens.mod}+P`);
  await page.getByRole('combobox').last().fill(name);
  await page
    .getByRole('option', { name: new RegExp(name.replace('.', '\\.')) })
    .first()
    .click();
  await screens.editor(page).code.locator('.cm-line', { hasText: words }).first().click();
}

/** Moves the pointer onto these words in the line where the program stands. */
async function pointAt(words: string) {
  const line = screens.editor(app.page).code.locator('.cm-nowLine');
  const at = await line.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    // Token by token, because colors cut a line into pieces.
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const start = nodes
      .map((node) => node.data)
      .join('')
      .indexOf(text);
    let before = 0;
    for (const node of nodes) {
      if (start < before + node.length) {
        range.setStart(node, start - before);
        range.setEnd(node, start - before + 1);
        const { left, top, width, height } = range.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      }
      before += node.length;
    }
    throw new Error(`No "${text}" here`);
  }, words);
  await app.page.mouse.move(at.x - 3, at.y);
  await app.page.mouse.move(at.x, at.y);
}

test('F9 and F5 stop it where someone wants to look', async () => {
  const { page } = app;
  const { strip, dialog } = screens.debug(page);
  await goTo('receipt.js', 'total += ');
  await page.keyboard.press('F9');
  await expect(page.locator('.cm-stop').first()).toBeVisible();
  await page.keyboard.press('F5');
  // Nothing in this project says where it begins. The file that uses the others and that nothing uses does.
  await expect(dialog.getByRole('radio', { name: /src\/shop\.js/ })).toBeFocused();
  await app.shot('debug-start');
  await page.keyboard.press('Enter');
  await expect(strip).toContainText('Paused in receipt', { timeout: 20_000 });
  await expect(dialog).toBeHidden();
});

test('it shows what everything is worth, and what changed', async () => {
  const { page } = app;
  const { strip, value, way } = screens.debug(page);
  await expect(value('total')).toHaveAccessibleName('total: 0');
  await expect(value('item')).toContainText('Assam');
  await expect(way.getByRole('button').first()).toContainText('receipt');
  await page.keyboard.press('F5');
  await expect(value('total')).toHaveAccessibleName('total: 900, changed');
  await expect(value('item')).toContainText('Mint');
  await app.shot('debug-paused');

  await pointAt('item)');
  await expect(page.locator('.cm-tooltip').getByRole('tree')).toContainText('cents');
  await app.shot('debug-hover');

  await value('total').dblclick();
  await page.keyboard.type('1000');
  await page.keyboard.press('Enter');
  await expect(value('total')).toHaveAccessibleName(/^total: 1000/);
  await expect(strip).toContainText('Paused in receipt');
});

test('it goes into a function and out again, and the blueprint shows the way', async () => {
  const { page } = app;
  const { strip, value } = screens.debug(page);
  await strip.getByRole('button', { name: 'Show in the blueprint' }).click();
  const marked = page.locator('[data-mark="here"]:visible');
  await expect(marked).toContainText('receipt');
  await page.keyboard.press(screens.steps.into);
  await expect(strip).toContainText('Paused in priceOf');
  await expect(marked).toContainText('priceOf');
  await expect(marked).toHaveAccessibleName(/^Paused\. priceOf/);
  await expect(page.locator('[data-mark="way"]:visible').first()).toBeVisible();
  await app.shot('debug-blueprint');
  await strip.getByRole('button', { name: 'Show the code' }).click();
  await page.keyboard.press(screens.steps.over);
  await expect(value('cents')).toHaveAccessibleName('cents: 300, changed');
  await expect(strip).toContainText('line 4');
  await page.keyboard.press(screens.steps.out);
  await expect(strip).toContainText('Paused in receipt');
});

test('it answers questions', async () => {
  const { page } = app;
  const { said, prompt } = screens.debug(page);
  await prompt.fill('items.map((one) => one.name)');
  await prompt.press('Enter');
  await expect(said).toContainText('items.map((one) => one.name)');
  await expect(said.getByRole('treeitem').first()).toContainText('"Mint"');
  await prompt.fill('nobody');
  await prompt.press('Enter');
  await expect(said).toContainText('nobody is not defined');
  // Each question and each answer once.
  await expect(said.getByText('nobody', { exact: true })).toHaveCount(1);
  await expect(said.getByText(/nobody is not defined/)).toHaveCount(1);
  await app.shot('debug-asked');
});

test('it stops at the error nobody catches, and says it in plain words', async () => {
  const { page } = app;
  const { strip, said } = screens.debug(page);
  await page.keyboard.press('F5');
  await expect(strip).toContainText('Paused in refund');
  await expect(strip).toContainText('error');
  await expect(
    page.getByText('Something here is undefined, and the code asks it for total.').first(),
  ).toBeVisible();
  // The changed value made it into what the program wrote, and the line leads to where it was written.
  await expect(said).toContainText('Total 1300');
  await said.getByRole('button', { name: 'shop.js:7' }).click();
  await expect(page.locator('.cm-editor:visible')).toContainText('console.log');
  await app.shot('debug-error');
  await page.keyboard.press('Shift+F5');
  await expect(strip).toBeHidden();
});

test('a program may end in the middle of a question', async () => {
  const { page } = app;
  const { strip, said, prompt, values } = screens.debug(page);
  await page.keyboard.press('F5');
  await expect(strip).toContainText('Paused in receipt');
  await prompt.fill('process.exit(7)');
  await prompt.press('Enter');
  await expect(strip).toContainText('src/shop.js ended with an error');
  await expect(strip).toContainText('code 7');
  await expect(values).toBeHidden();
  await expect(prompt).toBeHidden();
  // What it was asked last is still there.
  await expect(said).toContainText('process.exit(7)');
  await strip.getByRole('button', { name: 'Close' }).click();
  await expect(strip).toBeHidden();
});

test('F5 twice is one program, and closing the project ends it', async () => {
  const { page } = app;
  const { strip } = screens.debug(page);
  await page.keyboard.press('F5');
  await page.keyboard.press('F5');
  await expect(strip).toContainText('Paused in receipt');
  const sessions = await app.call<Array<{ id: string }>>('debug', 'sessions');
  expect(sessions).toHaveLength(1);
  const answer = await app.call<{ value: string }>('debug', 'evaluate', sessions[0]?.id, 'process.pid', {});
  const alive = () => {
    try {
      return process.kill(Number(answer.value), 0);
    } catch {
      return false;
    }
  };
  expect(alive()).toBe(true);
  await app.call('projects', 'close');
  await expect.poll(alive).toBe(false);
  await expect(strip).toBeHidden();
  expect(app.problems).toEqual([]);
});

const python = ['python3', 'python'].find((name) => spawnSync(name, ['--version']).status === 0) ?? '';
const debugpy = python
  ? spawnSync(python, ['-c', 'import debugpy; print(debugpy.__path__[0])'], {
      encoding: 'utf8',
    }).stdout.trim()
  : '';
test('Python says what it needs, and then stops where someone wants to look', async () => {
  test.skip(!debugpy, 'There is no debugpy here');
  const { page } = app;
  const { strip, dialog, value, said } = screens.debug(page);
  const folder = path.join(home.documents, 'tea-times');
  await mkdir(folder);
  await writeFile(
    path.join(folder, 'steep.py'),
    `TEAS = {"Assam": 4, "Mint": 6}


def steep(name):
    minutes = TEAS[name]
    return minutes * 60


if __name__ == "__main__":
    print("steeps for", steep("Mint"))
    steep("Rooibos")
`,
  );
  const made = spawnSync(python, ['-m', 'venv', '--without-pip', path.join(folder, '.venv')], {
    encoding: 'utf8',
  });
  expect(made.status, made.stderr).toBe(0);
  await app.call('projects', 'open', folder);
  await expect(screens.files(page).item('steep.py')).toBeVisible({ timeout: 20_000 });
  await goTo('steep.py', 'return minutes');
  await page.keyboard.press('F9');
  await page.keyboard.press('F5');
  await expect(dialog).toContainText('needs debugpy');
  await expect(dialog.getByRole('button', { name: 'Run it' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Put it in the terminal' })).toBeVisible();
  await app.shot('debug-needs');
  await page.keyboard.press('Escape');

  const lib = path.join(folder, '.venv', process.platform === 'win32' ? 'Lib' : 'lib');
  const [version = ''] = process.platform === 'win32' ? [''] : await readdir(lib);
  await symlink(debugpy, path.join(lib, version, 'site-packages', 'debugpy'), 'junction');
  await page.keyboard.press('F5');
  await expect(dialog.getByRole('radio', { name: /steep\.py/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(strip).toContainText('Paused in steep', { timeout: 30_000 });
  await expect(value('minutes')).toHaveAccessibleName('minutes: 6');
  await page.keyboard.press(screens.steps.out);
  await page.keyboard.press('F5');
  await expect(strip).toContainText('error');
  await expect(page.getByText("There's no 'Rooibos' in what the code looks it up in.").first()).toBeVisible();
  await expect(value('name')).toHaveAccessibleName(/^name: 'Rooibos'/);
  await expect(value('minutes')).toBeHidden();
  await expect(said).toContainText('steeps for 360');
  await app.shot('debug-python');
  await page.keyboard.press('Shift+F5');
  await expect(strip).toBeHidden();
  expect(app.problems).toEqual([]);
});

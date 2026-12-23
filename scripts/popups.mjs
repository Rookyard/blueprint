/**
 * Everything that opens over the work, one after the other, with a picture of each.
 *
 *   node scripts/look.mjs --theme night --script scripts/popups.mjs
 *
 * ONLY=note,menu    some of them, by a part of their name
 * OUT=shots/popups  where the pictures go
 * CHECK=1           no pictures, only whether each one opens, fits the window and closes with Escape
 *
 * The smallest window: `--size 860x560`. Without movement: `--motion calm`.
 *
 * `src/renderer/ui/popups.test.ts` checks that every file that opens something has a line in here.
 */
import path from 'node:path';

const renderer = path.resolve(import.meta.dirname, '../src/renderer').replaceAll('\\', '/');
const url = (file) => `/@fs/${`${renderer}/${file}`.replace(/^\//, '')}`;
/** Calls a function of the app itself, for what takes a whole story to get to by hand. */
const call = (page, file, name, ...values) =>
  page.evaluate(async ([at, name, values]) => (await import(at))[name](...values), [url(file), name, values]);
const set = (page, file, store, state) =>
  page.evaluate(
    async ([at, store, state]) => (await import(at))[store].setState(state),
    [url(file), store, state],
  );
const view = (page, name) =>
  page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
const question = (page, asked) =>
  page.evaluate(
    async ([at, asked]) => void (await import(at)).askPerson(asked),
    [url('ui/Dialog.tsx'), asked],
  );
const moment = { id: 'm', kind: 'saved', title: 'Before the dial', label: null, at: Date.now(), files: [] };

/** `file` is where it's made. `at` is the room it opens in. */
export const popups = [
  // Over the sky
  {
    name: 'new-project',
    at: 'home',
    file: 'features/home/NewProject.tsx',
    open: async (page) => {
      await page.getByRole('button', { name: 'More ways to start' }).click();
      await page.getByRole('menuitem', { name: 'New project' }).click();
    },
  },
  {
    name: 'where-to-work',
    at: 'home',
    file: 'features/home/WhereToWork.tsx',
    open: (page) => page.getByRole('button', { name: 'Chat with your agents' }).click(),
  },
  {
    name: 'projects',
    at: 'home',
    query: { projects: 9 },
    file: 'features/home/ProjectList.tsx',
    open: (page) => call(page, 'features/home/projects.ts', 'showDialog', 'list'),
  },
  {
    name: 'connect-agent',
    at: 'home',
    file: 'features/agents/ConnectAgents.tsx',
    open: (page) => page.getByRole('button', { name: 'Connect an agent' }).first().click(),
  },
  {
    name: 'settings',
    at: 'home',
    file: 'features/settings/SettingsDialog.tsx',
    open: (page) =>
      page
        .getByRole('button', { name: /settings/i })
        .first()
        .click(),
  },
  {
    name: 'themes',
    at: 'home',
    file: 'features/settings/SettingsDialog.tsx',
    open: (page) => call(page, 'features/settings/public.tsx', 'openThemes'),
  },
  {
    name: 'home-menu',
    at: 'home',
    file: 'ui/Menu.tsx',
    open: (page) => page.getByRole('button', { name: 'More ways to start' }).click(),
  },
  {
    name: 'town-sign',
    at: 'home',
    query: { projects: 3 },
    file: 'features/home/Town.tsx',
    shows: 'nav [class*="card"]',
    open: (page) =>
      page.getByRole('navigation', { name: 'Your projects' }).getByRole('button').first().hover(),
  },

  // Over the work
  {
    name: 'write-note',
    file: 'features/notes/write/WriteDialog.tsx',
    open: async (page) => {
      await page
        .getByRole('treeitem', { name: /App\.tsx/ })
        .first()
        .click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Write a note' }).click();
    },
  },
  {
    name: 'note-where',
    file: 'features/notes/write/WriteDialog.tsx',
    open: (page) => call(page, 'features/notes/write/open.ts', 'writeNote', null),
  },
  {
    name: 'note-attach',
    file: 'features/notes/write/AttachDialog.tsx',
    open: (page) =>
      set(page, 'features/notes/write/open.ts', 'useAttaching', {
        note: { id: 'n', title: 'Whole seconds', body: '', kind: 'why', path: 'src/a.ts', symbolId: null },
      }),
  },
  {
    name: 'name-point',
    file: 'features/timeline/NamePoint.tsx',
    needs: 'Timeline',
    open: (page) => call(page, 'features/timeline/NamePoint.tsx', 'nameMoment', moment),
  },
  {
    name: 'allowed',
    wide: true,
    file: 'features/chat/Allowed.tsx',
    query: { agent: 'practice' },
    open: async (page) => {
      await page
        .getByRole('button', { name: /more for this conversation|more about|^more/i })
        .last()
        .click();
      await page.getByRole('menuitem', { name: /always allow/i }).click();
    },
  },
  {
    name: 'git-name',
    file: 'features/git/Prompt.tsx',
    open: (page) =>
      page.evaluate(
        async (at) =>
          void (await import(at)).askFor({
            title: 'A new branch',
            text: 'It starts from where you are now.',
            fields: [{ name: 'name', label: 'Name', code: true, placeholder: 'new-dial' }],
            yes: 'Make it',
          }),
        url('features/git/Prompt.tsx'),
      ),
  },
  {
    name: 'branches',
    file: 'features/git/BranchSwitcher.tsx',
    needs: 'Git',
    open: (page) => call(page, 'features/git/BranchSwitcher.tsx', 'openSwitcher'),
  },
  {
    name: 'run-what',
    file: 'features/debug/Start.tsx',
    open: (page) => call(page, 'features/debug/actions.ts', 'choose'),
  },
  {
    name: 'breakpoint',
    file: 'features/debug/Details.tsx',
    open: (page) =>
      set(page, 'features/debug/actions.ts', 'useDebugUi', {
        editing: { path: 'src/lib/steep.ts', line: 12, about: 'when' },
      }),
  },
  {
    name: 'save-first',
    file: 'app/closing.ts',
    open: (page) =>
      question(page, {
        art: 'note',
        title: 'Save your changes to steep.ts?',
        text: 'Your last changes are only here until you save them.',
        yes: 'Save',
        other: "Don't save",
      }),
  },
  {
    name: 'careful',
    file: 'ui/Dialog.tsx',
    open: (page) =>
      question(page, {
        title: 'Throw away the changes to steep.ts and 3 other files?',
        text: 'They stay on the timeline, so you can still go back.',
        yes: 'Throw them away',
        danger: true,
      }),
  },
  {
    name: 'news',
    file: 'features/updates/News.tsx',
    query: { update: 'news' },
    open: (page) =>
      page
        .getByRole('button', { name: /new in/i })
        .first()
        .click(),
  },
  {
    name: 'command-box',
    file: 'workspace/CommandBox.tsx',
    open: (page) => page.keyboard.press('Control+P'),
  },
  {
    name: 'box-menu',
    file: 'ui/Menu.tsx',
    open: (page) => page.locator('[data-box]:visible').first().click({ button: 'right' }),
  },
  {
    name: 'blueprint-find',
    file: 'features/blueprint/Find.tsx',
    shows: '[class*="results"]',
    open: async (page) => {
      await page.locator('[data-box]:visible').first().click();
      await page.keyboard.press('Control+F');
      await page.keyboard.type('te');
    },
  },
  {
    name: 'about-card',
    file: 'features/notes/hover/AboutLayer.tsx',
    shows: '[data-about-card]',
    open: async (page) => {
      await page.locator('[data-box]:visible').nth(1).focus();
      await page.keyboard.press('Alt+Enter');
    },
  },
  {
    name: 'choices',
    file: 'ui/Fields.tsx',
    at: 'home',
    shows: '[role="listbox"]',
    open: async (page) => {
      await call(page, 'features/settings/public.tsx', 'openSettings');
      await page.getByRole('dialog').getByText('Editor', { exact: true }).first().click();
      await page.getByRole('dialog').getByRole('combobox').first().click();
    },
  },
  {
    name: 'keys',
    // The settings are under it.
    under: 1,
    file: 'features/settings/Keyboard.tsx',
    at: 'home',
    open: async (page) => {
      await call(page, 'features/settings/public.tsx', 'openSettings');
      await page.getByRole('dialog').getByText('Keyboard', { exact: true }).first().click();
      const row = page.getByRole('button', { name: /^Change keys for/ }).first();
      await row.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('dialog', { name: /^Keys for/ }).waitFor();
    },
  },
  {
    name: 'tooltip',
    file: 'ui/Tooltip.tsx',
    shows: '[role="tooltip"]',
    open: (page) => page.locator('header').getByRole('button').nth(2).hover(),
  },
  {
    name: 'title',
    file: 'ui/Titles.tsx',
    shows: '[class*="tooltip"]',
    open: (page) => page.locator('[data-stage] [title]:visible').first().hover(),
  },
  {
    name: 'messages',
    file: 'ui/Toasts.tsx',
    shows: '[data-tone]',
    escapes: false,
    open: async (page) => {
      await page.evaluate(async (at) => {
        const { toast } = await import(at);
        toast('Your note is on TeaShelf.', { stays: true, action: { label: 'Show it', run: () => {} } });
        toast('Putting 4 files back', { stays: true, progress: 0.4 });
        toast("The server didn't answer.", {
          stays: true,
          tone: 'problem',
          hint: 'Check the connection, then try again.',
        });
      }, url('ui/Toasts.tsx'));
    },
  },
];

const FLOATS = '[role="dialog"]:not([data-about-card]):visible, [role="menu"]:visible';

export default async function run({ page, shot, open }) {
  page.setDefaultTimeout(4000);
  page.setDefaultNavigationTimeout(30_000);
  const only = process.env.ONLY?.split(',');
  const folder = process.env.OUT ?? 'shots/popups';
  const problems = [];
  let here = '';
  for (const popup of popups) {
    if (only && !only.some((part) => popup.name.includes(part))) continue;
    const at = popup.at ?? 'workspace';
    const room = JSON.stringify([at, popup.query, popup.needs]);
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    if (popup.wide && size.width < 1000) continue;
    try {
      if (room !== here || popup.query || popup.escapes === false) {
        await open({ at, ...popup.query });
        await page.waitForTimeout(at === 'home' ? 900 : 1800);
        // In a small window the chat lies over the work, and it's a dialog there too.
        if (size.width < 1000) await page.keyboard.press('Escape');
        // The project opens where it was left.
        if (at === 'workspace') await view(page, popup.needs ?? 'Blueprint');
        // Nothing that comes next was opened from that button, and nothing is under the pointer.
        await page.keyboard.press('Escape');
        await page.mouse.move(3, size.height - 3);
        await page.waitForTimeout(300);
        here = room;
      }
      const floats = page.locator(popup.shows ?? FLOATS);
      const before = popup.under ?? (await floats.count());
      await popup.open(page);
      const shown = floats.nth(before);
      await shown.waitFor({ timeout: 4000 });
      await page.waitForTimeout(350);
      const box = await shown.boundingBox();
      if (
        box &&
        (box.x < 0 || box.y < 0 || box.x + box.width > size.width || box.y + box.height > size.height)
      ) {
        problems.push(`${popup.name} doesn't fit: ${JSON.stringify(box)} in ${JSON.stringify(size)}`);
      }
      if (!process.env.CHECK) await shot(`${folder}/${popup.name}.png`);
      if (popup.escapes !== false) {
        await page.keyboard.press('Escape');
        await page.mouse.move(3, size.height - 3);
        await shown.waitFor({ state: 'hidden', timeout: 2000 });
        if (before > 0) here = '';
      }
    } catch (error) {
      problems.push(`${popup.name}: ${String(error).split('\n').slice(0, 3).join(' ')}`);
      here = '';
    }
  }
  console.log(
    problems.length > 0 ? `PROBLEMS\n${problems.join('\n')}` : 'Every one of them opens, fits and closes.',
  );
}

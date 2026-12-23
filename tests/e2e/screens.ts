/**
 * How the tests find things: by role and by the words people read. Every selector lives here, so when
 * a screen's words change, this is the only file to change.
 */
import type { Locator, Page } from '@playwright/test';

/** The practice project, in the documents folder. */
export const PRACTICE = 'Kettle';
export const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
/** A Mac shows the desktop with F11, so steps have other keys there. See `keys-mac.ts`. */
export const steps =
  process.platform === 'darwin'
    ? { over: "Meta+'", into: 'Meta+;', out: 'Meta+Shift+;' }
    : { over: 'F10', into: 'F11', out: 'Shift+F11' };

export const setup = (page: Page) => ({
  name: page.getByRole('textbox', { name: /call you|name/i }),
  next: page.getByRole('button', { name: 'Continue', exact: true }),
  /** The theme picker offers each theme by name. */
  theme: (name: string) => page.getByRole('radio', { name: new RegExp(`^${name}`, 'i') }).first(),
  practiceAgent: page.getByRole('button', { name: /practice agent/i }),
});

export const home = (page: Page) => ({
  words: page.getByRole('heading', { level: 1 }),
  open: page.getByRole('button', { name: 'Open a project', exact: true }),
  moreWays: page.getByRole('button', { name: 'More ways to start' }),
  practice: page.getByRole('menuitem', { name: 'Practice project' }),
  /** A project's building in the town. */
  recent: (name: string) =>
    page
      .getByRole('navigation', { name: 'Your projects' })
      .getByRole('button', { name: new RegExp(`^${name}`) }),
});

export const newProject = (page: Page) => {
  const area = page.getByRole('dialog', { name: 'New project' });
  return {
    area,
    menu: page.getByRole('menuitem', { name: 'New project' }),
    back: area.getByRole('button', { name: 'Back' }),
    name: area.getByRole('textbox', { name: 'Name' }),
    language: area.getByRole('textbox', { name: 'Language' }),
    baseplate: (words: string) =>
      area.getByRole('radiogroup', { name: 'Start on a baseplate' }).getByRole('radio', { name: words }),
    message: area.getByRole('textbox', { name: /^message/i }),
    create: area.getByRole('button', { name: 'Create project' }),
  };
};

export const workspace = (page: Page) => ({
  view: (name: string) =>
    page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}`) }),
  tab: (name: string) =>
    page
      .getByRole('region', { name: /open tabs/i })
      .or(page.getByRole('tablist'))
      .getByText(name)
      .first(),
  panel: (name: string | RegExp) => page.locator('header').getByRole('button', { name }).first(),
});

export const files = (page: Page) => {
  // Settings lists the keys for files under the same name.
  const area = page
    .getByRole('region', { name: 'Files', exact: true })
    .and(page.locator(':not([data-stage] *)'));
  return {
    area,
    item: (name: string): Locator => area.getByRole('treeitem', { name: new RegExp(name) }).first(),
  };
};

export const editor = (page: Page) => ({
  code: page.locator('.cm-content:visible').first(),
});

export const blueprint = (page: Page) => ({
  boxes: page.locator('[data-box]:visible'),
  box: (name: string) => page.locator('[data-box]:visible').filter({ hasText: name }).first(),
});

export const timeline = (page: Page) => {
  const line = page.getByRole('listbox', { name: /^changes/i });
  return {
    line,
    stop: (words: string | RegExp) => line.getByRole('option', { name: words }).first(),
    goBack: page
      .getByRole('article')
      .getByRole('button', { name: /^go back to here/i })
      .first(),
    confirm: page.getByRole('dialog').getByRole('button', { name: 'Go back to here' }),
  };
};

export const chat = (page: Page) => ({
  message: page
    .getByRole('textbox', { name: /^message/i })
    .or(page.getByRole('combobox', { name: /^message/i })),
  /** Things the practice agent offers to do. */
  suggestions: page.getByRole('button', { name: /second cup|favou?rite|rings twice/i }),
  question: page.getByRole('region', { name: /asks$/ }),
  /** The end of a turn: on the watch panel when it follows the agent, otherwise in the conversation. */
  done: page
    .getByRole('heading', { name: /is done$/ })
    .or(page.getByRole('region', { name: 'What changed' }))
    .first(),
});

export const terminal = (page: Page) => ({
  /** The button in the title bar. */
  toggle: page
    .locator('header')
    .getByRole('button', { name: /terminal/i })
    .first(),
  tabs: page.getByRole('tablist', { name: 'Terminals' }).getByRole('tab'),
  screen: page.locator('#terminal-screen'),
  new: page.getByRole('button', { name: 'New terminal' }),
  find: page.getByRole('textbox', { name: 'Find in this terminal' }),
});

export const question = (page: Page) => {
  const box = page.getByRole('dialog').or(page.getByRole('alertdialog'));
  return {
    box,
    save: box.getByRole('button', { name: /^save/i }),
    dontSave: box.getByRole('button', { name: /don.t save/i }),
    cancel: box.getByRole('button', { name: 'Cancel' }),
  };
};

/** The note that shows people around, and the tag that's left while they do something else. */
export const walkthrough = (page: Page) => {
  const region = page.getByRole('region', { name: /^Show me around/ });
  return {
    all: page.locator('[data-walkthrough]'),
    region,
    title: region.getByRole('heading'),
    /** The button that does it for them. */
    go: region.locator('[data-first-focus]'),
    putAway: page.locator('[data-walkthrough][data-folded]'),
  };
};

export const debug = (page: Page) => ({
  /** What to run. */
  dialog: page.getByRole('dialog', { name: 'What do you want to run?' }),
  /** Over the work, while something runs. */
  strip: page.getByRole('region', { name: 'Debugging' }),
  /** The panel on the right. */
  values: page.getByRole('tree', { name: 'Values' }),
  value: (name: string) =>
    page.getByRole('tree', { name: 'Values' }).getByRole('treeitem', { name: new RegExp(`^${name}:`) }),
  way: page.getByRole('list', { name: /^How it got here/ }),
  said: page.getByRole('log', { name: 'What the program says' }),
  prompt: page.locator('#debug-prompt'),
});
export const git = (page: Page) => {
  const list = page.getByRole('listbox', { name: 'Changed files' });
  const commits = page.getByRole('listbox', { name: /^commits/i });
  return {
    page: (name: 'Changes' | 'History' | 'Branches') =>
      page.getByRole('tablist', { name: 'Git' }).getByRole('tab', { name: new RegExp(`^${name}`) }),
    list,
    /** A file or a function in the list. `where` is the half it's in. */
    row: (name: string, where: 'in this commit' | 'not in it yet' = 'not in it yet') =>
      list.getByRole('option', { name: new RegExp(`^${name.replaceAll('.', '\\.')},.*${where}$`) }),
    /** The box in front of a row. */
    tick: (row: Locator) => row.locator('[data-tick]'),
    /** What changed in the file in front. */
    changes: (file: string) => page.getByRole('region', { name: `Changes in ${file}` }),
    line: (words: string) => page.getByRole('checkbox', { name: words }),
    title: page.getByRole('textbox', { name: 'What this commit does' }),
    commit: page.getByRole('button', { name: /^Commit (all )?\d/ }),
    commits,
    one: (title: string | RegExp) => commits.getByRole('option', { name: title }).first(),
    detail: (title: string) => page.getByRole('article', { name: `Commit: ${title}` }),
    /** The small blueprint of what a commit is about. */
    touches: page.getByRole('region', { name: /^What this commit touches/ }),
    /** The branch in the title bar. */
    branch: page.locator('header').getByRole('button', { name: /branch/i }),
    branches: page.getByRole('listbox', { name: 'Branches' }),
    settle: (file: string) => page.getByRole('region', { name: `Settle ${file}` }),
    message: (words: string | RegExp) => page.locator('[data-part="messages"]').getByText(words).first(),
  };
};

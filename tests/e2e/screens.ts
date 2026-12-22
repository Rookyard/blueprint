/**
 * How the tests find things: by role and by the words people read. Every selector lives here, so when
 * a screen's words change, this is the only file to change.
 */
import type { Locator, Page } from '@playwright/test';

/** The practice project, in the documents folder. */
export const PRACTICE = 'Kettle';
export const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

export const setup = (page: Page) => ({
  name: page.getByRole('textbox', { name: /name/i }),
  next: page.getByRole('button', { name: 'Continue', exact: true }),
  /** The theme picker offers each theme by name. */
  theme: (name: string) =>
    page
      .getByRole('radio', { name: new RegExp(name, 'i') })
      .or(page.getByRole('button', { name: new RegExp(`^${name}`, 'i') }))
      .first(),
  practiceAgent: page.getByRole('button', { name: /practice agent/i }),
});

export const home = (page: Page) => ({
  words: page.getByRole('heading', { level: 1 }),
  open: page.getByRole('button', { name: 'Open a project', exact: true }),
  moreWays: page.getByRole('button', { name: 'More ways to start' }),
  practice: page.getByRole('menuitem', { name: 'Practice project' }),
  recent: (name: string) => page.getByRole('button', { name: new RegExp(name) }).first(),
});

export const workspace = (page: Page) => ({
  view: (name: string) =>
    page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}`) }),
  goHome: page.getByRole('button', { name: 'Back to the home screen' }),
  tab: (name: string) =>
    page
      .getByRole('region', { name: /open tabs/i })
      .or(page.getByRole('tablist'))
      .getByText(name)
      .first(),
  panel: (name: string | RegExp) => page.locator('header').getByRole('button', { name }).first(),
  commandBox: page.getByRole('dialog').getByRole('combobox'),
});

export const files = (page: Page) => {
  const area = page.getByRole('region', { name: 'Files', exact: true });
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

export const timeline = (page: Page) => ({
  /** The stops along the line, newest first. */
  stop: (words: string | RegExp) =>
    page
      .getByRole('option', { name: words })
      .or(page.getByRole('listitem').filter({ hasText: words }))
      .first(),
  goBack: page.getByRole('button', { name: /^go back to here/i }).first(),
  confirm: page.getByRole('dialog').getByRole('button', { name: /go back/i }),
});

export const chat = (page: Page) => ({
  message: page.getByRole('combobox', { name: /^message/i }),
  /** Things the practice agent offers to do. */
  suggestions: page.getByRole('button', { name: /second cup|favou?rite|reset/i }),
  question: page.getByRole('region', { name: /asks$/ }),
  whatChanged: page.getByRole('region', { name: 'What changed' }),
});

export const terminal = (page: Page) => ({
  tabs: page.getByRole('tablist', { name: 'Terminals' }).getByRole('tab'),
  screen: page.getByRole('tabpanel'),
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

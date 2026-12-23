// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ApiClient, GitReady } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import type { GitStory } from '../../../web/pretend-git';
import { connectApi } from '../../api';
import { startGit, useGit } from '../../state/git';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { commandById } from '../../workspace/registry';
import './index';
import { Git } from './Git';
import { useGitView } from './store';

let client: ApiClient;
const git = () => useGit.getState().git as GitReady;
async function show(story: GitStory) {
  client = createMemoryApi({ git: story });
  connectApi(client);
  startGit();
  await client.projects.openSample();
  await waitFor(() => expect(useGit.getState().git.kind).not.toBe('no-project'));
  render(
    <UiProvider>
      <Git params={{}} tabId="t" visible />
      <Toasts />
    </UiProvider>,
  );
}
const list = () => screen.getByRole('listbox', { name: 'Changed files' });
const row = (name: RegExp) => within(list()).getByRole('option', { name });
const find = (name: RegExp) => screen.findByRole('option', { name });

beforeEach(() => {
  // The page has no size here, and a list that thinks it's 0 tall draws nothing.
  for (const name of ['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth']) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value: 900 });
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(async () => {
  await client.projects.close();
  cleanup();
  useGitView.setState({ page: 'changes', message: { title: '', body: '' }, again: false });
});

test('files go in the commit and out of it with the keyboard alone, and a commit takes only those', async () => {
  const user = userEvent.setup();
  await show('ready');
  const chosen = git().files.filter((f) => f.chosen).length;
  await find(/^import_teas.py/);
  await user.click(row(/^import_teas.py/));
  act(() => list().focus());
  await user.keyboard(' ');
  await waitFor(() => expect(git().files.filter((f) => f.chosen)).toHaveLength(chosen + 1));
  expect(git().files.find((f) => f.path === 'tools/import_teas.py')).toMatchObject({
    open: null,
    chosen: 'added',
  });
  // It moved to the other list and is still the one in front, so the same key takes it out again.
  await find(/^import_teas.py.*in this commit/);
  await user.keyboard(' ');
  await waitFor(() => expect(git().files.find((f) => f.path === 'tools/import_teas.py')?.chosen).toBeNull());

  await user.type(
    screen.getByRole('textbox', { name: 'What this commit does' }),
    'Count what was brewed today',
  );
  await user.keyboard('{Control>}{Enter}{/Control}');
  await waitFor(() => expect(git().files.some((f) => f.chosen)).toBe(false));
  const { commits } = await client.git.log({ limit: 1 });
  expect(commits[0]?.title).toBe('Count what was brewed today');
  // What wasn't chosen is still open.
  expect(git().files.map((f) => f.path)).toContain('tools/import_teas.py');
  expect(screen.getByRole('textbox', { name: 'What this commit does' })).toHaveProperty('value', '');
});

test('asking for the history by command brings the keyboard to it', async () => {
  await show('ready');
  await find(/^import_teas.py/);
  // The page itself is known by the frame around it, which isn't here.
  document.body.dataset.view = 'git';
  const rects = vi.spyOn(Element.prototype, 'getClientRects');
  rects.mockReturnValue([{}] as unknown as DOMRectList);
  await act(async () => void commandById('git.history')?.run());
  await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Commits/));
  await act(async () => void commandById('git.changes')?.run());
  await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Changed files'));
  rects.mockRestore();
  delete document.body.dataset.view;
});

test('a commit without words asks for them instead of being made', async () => {
  const user = userEvent.setup();
  await show('ready');
  const before = git().head;
  await user.click(await screen.findByRole('button', { name: /^Commit 3 files/ }));
  const title = screen.getByRole('textbox', { name: 'What this commit does' });
  expect(title.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(title);
  expect(git().head).toBe(before);
});

test('throwing changes away asks first, and says where they can be found', async () => {
  const user = userEvent.setup();
  await show('ready');
  await user.click(await find(/^steep.ts.*not in it yet/));
  const old = (await client.files.read('src/lib/steep.ts')).text;
  act(() => list().focus());
  await user.keyboard('{Delete}');
  const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'));
  expect(dialog.textContent).toContain('The timeline keeps');
  await user.click(within(dialog).getByRole('button', { name: 'Throw away' }));
  expect(await screen.findByText('The timeline kept it.')).toBeTruthy();
  expect((await client.files.read('src/lib/steep.ts')).text).not.toBe(old);
});

test('the history shows a commit with its files, and finds others by their words', async () => {
  const user = userEvent.setup();
  await show('ready');
  await user.click(screen.getByRole('tab', { name: 'History' }));
  const newest = await find(/you're here/);
  expect(newest.getAttribute('aria-selected')).toBe('true');
  expect(newest.getAttribute('aria-label')).toContain('not on the server');
  await user.type(screen.getByRole('textbox', { name: 'Search commits' }), 'five seconds');
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
  await user.click(screen.getByRole('option', { name: /Round steeping times/ }));
  await screen.findByRole('article', { name: /Round steeping times/ });
  const files = await screen.findByRole('navigation', { name: 'Files in this commit' });
  const steep = within(files).getByRole('button', { name: /steep.ts/ });
  await user.click(steep);
  expect(steep.getAttribute('aria-current')).toBe('true');
  await screen.findByRole('region', { name: 'Changes in steep.ts' });
  await user.clear(screen.getByRole('textbox', { name: 'Search commits' }));
  await user.type(screen.getByRole('textbox', { name: 'Search commits' }), 'nothing like this');
  await screen.findByText('No commit fits this');
});

test('branches: switching with open changes asks what happens to them', async () => {
  const user = userEvent.setup();
  await show('ready');
  await user.click(screen.getByRole('tab', { name: 'Branches' }));
  const branches = await screen.findByRole('region', { name: 'On this computer' });
  await within(branches).findByText('favorite-tea');
  const shelf = git().shelf.length;
  await user.click(within(branches).getAllByRole('button', { name: 'Switch' })[0]!);
  await user.click(await screen.findByRole('button', { name: 'Put them on the shelf' }));
  await waitFor(() => expect(git().branch).toBe('favorite-tea'));
  expect(git().shelf).toHaveLength(shelf + 1);
  expect(git().files.filter((f) => f.open !== 'new')).toHaveLength(0);
});

test('a clash is settled piece by piece, and nothing is written before the last one', async () => {
  const user = userEvent.setup();
  await show('clash');
  await waitFor(() => expect(git().files.some((f) => f.clash)).toBe(true));
  const file = git().files.find((f) => f.clash)!;
  const marks = (await client.files.read(file.path)).text;
  const finish = await screen.findByRole('button', { name: 'Finish the merge' });
  expect(finish).toHaveProperty('disabled', true);
  await user.click(await screen.findByRole('button', { name: 'Keep theirs' }));
  expect((await client.files.read(file.path)).text).toBe(marks);
  await user.click(screen.getByRole('button', { name: 'Choose again' }));
  await user.click(screen.getByRole('button', { name: 'Keep yours' }));
  await user.click(screen.getByRole('button', { name: 'Write the file' }));
  await waitFor(() => expect(git().files.some((f) => f.clash)).toBe(false));
  const { text } = await client.files.read(file.path);
  expect(text).toContain('strong: 1.3,');
  expect(text).not.toMatch(/<<<<<<<|=======|>>>>>>>|strong: 1.4/);
  await user.click(screen.getByRole('button', { name: 'Finish the merge' }));
  await waitFor(() => expect(git().middle).toBeUndefined());
});

test.each([
  ['no-program', "Git isn't on this computer"],
  ['no-repository', /doesn't use git yet/],
  ['held', 'This project brought git settings of its own'],
  ['clean', 'Everything is in a commit'],
] satisfies Array<[GitStory, string | RegExp]>)('says what to do when it is %s', async (story, words) => {
  await show(story);
  await screen.findByText(words);
  expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
});

test('starting, saying yes to settings and signing lead to the real screen', async () => {
  const user = userEvent.setup();
  await show('held');
  expect((await screen.findByText(/core.fsmonitor/)).textContent).toContain('tools/watch.sh');
  await user.click(screen.getByRole('button', { name: 'Use these settings' }));
  await waitFor(() => expect(git().kind).toBe('ready'));
});

test('without a name there are two fields where the commit would be', async () => {
  const user = userEvent.setup();
  await show('nameless');
  const form = await screen.findByRole('form', { name: 'Who signs your commits' });
  await user.clear(within(form).getByRole('textbox', { name: 'Name' }));
  await user.click(within(form).getByRole('button', { name: 'Sign with this' }));
  expect(git().me).toBeUndefined();
  await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Ada');
  await user.type(within(form).getByRole('textbox', { name: 'Email' }), 'ada@example.com');
  await user.click(within(form).getByRole('button', { name: 'Sign with this' }));
  await waitFor(() => expect(git().me?.name).toBe('Ada'));
  await screen.findByRole('textbox', { name: 'What this commit does' });
});

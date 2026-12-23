// @vitest-environment happy-dom
import { startCompletion } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings, type SymbolNode } from '../../../shared';
import { useGraph } from '../../state/graph';
import { useNotes } from '../../state/notes';
import { useSettings } from '../../state/settings';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { goTo, openView, resetWorkspace, useWorkspace } from '../../workspace/store';
import './index';
import { unsavedWork } from './buffers';
import { drafts, MemoryDrafts } from './buffers/drafts';
import { offerLeftovers } from './buffers/leftovers';
import { Editor } from './Editor';
import { openEditors } from './plug';
import { agent, fakeApi, settle } from './testing/fake-api';
import { activeSession } from './view/commands';
import { showUsesAt } from './view/jump';

const path = 'src/tea.ts';
const text = `const base = 5;

/** Adds water. */
export function pour(cups: number) {
  return base * cups;
}

export function brew() {
  return pour(2);
}
`;
const symbol = (name: string, line: number, last: number): SymbolNode => ({
  id: `${path}#${name}`,
  name,
  kind: 'function',
  path,
  range: { start: { line, column: 0 }, end: { line: last, column: 1 } },
  nameRange: { start: { line, column: 16 }, end: { line, column: 16 + name.length } },
  params: [],
  signature: `${name}()`,
  exported: true,
  async: false,
  lines: last - line + 1,
  bodyHash: name,
});
let fake: ReturnType<typeof fakeApi>;

function fillGraph() {
  const pour = symbol('pour', 4, 6);
  const brew = symbol('brew', 8, 10);
  const wire = {
    id: 'w',
    from: brew.id,
    to: pour.id,
    kind: 'calls' as const,
    sites: [{ start: { line: 9, column: 9 }, end: { line: 9, column: 16 } }],
    certainty: 'sure' as const,
  };
  useGraph.setState({
    graph: {
      version: 1,
      status: 'ready',
      files: {
        [path]: {
          path,
          language: 'typescript',
          lines: 11,
          symbols: [pour.id, brew.id],
          imports: [],
          packages: [],
        },
      },
      symbols: { [pour.id]: pour, [brew.id]: brew },
      wires: { w: wire },
      areas: [],
    },
    out: new Map([[brew.id, [wire]]]),
    into: new Map([[pour.id, [wire]]]),
  });
  fake.help.symbols = [pour, brew];
}
async function openTab(options: { preview?: boolean } = {}) {
  let id = '';
  act(() => {
    id = openView('editor', { path }, options) ?? '';
  });
  render(
    <UiProvider>
      <Editor params={{ path }} tabId={id} visible />
    </UiProvider>,
  );
  await waitFor(() => expect(activeSession()?.view).toBeTruthy());
  const view = activeSession()?.view as EditorView;
  await act(() => settle(10));
  return { id, view };
}
const put = (view: EditorView, word: string, offset = 1) =>
  act(() => view.dispatch({ selection: { anchor: view.state.doc.toString().lastIndexOf(word) + offset } }));
const tab = (id: string) => useWorkspace.getState().tabs[id];

beforeEach(() => {
  drafts.store = new MemoryDrafts();
  fake = fakeApi({ [path]: text, 'src/other.ts': 'import { pour } from "./tea";\npour(3);\n' });
  useSettings.setState(defaultSettings(), true);
  useNotes.setState({ notes: {} });
  resetWorkspace();
  fillGraph();
});
afterEach(async () => {
  cleanup();
  await settle(5);
});

it('opens a file with its path and colors', async () => {
  const { view } = await openTab();
  expect(view.state.doc.toString()).toBe(text);
  expect(screen.getByRole('button', { name: 'tea.ts' })).toBeTruthy();
  await waitFor(() => expect(view.dom.querySelector('.c-keyword')).toBeTruthy());
});

it('shows the dot, stays open after the first letter, and saves with Ctrl+S', async () => {
  const user = userEvent.setup();
  const { id, view } = await openTab({ preview: true });
  expect(tab(id)?.preview).toBe(true);
  act(() => view.dispatch({ changes: { from: 0, insert: '// hello\n' }, userEvent: 'input.type' }));
  expect(tab(id)).toMatchObject({ dirty: true, preview: false });
  expect(unsavedWork.unsaved()).toEqual([{ id: path, name: 'tea.ts', where: 'src', tabs: [id] }]);
  view.focus();
  await user.keyboard('{Control>}s{/Control}');
  await waitFor(() => expect(tab(id)?.dirty).toBe(false));
  expect(fake.disk.get(path)).toBe(`// hello\n${text}`);
});

it('saves by itself when the person wants that', async () => {
  useSettings.setState((s) => ({ editor: { ...s.editor, autosave: true } }));
  const { view } = await openTab();
  act(() => view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' }));
  await waitFor(() => expect(fake.disk.get(path)).toBe(`x${text}`), { timeout: 3000 });
});

it('marks what an agent changed and leaves the keyboard alone', async () => {
  const { view } = await openTab();
  view.focus();
  const focused = document.activeElement;
  await act(async () => {
    fake.write(path, text.replace('base * cups', 'base * cups * 2'));
    await settle(10);
  });
  const marked = [...view.dom.querySelectorAll('.cm-theirs')].map((e) => e.textContent);
  expect(marked).toEqual(['  return base * cups * 2;']);
  expect(document.activeElement).toBe(focused);
});

it('lets the person choose when both changed one line, and saves the choice', async () => {
  const user = userEvent.setup();
  const { view } = await openTab();
  const from = text.indexOf('cups;');
  act(() => view.dispatch({ changes: { from, to: from + 4, insert: 'mine' }, userEvent: 'input.type' }));
  await act(async () => {
    fake.write(path, text.replace('base * cups;', 'base * theirs;'));
    await settle(10);
  });
  await user.click(screen.getByRole('button', { name: 'Compare and choose' }));
  expect((screen.getByRole('button', { name: 'Keep these and save' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  await user.click(screen.getAllByRole('radio')[1] as HTMLElement);
  await user.click(screen.getByRole('button', { name: 'Keep these and save' }));
  await waitFor(() => expect(fake.disk.get(path)).toBe(text.replace('base * cups;', 'base * theirs;')));
  expect(screen.queryByRole('button', { name: 'Compare and choose' })).toBeNull();
});

it('finds, counts and replaces', async () => {
  const user = userEvent.setup();
  const { view } = await openTab();
  // A file opens where the cursor was, and looking for something starts there.
  act(() => view.dispatch({ selection: { anchor: 0 } }));
  view.focus();
  await user.keyboard('{Control>}h{/Control}');
  await user.type(await screen.findByRole('textbox', { name: 'Find in this file' }), 'pour');
  await waitFor(() => expect(screen.getByText('1 of 2')).toBeTruthy());
  await user.type(screen.getByRole('textbox', { name: 'Replace with' }), 'fill');
  await user.click(screen.getByRole('button', { name: 'Replace all' }));
  expect(view.state.doc.toString()).toBe(text.replaceAll('pour', 'fill'));
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: 'tea.ts' })).toBeTruthy();
});

it('goes to where a function is now, also with unsaved lines above it', async () => {
  const { view } = await openTab();
  act(() => view.dispatch({ changes: { from: 0, insert: '\n\n\n' }, userEvent: 'input.type' }));
  act(() => goTo({ symbolId: `${path}#brew` }));
  await waitFor(() => {
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    expect(line.text).toBe('export function brew() {');
  });
});

it("goes to where a wire's place in the saved file is now", async () => {
  const { view } = await openTab();
  act(() => view.dispatch({ changes: { from: 0, insert: '\n\n\n' }, userEvent: 'input.type' }));
  const [site] = useGraph.getState().graph.wires.w?.sites ?? [];
  act(() => goTo({ path, range: site, saved: true }));
  await waitFor(() => {
    const { from } = view.state.selection.main;
    expect(view.state.sliceDoc(from, from + 7)).toBe('pour(2)');
  });
});

it('says what a function connects to, and lists its uses', async () => {
  const user = userEvent.setup();
  const { view } = await openTab();
  put(view, 'base * cups');
  expect(view.dom.querySelector('.cm-lens')?.textContent).toBe('used by 1');
  put(view, 'pour(2)');
  await act(() => showUsesAt(view) as Promise<void>);
  const list = await screen.findByRole('listbox', { name: 'Uses of pour' });
  expect(list.textContent).toContain('return pour(2);');
  await user.keyboard('{Enter}');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('goes to a definition in another file with F12', async () => {
  const user = userEvent.setup();
  fake.help.definition = [
    { path: 'src/other.ts', range: { start: { line: 1, column: 9 }, end: { line: 1, column: 13 } } },
  ];
  const { view } = await openTab();
  put(view, 'pour(2)');
  view.focus();
  await user.keyboard('{F12}');
  await waitFor(() =>
    expect(Object.values(useWorkspace.getState().tabs).map((t) => t.key)).toContain('editor:src/other.ts'),
  );
});

it('shows notes beside the function they are about', async () => {
  const { view } = await openTab();
  const at = new Date().toISOString();
  act(() =>
    useNotes.setState({
      notes: {
        n1: {
          id: 'n1',
          path,
          symbolId: `${path}#pour`,
          symbolName: 'pour',
          kind: 'why',
          title: 'Why five',
          body: '',
          author: agent,
          createdAt: at,
          updatedAt: at,
          state: 'fresh',
          done: false,
        },
      },
    }),
  );
  await waitFor(() =>
    expect(view.dom.querySelector('.cm-aboutMark')?.getAttribute('aria-label')).toBe('1 note about pour'),
  );
  act(() => useSettings.setState((s) => ({ editor: { ...s.editor, margins: false } })));
  expect(view.dom.querySelector('.cm-aboutMark')).toBeNull();
});

it('underlines problems and lists them', async () => {
  const user = userEvent.setup();
  fake.help.diagnostics = [
    {
      path,
      range: { start: { line: 5, column: 9 }, end: { line: 5, column: 13 } },
      severity: 'error',
      message: 'base is a word.',
      source: 'test',
    },
  ];
  const { view } = await openTab();
  await waitFor(() => expect(view.dom.querySelector('.cm-problem-error')?.textContent).toBe('base'), {
    timeout: 2000,
  });
  await user.click(screen.getByRole('button', { name: '1 problem in this file' }));
  expect((await screen.findByRole('menuitem')).textContent).toContain('base is a word.');
});

it('offers what the project knows, with unsaved text already told', async () => {
  fake.help.complete = [{ label: 'pourSlowly', kind: 'function', detail: '() => void' }];
  const { view } = await openTab();
  act(() => {
    view.dispatch({ changes: { from: 0, insert: 'po' }, selection: { anchor: 2 }, userEvent: 'input.type' });
    startCompletion(view);
  });
  await waitFor(() =>
    expect(document.querySelector('.cm-tooltip-autocomplete')?.textContent).toContain('pourSlowly'),
  );
  expect(fake.help.drafts.at(-1)).toEqual([path, `po${text}`]);
});

it('gives a clear page for a file that is not text, and one that is gone', async () => {
  fake.disk.set(path, 'a\0b');
  act(() => void openView('editor', { path }));
  render(
    <UiProvider>
      <Editor params={{ path }} tabId="t" visible />
    </UiProvider>,
  );
  expect(await screen.findByRole('heading', { name: "tea.ts isn't text" })).toBeTruthy();
  cleanup();
  await settle(5);
  fake.disk.delete(path);
  render(
    <UiProvider>
      <Editor params={{ path }} tabId="t" visible />
    </UiProvider>,
  );
  expect(await screen.findByRole('heading', { name: "tea.ts isn't in the project anymore" })).toBeTruthy();
});

it('keeps text when a tab closes without saving, and offers it back', async () => {
  const { view } = await openTab();
  act(() => view.dispatch({ changes: { from: 0, insert: 'kept ' }, userEvent: 'input.type' }));
  cleanup();
  await settle(20);
  expect(fake.disk.get(path)).toBe(text);
  const again = await openTab();
  expect(again.view.state.doc.toString()).toBe(`kept ${text}`);
  expect(screen.getByText('Your text from last time is back.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Use the file as it is' }));
  expect(again.view.state.doc.toString()).toBe(text);
});

it('offers text from last time that no tab shows, and only when it says something new', async () => {
  const draft = { projectId: 'none', baseText: 'old', baseHash: 'x', at: new Date().toISOString() };
  // The file it was for is gone, so nobody would find it in the organizer.
  await drafts.store.write({ ...draft, path: 'src/removed.ts', text: 'an evening of work' });
  await drafts.store.write({ ...draft, path, text });
  await drafts.store.write({ ...draft, projectId: 'other', path: 'src/z.ts', text: 'not ours' });
  render(
    <UiProvider>
      <Toasts />
    </UiProvider>,
  );
  await act(() => offerLeftovers('none'));
  expect(screen.getByText('removed.ts has changes you never saved.')).toBeTruthy();
  expect(await drafts.store.paths('none')).toEqual(['src/removed.ts']);
  await userEvent.click(screen.getByRole('button', { name: 'Open it' }));
  const [opened] = Object.values(useWorkspace.getState().tabs);
  expect(opened?.params).toMatchObject({ path: 'src/removed.ts' });
});

it('stays quiet while someone writes a comment', async () => {
  fake.help.complete = [{ label: 'pourSlowly', kind: 'function' }];
  const { view } = await openTab();
  await waitFor(() => expect(view.dom.querySelector('.c-comment')).toBeTruthy());
  const at = text.indexOf('water') + 5;
  act(() =>
    view.dispatch({
      changes: { from: at, insert: ' po' },
      selection: { anchor: at + 3 },
      userEvent: 'input.type',
    }),
  );
  await act(() => settle(150));
  expect(document.querySelector('.cm-tooltip-autocomplete')).toBeNull();
});

it('leaves the place where a thing is made out of its uses', async () => {
  const user = userEvent.setup();
  const range = (line: number, column: number) => ({
    start: { line, column },
    end: { line, column: column + 4 },
  });
  fake.help.references = [
    { path, range: range(4, 16) },
    { path, range: range(9, 9) },
    { path: 'src/other.ts', range: range(2, 0) },
  ];
  const { view } = await openTab();
  put(view, 'pour(cups');
  await act(() => showUsesAt(view) as Promise<void>);
  const list = await screen.findByRole('listbox', { name: 'Uses of pour' });
  expect(within(list).getAllByRole('option')).toHaveLength(2);
  expect(list.textContent).toContain('pour(3);');
  await user.keyboard('{Escape}');
});

it('keeps the words that were looked for when replacing starts from the bar', async () => {
  const user = userEvent.setup();
  await openTab();
  act(() => activeSession()?.openBar('find'));
  const field = await screen.findByRole('textbox', { name: 'Find in this file' });
  await user.clear(field);
  await user.type(field, 'cup');
  // The match that shows is selected in the file. It isn't what they typed.
  act(() => activeSession()?.view?.dispatch({ selection: { anchor: 0, head: 5 } }));
  act(() => activeSession()?.openBar('replace'));
  expect((field as HTMLInputElement).value).toBe('cup');
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Replace with' })),
  );
});

it('stays where the person is when the bar only opens, and closes the line bar when they click elsewhere', async () => {
  const user = userEvent.setup();
  const { view } = await openTab();
  act(() => view.dispatch({ selection: { anchor: text.length } }));
  act(() => activeSession()?.openBar('find'));
  await screen.findByRole('textbox', { name: 'Find in this file' });
  await settle();
  expect(view.state.selection.main.head).toBe(text.length);
  act(() => activeSession()?.openBar('line'));
  await user.type(await screen.findByRole('textbox', { name: /^Go to a line/ }), '3');
  act(() => view.contentDOM.focus());
  await waitFor(() => expect(screen.queryByRole('textbox', { name: /^Go to a line/ })).toBeNull());
});

it('starts beside another view of the file at the same place, and never writes a dropped file into the code', async () => {
  const { view } = await openTab();
  vi.spyOn(view.scrollDOM, 'clientHeight', 'get').mockReturnValue(400);
  const at = text.indexOf('brew');
  act(() => view.dispatch({ selection: { anchor: at } }));
  render(
    <UiProvider>
      <Editor params={{ path }} tabId="tab_beside" visible />
    </UiProvider>,
  );
  await waitFor(() => expect(document.querySelectorAll('.cm-editor')).toHaveLength(2));
  const beside = openEditors().find((e) => e.view !== view)?.view;
  expect(beside?.state.selection.main.head).toBe(at);

  const drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.assign(drop, {
    dataTransfer: { types: ['Files'], files: [new File(['secret'], 'x.txt')], getData: () => '' },
  });
  view.contentDOM.dispatchEvent(drop);
  expect(drop.defaultPrevented).toBe(true);
  await settle(30);
  expect(view.state.doc.toString()).toBe(text);
});

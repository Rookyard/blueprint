// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AgentSession, ApiClient, Note } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { useAgents } from '../../state/agents';
import { startGraph, useGraph } from '../../state/graph';
import { startHistory } from '../../state/history';
import { startNotes, useNotes } from '../../state/notes';
import { commandById } from '../../workspace/registry';
import { activeTab, goTo, openView, resetWorkspace, useWorkspace } from '../../workspace/store';
import '../../app/features';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { resetHover } from './hover/controller';
import { About, AboutCard, writeNote } from './public';
import { Markdown } from './sheet/Markdown';
import { NoteSheet } from './sheet/NoteSheet';
import { frontPath } from './view/front';
import { NotesPanel } from './view/NotesPanel';
import { NotesView } from './view/NotesView';

const steep = 'src/lib/steep.ts#steepSeconds';
let api: ApiClient;
beforeEach(async () => {
  api = createMemoryApi({ settings: { name: 'Sam' } });
  connectApi(api);
  startGraph();
  startHistory();
  startNotes();
  await api.projects.openSample();
  await api.graph.get();
  await waitFor(() => expect(useGraph.getState().graph.symbols[steep]).toBeDefined());
});
afterEach(async () => {
  act(() => resetHover());
  act(() => resetWorkspace());
  cleanup();
  await act(() => api.projects.close());
  vi.restoreAllMocks();
});
const view = () => (
  <UiProvider>
    <NotesView params={{}} tabId="t" visible />
    <Toasts />
  </UiProvider>
);

test('the card says what uses a function and what it uses, and works without any provider', async () => {
  render(<AboutCard target={{ symbolId: steep }} />);
  expect(screen.getByRole('heading', { name: 'steepSeconds' })).toBeTruthy();
  const used = screen.getByRole('region', { name: /^Used by/ });
  expect(within(used).getByRole('button', { name: /^App calls steepSeconds/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^steepSeconds calls roundToFive/ }));
  const tab = Object.values(useWorkspace.getState().tabs).find((t) => t.type === 'editor');
  expect(tab?.params).toEqual({ path: 'src/lib/steep.ts' });
});

test('with the keyboard: Alt+Enter opens the card and moves into it, Escape goes back', async () => {
  const user = userEvent.setup();
  render(
    <About target={{ symbolId: steep }}>
      <button type="button">row</button>
    </About>,
  );
  await user.tab();
  await user.keyboard('{Alt>}{Enter}{/Alt}');
  const card = await screen.findByRole('dialog', { name: 'About steepSeconds' });
  expect(card.contains(document.activeElement)).toBe(true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement?.textContent).toBe('row');
});

test('a box that takes the focus for its contents opens the card of what is inside', async () => {
  const command = commandById('notes.about');
  render(
    <button type="button" data-testid="box">
      <About target={{ symbolId: steep }}>
        <span>inside</span>
      </About>
    </button>,
  );
  expect(command?.when?.()).toBe(false);
  screen.getByTestId('box').focus();
  expect(command?.when?.()).toBe(true);
  act(() => void command?.run());
  await screen.findByRole('dialog', { name: 'About steepSeconds' });
});

test('clicks inside the card never reach the thing it is about', async () => {
  const clicked = vi.fn();
  const user = userEvent.setup();
  render(
    // biome-ignore lint/a11y/useKeyWithClickEvents: only checks that nothing arrives
    // biome-ignore lint/a11y/noStaticElementInteractions: same
    <div onClick={clicked}>
      <About target={{ symbolId: steep }}>
        <button type="button">row</button>
      </About>
    </div>,
  );
  await user.tab();
  await user.keyboard('{Alt>}{Enter}{/Alt}');
  await user.click(await screen.findByRole('button', { name: /^steepSeconds calls roundToFive/ }));
  expect(clicked).not.toHaveBeenCalled();
});

test('writing a note, finding it, ticking it off, removing it and bringing it back', async () => {
  const user = userEvent.setup();
  render(view());
  expect(screen.getByText(/Nothing written down yet/)).toBeTruthy();
  act(() => writeNote({ symbolId: steep }));
  const form = await screen.findByRole('dialog', { name: 'Write a note' });
  await user.click(within(form).getByRole('radio', { name: 'To do' }));
  await user.type(within(form).getByLabelText('In a few words'), 'Ask about cold brew');
  await user.keyboard('{Control>}{Enter}{/Control}');
  const tick = await screen.findByRole('checkbox', { name: 'Done: Ask about cold brew' });
  expect(Object.values(useNotes.getState().notes)[0]).toMatchObject({ kind: 'todo', symbolId: steep });
  await user.click(tick);
  await waitFor(() => expect(Object.values(useNotes.getState().notes)[0]?.done).toBe(true));
  await user.click(screen.getByRole('button', { name: 'Remove' }));
  await screen.findByText(/Nothing written down yet/);
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByRole('checkbox', { name: 'Done: Ask about cold brew' });
});

test('asked to show one note, the view lets go of a search that hides it', async () => {
  const user = userEvent.setup();
  const note = await act(() => api.notes.add({ path: 'README.md', title: 'Add a picture' }));
  await act(() => api.notes.add({ path: 'src/App.tsx', title: 'Something else' }));
  const { rerender } = render(view());
  await user.type(screen.getByRole('searchbox'), 'something');
  await waitFor(() => expect(screen.queryByText('Add a picture')).toBeNull());
  rerender(
    <UiProvider>
      <NotesView params={{ noteId: note.id }} tabId="t" visible />
      <Toasts />
    </UiProvider>,
  );
  const sheet = (await screen.findByText('Add a picture')).closest('[data-marked]');
  await waitFor(() => expect(sheet?.getAttribute('data-marked')).toBe('true'));
});

test("a note's writer leads to the conversation, and what it's about leads to the code", async () => {
  const user = userEvent.setup();
  const note: Note = {
    id: 'n1',
    path: 'src/lib/steep.ts',
    symbolId: steep,
    symbolName: 'steepSeconds',
    kind: 'why',
    title: 'Rounded on purpose',
    body: '',
    author: { kind: 'agent', agentId: 'a', sessionId: 's1', name: 'Ada' },
    createdAt: '2026-12-22T09:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    state: 'fresh',
    done: false,
  };
  const view = () => (
    <UiProvider>
      <NoteSheet note={note} small showName />
    </UiProvider>
  );
  const { rerender } = render(view());
  // The conversation was removed: then it's only a name.
  expect(screen.queryByRole('button', { name: 'Ada' })).toBeNull();
  act(() => useAgents.setState({ sessions: { s1: { id: 's1' } as AgentSession } }));
  rerender(view());
  await user.click(screen.getByRole('button', { name: 'Ada' }));
  expect(useWorkspace.getState().right).toMatchObject({ open: true, panel: 'chat' });
  await user.click(screen.getByRole('button', { name: 'steepSeconds' }));
  expect(activeTab()?.params).toEqual({ path: 'src/lib/steep.ts' });
  act(() => useAgents.setState({ sessions: {} }));
});

test('the side panel follows the file in front', async () => {
  await act(() => api.notes.add({ path: 'src/lib/steep.ts', symbolId: steep, title: 'Rounded on purpose' }));
  render(
    <UiProvider>
      <NotesPanel />
    </UiProvider>,
  );
  act(() => goTo({ path: 'src/lib/steep.ts' }));
  expect(screen.getByRole('heading', { name: 'Notes on steep.ts' })).toBeTruthy();
  expect(screen.getByText('Rounded on purpose')).toBeTruthy();
  act(() => goTo({ path: 'src/App.tsx' }));
  expect(screen.queryByText('Rounded on purpose')).toBeNull();
  expect(screen.getByText(/No notes on this file yet/)).toBeTruthy();
});

test('the side panel follows boxes and code that is taken apart too', () => {
  const open = (type: string, params: unknown) => act(() => void openView(type, params));
  open('blueprint', { focus: steep });
  expect(frontPath()).toBe('src/lib/steep.ts');
  open('parts', { symbolId: 'src/App.tsx' });
  expect(frontPath()).toBe('src/App.tsx');
  open('blueprint', { focus: 'area:src/lib' });
  expect(frontPath()).toBeNull();
});

test('words typed into the form are still there after closing it by accident', async () => {
  const user = userEvent.setup();
  act(() => writeNote({ path: 'README.md' }));
  await user.type(await screen.findByLabelText('In a few words'), 'Half a thought');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  act(() => writeNote({ path: 'README.md' }));
  expect(((await screen.findByLabelText('In a few words')) as HTMLInputElement).value).toBe('Half a thought');
  // Also after a restart, which only leaves what's in storage.
  expect(localStorage.getItem('note-drafts')).toContain('Half a thought');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(localStorage.getItem('note-drafts')).not.toContain('Half a thought');
});

test('Markdown in notes cannot run or load anything', async () => {
  const open = vi.spyOn(api.app, 'openExternal').mockResolvedValue();
  const { container } = render(
    <Markdown
      text={
        '<img src=x onerror=alert(1)><script>alert(1)</script>\n\n![pixel](https://spy.example/p.gif) [bad](javascript:alert(1)) [file](file:///c:/x) [good](https://example.com/a) `steepSeconds`'
      }
    />,
  );
  expect(container.querySelector('img, script, iframe')).toBeNull();
  const links = [...container.querySelectorAll('a')];
  expect(links.map((a) => a.textContent)).toEqual(['good']);
  fireEvent.click(links[0] as Element);
  expect(open).toHaveBeenCalledWith('https://example.com/a');
  expect(screen.getByRole('button', { name: 'steepSeconds' })).toBeTruthy();
});

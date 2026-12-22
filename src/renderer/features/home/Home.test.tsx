// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AppError, type RecentProject, type SettingsPatch } from '../../../shared';
import { createMemoryApi, type MemoryApiOptions } from '../../../web/memory-api';
import { madeUpProjects } from '../../../web/projects';
import { connectApi } from '../../api';
import { enter } from '../../app/phase';
import { startProject, useProject } from '../../state/project';
import { startSettings } from '../../state/settings';
import { UiProvider } from '../../ui/UiProvider';
import { useWorkspace } from '../../workspace/store';
import { Home } from './index';
import { closeDialog, useProjects } from './projects';

let api: ReturnType<typeof createMemoryApi>;
/** What one test's app listens to must not reach the next one: they share the stores. */
let listening: Array<() => void> = [];
async function atHome(
  options: { recent?: RecentProject[]; settings?: SettingsPatch } & MemoryApiOptions = {},
) {
  api = createMemoryApi({
    ...options,
    settings: { name: 'Sam', setupDone: true, appearance: { motion: 'calm' }, ...options.settings },
  });
  const { on } = api;
  api.on = (event, listener) => {
    const stop = on(event, listener);
    listening.push(stop);
    return stop;
  };
  connectApi(api);
  await Promise.all([startSettings(), startProject()]);
  enter('home');
  return render(
    <UiProvider>
      <Home />
    </UiProvider>,
  );
}
const words = () =>
  document.querySelector('[data-turn]:last-child')?.textContent?.replace(/\s+/g, ' ').trim();
const button = (name: string | RegExp) => screen.getByRole('button', { name });

// The test window's own animations report every cancel as an error. These just never finish.
Element.prototype.animate = () =>
  Object.assign(new EventTarget(), {
    finished: new Promise(() => {}),
    onfinish: null,
    play() {},
    pause() {},
    cancel() {},
    commitStyles() {},
  }) as unknown as Animation;
beforeEach(() => localStorage.clear());
afterEach(async () => {
  vi.useRealTimers();
  // A project that's still opening finishes first.
  await vi.waitFor(() => expect(useProjects.getState().opening).toBeNull());
  for (const stop of listening) stop();
  listening = [];
  cleanup();
  vi.restoreAllMocks();
  act(() => {
    closeDialog();
    useProject.setState({ current: null, recent: [] });
  });
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
});

test('says welcome the first time, and reads out only the first line', async () => {
  await atHome();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome, Sam');
  expect(words()).toBe('Welcome, Sam');
  fireEvent.click(button('Say something else'));
  expect(words()).not.toBe('Welcome, Sam');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome, Sam');
});

test('reads out words someone asked for, and not the ones that come by themselves', async () => {
  await atHome();
  const said = () => screen.getByRole('status').textContent;
  const another = button('Say something else');
  another.focus();
  fireEvent.click(another);
  expect(said()).toBe(words());
  fireEvent.blur(another);
  expect(said()).toBe('');
});

test('the words change by themselves, and wait while someone reads them', async () => {
  await atHome({ settings: { home: { shuffleSeconds: 10 } } });
  vi.useFakeTimers();
  const reader = button('Say something else');
  // Starts the wait again under the test's own clock.
  fireEvent.pointerEnter(reader);
  fireEvent.pointerLeave(reader);
  const first = words();
  act(() => vi.advanceTimersByTime(10_100));
  const second = words();
  expect(second).not.toBe(first);
  fireEvent.pointerEnter(reader);
  act(() => vi.advanceTimersByTime(15_000));
  expect(words()).toBe(second);
  fireEvent.pointerLeave(reader);
  act(() => vi.advanceTimersByTime(10_100));
  expect(words()).not.toBe(second);
});

test('with greetings off there is one plain line', async () => {
  await atHome({ settings: { home: { greetings: false } } });
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('What are we working on?');
  expect(screen.queryByRole('button', { name: 'Say something else' })).toBeNull();
});

test('has exactly the two main buttons, in the agreed words', async () => {
  await atHome();
  button('Open a project');
  button('Chat with your agents');
});

test('chatting opens the project used last with the chat ready', async () => {
  const recent = madeUpProjects(4);
  await atHome({ recent });
  const open = vi.spyOn(api.projects, 'open');
  useWorkspace.setState((s) => ({ right: { ...s.right, open: false } }));
  fireEvent.click(button('Chat with your agents'));
  // Used last, though another one is pinned above it.
  await waitFor(() => expect(open).toHaveBeenCalledWith('C:\\code\\birdwatch'));
  await waitFor(() => expect(useProject.getState().current).not.toBeNull());
  act(() => enter('workspace'));
  await waitFor(() => expect(useWorkspace.getState().right).toMatchObject({ open: true, panel: 'chat' }));
});

test('chatting without a project asks where to work', async () => {
  await atHome();
  fireEvent.click(button('Chat with your agents'));
  const dialog = await screen.findByRole('dialog', { name: 'Where should your agents work?' });
  fireEvent.click(within(dialog).getByRole('button', { name: /practice project/ }));
  await waitFor(() => expect(useProject.getState().current?.isSample).toBe(true));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('closing a dialog puts the keyboard back where it was', async () => {
  await atHome();
  const chat = button('Chat with your agents');
  chat.focus();
  fireEvent.click(chat);
  fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(chat));
});

test('a folder that is far too big is opened only after a yes', async () => {
  await atHome();
  const open = vi
    .spyOn(api.projects, 'open')
    .mockRejectedValueOnce(new AppError('too-broad', "That's the whole C: drive.", 'Pick a smaller one.'));
  vi.spyOn(api.projects, 'pickFolder').mockResolvedValue('C:\\');
  fireEvent.click(button('Open a project'));
  const dialog = await screen.findByRole('dialog', { name: "That's the whole C: drive." });
  expect(open).toHaveBeenCalledTimes(1);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Open it anyway' }));
  await waitFor(() => expect(open).toHaveBeenLastCalledWith('C:\\', { force: true }));
});

test('a project whose folder moved can be found again or taken off the list', async () => {
  await atHome({ recent: madeUpProjects(5) });
  fireEvent.click(button('All projects'));
  const list = await screen.findByRole('dialog', { name: 'Your projects' });
  const row = within(list).getByRole('button', { name: /^old portfolio/ });
  expect(row.textContent).toContain('This folder moved');

  const relink = vi.spyOn(api.projects, 'relink');
  vi.spyOn(api.projects, 'pickFolder').mockResolvedValue('D:\\portfolio');
  fireEvent.click(row);
  fireEvent.click(await screen.findByRole('button', { name: 'Find the folder' }));
  await waitFor(() => expect(relink).toHaveBeenCalledWith('made-up-4', 'D:\\portfolio'));
});

test('the list finds, pins and removes, also with the keyboard', async () => {
  await atHome({ recent: madeUpProjects(12) });
  fireEvent.click(button('All 12 projects'));
  const list = await screen.findByRole('dialog', { name: 'Your projects' });
  const rows = () => [...list.querySelectorAll('[data-row] strong')].map((e) => e.textContent);
  expect(rows()).toHaveLength(12);

  const search = within(list).getByLabelText('Find a project');
  fireEvent.change(search, { target: { value: 'code syn' } });
  expect(rows()).toEqual(['synth']);
  fireEvent.change(search, { target: { value: '' } });

  fireEvent.click(within(list).getByRole('button', { name: 'Pin tide to the top' }));
  await within(list).findByRole('button', { name: 'Take the pin out of tide' });

  const first = list.querySelector<HTMLElement>('[data-row]');
  first?.focus();
  fireEvent.keyDown(first as HTMLElement, { key: 'ArrowDown' });
  expect(document.activeElement?.textContent).toContain(rows()[1]);
  const gone = rows()[1];
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Delete' });
  await waitFor(() => expect(rows()).not.toContain(gone));
  expect(rows()).toHaveLength(11);
});

test('a new project says what is wrong with its name right where it is typed', async () => {
  await atHome();
  act(() => useProjects.setState({ dialog: { show: 'new', arrival: {} } }));
  const dialog = await screen.findByRole('dialog', { name: 'New project' });
  const create = vi
    .spyOn(api.projects, 'create')
    .mockRejectedValueOnce(new AppError('bad-name', "Windows doesn't allow ? in a folder name."));
  const name = within(dialog).getByLabelText('Name');
  fireEvent.change(name, { target: { value: 'what?' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));
  await within(dialog).findByText(/doesn't allow \?/);
  fireEvent.change(name, { target: { value: 'what' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));
  await waitFor(() => expect(create).toHaveBeenLastCalledWith({ parent: expect.any(String), name: 'what' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('a dropped folder opens, and a dropped file is explained', async () => {
  window.bridge = { pathOf: (file: File) => `C:\\code\\${file.name}` } as unknown as Window['bridge'];
  try {
    await atHome();
    const open = vi.spyOn(api.projects, 'open');
    const item = (name: string, isDirectory: boolean) => ({
      kind: 'file',
      webkitGetAsEntry: () => ({ isDirectory }),
      getAsFile: () => new File([], name),
    });
    const drop = (...items: unknown[]) => ({ dataTransfer: { types: ['Files'], items } });
    const room = screen.getByRole('main');
    fireEvent.dragEnter(room, drop());
    expect(words()).toBe('Drop it, and it opens');
    fireEvent.drop(room, drop(item('notes.txt', false)));
    expect(words()).not.toBe('Drop it, and it opens');
    expect(open).not.toHaveBeenCalled();
    fireEvent.drop(room, drop(item('notes.txt', false), item('kettle', true)));
    await waitFor(() => expect(open).toHaveBeenCalledWith('C:\\code\\kettle'));
  } finally {
    delete window.bridge;
  }
});

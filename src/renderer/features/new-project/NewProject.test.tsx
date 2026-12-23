// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AppError, type ConnectedAgent } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { enter } from '../../app/phase';
import { startAgents, useAgents } from '../../state/agents';
import { startProject, useProject } from '../../state/project';
import { startSettings } from '../../state/settings';
import { UiProvider } from '../../ui/UiProvider';
import { draftOf, NEW, useChat } from '../chat/store';
import type { Arrival } from '../home/public';
import { findLanguages, OFFERED, shownWith } from './languages';
import { NewProjectPage, newProject } from './public';
import * as site from './site';
import { closeNewProject, useNewProject } from './store';

vi.mock('./site', { spy: true });

const agent = (id: string, name: string): ConnectedAgent => ({
  id,
  kind: 'practice',
  name,
  color: 0,
  auth: 'none',
  hasKey: false,
  addedAt: new Date(0).toISOString(),
});
let api: ReturnType<typeof createMemoryApi>;
let listening: Array<() => void> = [];
async function open(agents: ConnectedAgent[] = [], arrival: Arrival = {}) {
  api = createMemoryApi({
    agents,
    settings: { name: 'Sam', setupDone: true, appearance: { motion: 'calm' } },
  });
  const { on } = api;
  api.on = (event, listener) => {
    const stop = on(event, listener);
    listening.push(stop);
    return stop;
  };
  connectApi(api);
  await Promise.all([startSettings(), startProject(), startAgents()]);
  enter('home');
  api.on('projects:opened', () => enter('workspace'));
  render(
    <UiProvider>
      <NewProjectPage />
    </UiProvider>,
  );
  act(() => newProject(arrival));
  const page = await screen.findByRole('dialog', { name: 'New project' });
  await waitFor(() => expect(page.textContent).toContain('Documents'));
  return within(page);
}
type Page = Awaited<ReturnType<typeof open>>;
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const enterOn = (element: Element | null) => fireEvent.keyDown(element as Element, { key: 'Enter' });
const tile = (page: Page, name: string) =>
  within(page.getByRole('radiogroup', { name: 'Language of the project' })).getByRole('radio', { name });
const create = (page: Page) => fireEvent.click(page.getByRole('button', { name: 'Create project' }));
const closed = () => waitFor(() => expect(useNewProject.getState().arrival).toBeNull());

beforeEach(() => localStorage.clear());
afterEach(() => {
  for (const stop of listening) stop();
  listening = [];
  act(() => closeNewProject());
  cleanup();
  vi.restoreAllMocks();
  act(() => {
    useProject.setState({ current: null, recent: [] });
    useAgents.setState({ connected: [], sessions: {}, items: {} });
    useChat.setState({ projectId: null, open: NEW, drafts: {}, agentId: null });
  });
});

test('from the first field to the agent with nothing but the keyboard', async () => {
  const page = await open([agent('one', 'Ada')]);
  const making = vi.spyOn(api.projects, 'create');
  const send = vi.spyOn(api.agents, 'send');
  const name = page.getByLabelText('Name');
  await waitFor(() => expect(document.activeElement).toBe(name));
  type(name, ' Bird book ');
  enterOn(name);
  const language = page.getByLabelText('Language');
  expect(document.activeElement).toBe(language);
  type(language, 'godot');
  enterOn(language);
  expect(tile(page, 'GDScript').getAttribute('aria-checked')).toBe('true');
  expect(document.activeElement?.textContent).toBe('Yes');
  expect(page.getByTitle('project.godot')).toBeTruthy();
  enterOn(document.activeElement);
  const message = page.getByLabelText('Message to Ada');
  expect(document.activeElement).toBe(message);
  page.getByText('Ada starts on this when the project opens.');
  type(message, 'Count the birds');
  enterOn(message);
  expect(document.activeElement).toBe(page.getByRole('button', { name: 'Create project' }));
  create(page);
  await closed();
  const [input] = making.mock.calls[0] ?? [];
  expect(input).toMatchObject({ name: 'Bird book', start: { baseplate: 'gdscript', files: 'all' } });
  // The building on the site is the one in the town.
  const { plan } = vi.mocked(site.setDown).mock.lastCall?.[0] ?? {};
  expect(plan).toMatchObject({ id: input?.id, name: 'Bird book', language: 'gdscript', baseplate: true });
  expect(Object.values(plan?.settled ?? {})).toEqual([true, true, true, true, true]);
  expect(useProject.getState().current).toMatchObject({ id: input?.id, name: 'Bird book' });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0]?.[1]).toEqual({ text: 'Count the birds' });
  expect(useAgents.getState().sessions[useChat.getState().open]?.agentId).toBe('one');
});

test('only a name is needed, and then nothing is written or sent', async () => {
  const page = await open([agent('one', 'Ada')]);
  const making = vi.spyOn(api.projects, 'create');
  const started = vi.spyOn(api.agents, 'start');
  create(page);
  await page.findByText('It needs a name first.');
  expect(making).not.toHaveBeenCalled();
  type(page.getByLabelText('Name'), 'Plain');
  expect(page.queryByText('It needs a name first.')).toBeNull();
  create(page);
  await closed();
  expect(making.mock.calls[0]?.[0]).toEqual({
    parent: expect.any(String),
    name: 'Plain',
    id: expect.any(String),
  });
  expect(await api.files.list('')).toEqual([]);
  expect(started).not.toHaveBeenCalled();
});

test('without an agent the message waits in the chat, and with two you pick', async () => {
  const page = await open();
  type(page.getByLabelText('Name'), 'Waiting');
  type(page.getByLabelText('Message to your agent'), 'Hello there');
  page.getByText('It waits in the chat until you connect an agent.');
  create(page);
  await closed();
  await waitFor(() => expect(draftOf(useChat.getState(), NEW).text).toBe('Hello there'));
  act(() => {
    useAgents.setState({ connected: [agent('one', 'Ada'), agent('two', 'Bo')] });
    newProject();
  });
  const again = within(await screen.findByRole('dialog', { name: 'New project' }));
  expect(again.getByRole('combobox', { name: 'Who gets it' }).textContent).toContain('Ada');
});

test('a folder that exists is said while typing, and nothing is made', async () => {
  const page = await open();
  await act(() => api.projects.create({ parent: 'C:\\Users\\you\\Documents', name: 'Taken' }).then(() => {}));
  const making = vi.spyOn(api.projects, 'create');
  const played = vi.mocked(site.setDown).mock.calls.length;
  const name = page.getByLabelText('Name');
  type(name, 'Taken');
  await page.findByText(/already a folder called Taken/);
  enterOn(name);
  expect(document.activeElement).not.toBe(page.getByLabelText('Language'));
  create(page);
  await waitFor(() => expect(document.activeElement).toBe(name));
  expect(making).not.toHaveBeenCalled();
  expect(vi.mocked(site.setDown).mock.calls.length).toBe(played);
  type(name, 'Free');
  await waitFor(() => expect(page.queryByText(/already a folder/)).toBeNull());
});

test('when making it fails, everything typed is still there', async () => {
  const page = await open();
  type(page.getByLabelText('Name'), 'Bird book');
  fireEvent.click(tile(page, 'Rust'));
  fireEvent.click(page.getByRole('radio', { name: 'No' }));
  type(page.getByLabelText('Message to your agent'), 'Hello');
  const making = vi
    .spyOn(api.projects, 'create')
    .mockRejectedValueOnce(new AppError('disk-full', 'That drive is full.', 'Make some room.'));
  create(page);
  await page.findByText('That drive is full. Make some room.');
  const dialog = screen.getByRole('dialog', { name: 'New project' });
  expect(dialog.hasAttribute('data-away')).toBe(false);
  expect((page.getByLabelText('Name') as HTMLInputElement).value).toBe('Bird book');
  expect((page.getByLabelText('Message to your agent') as HTMLTextAreaElement).value).toBe('Hello');
  create(page);
  await closed();
  expect(making.mock.lastCall?.[0].start).toEqual({ baseplate: 'rust', files: 'ignore' });
});

test('Escape goes back, and asks only when something was typed', async () => {
  const page = await open([], { message: 'From elsewhere' });
  const name = page.getByLabelText('Name');
  fireEvent.keyDown(name, { key: 'Escape' });
  await closed();
  act(() => newProject());
  const again = within(await screen.findByRole('dialog', { name: 'New project' }));
  type(again.getByLabelText('Name'), 'Bird book');
  const language = again.getByLabelText('Language');
  type(language, 'ru');
  // The first Escape is about what's typed right there.
  fireEvent.keyDown(language, { key: 'Escape' });
  expect((language as HTMLInputElement).value).toBe('');
  fireEvent.keyDown(language, { key: 'Escape' });
  fireEvent.click(await screen.findByRole('button', { name: 'Stay here' }));
  expect(useNewProject.getState().arrival).not.toBeNull();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stay here' })).toBeNull());
  fireEvent.click(again.getByRole('button', { name: 'Back' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
  await closed();
});

test('another language keeps the answer about the baseplate right', async () => {
  const page = await open();
  await waitFor(async () => expect((await api.projects.baseplates()).length).toBeGreaterThan(20));
  fireEvent.click(tile(page, 'TypeScript'));
  fireEvent.click(page.getByRole('radio', { name: 'Command line' }));
  fireEvent.click(tile(page, 'Python'));
  expect(page.getByRole('radio', { name: 'Yes' }).getAttribute('aria-checked')).toBe('true');
  expect(page.getByTitle('main.py')).toBeTruthy();
  type(page.getByLabelText('Language'), 'scala');
  enterOn(page.getByLabelText('Language'));
  page.getByText(/There's none for Scala yet/);
  fireEvent.click(tile(page, 'Not sure yet'));
  page.getByText('It starts as an empty folder for now.');
});

test('languages are found by what people call them', async () => {
  const first = (words: string) => findLanguages(words)[0]?.name;
  expect(first('roblox')).toBe('Lua');
  expect(first('c')).toBe('C');
  expect(first('c+')).toBe('C++');
  expect(first('.net')).toBe('C#');
  expect(first('java')).toBe('Java');
  expect(findLanguages('cobol')).toEqual([]);
  expect(shownWith('zig').map((one) => one.id)).toContain('zig');
  expect(shownWith('zig')).toHaveLength(8);
  // Every baseplate can be chosen.
  const { projects } = createMemoryApi();
  for (const plate of await projects.baseplates())
    expect(OFFERED.map((one) => one.id)).toContain(plate.language);
});

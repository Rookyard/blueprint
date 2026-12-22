// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor, ApiClient, Moment } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { api, connectApi } from '../../api';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { startHistory } from '../../state/history';
import { useSettings } from '../../state/settings';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { useTimeline } from './store';
import { Timeline, type TimelineParams } from './Timeline';

const ada: Actor = { kind: 'agent', agentId: 'a1', sessionId: 's1', name: 'Ada' };
let client: ApiClient;
type Turns = {
  beginTurn(input: { sessionId: string; actor: Actor; title: string; detail?: string }): Promise<void>;
  record(paths: string[], actor: Actor): Promise<Moment | null>;
  endTurn(id: string): Promise<Moment | null>;
};
/** The preview passes every method through, so a test can play the agent. */
const turns = () => client.history as unknown as Turns;

async function save(path: string, change: (text: string) => string) {
  const { text, hash } = await client.files.read(path);
  const result = await client.files.save({ path, text: change(text ?? ''), baseHash: hash });
  expect(result.ok).toBe(true);
}
const show = (params: TimelineParams = {}) =>
  render(
    <UiProvider>
      <Timeline params={params} tabId="t" visible />
      <Toasts />
    </UiProvider>,
  );
const stops = () => screen.getAllByRole('option');
const stop = (name: RegExp) => screen.findByRole('option', { name });
const steep = 'src/lib/steep.ts';

beforeEach(async () => {
  // The page has no size here, and a list that thinks it's 0 tall draws nothing.
  for (const name of ['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth']) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value: 900 });
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  client = createMemoryApi();
  connectApi(client);
  startHistory();
  useSettings.setState({ name: 'Sam' });
  await client.projects.openSample();
  await waitFor(() => expect(useTimeline.getState().status).not.toBe('loading'));
});
afterEach(() => {
  cleanup();
  useTimeline.setState({ status: 'idle', moments: [], filter: {}, picked: null, against: null, path: null });
});

async function reload() {
  // The store listens once per app, so a new api in the next test has to be read by hand.
  const page = await client.history.list({ limit: 300 });
  act(() => useTimeline.setState({ ...page, status: 'ready' }));
}

test('shows who changed what, and goes back with an undo', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  show();
  await reload();
  await userEvent.click(await stop(/Opened the project/));
  await userEvent.click(screen.getByRole('button', { name: 'Go back to here' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toMatch(/steep\.ts/);
  expect(dialog.textContent).toMatch(/1 edit you made by hand after that is put aside too/);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Go back to here' }));
  await waitFor(async () => expect((await client.files.read(steep)).text).not.toContain('1.4'));
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(async () => expect((await client.files.read(steep)).text).toContain('1.4'));
});

test('offers going back only to points that are different from now', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  await save(steep, (t) => t.replace('1.4', '1.2'));
  show();
  await reload();
  await userEvent.click(await stop(/Opened the project/));
  expect(await screen.findByText('The project is like this now')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Go back to/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'More for this point' }));
  expect(screen.queryByRole('menuitem', { name: 'Go back to here' })).toBeNull();
});

test('says so when an agent was working while another program changed something', async () => {
  const actor: Actor = { kind: 'outside', while: [{ agentId: 'a', name: 'Ada' }] };
  const { hash, text } = await client.files.read(steep);
  await client.files.save({ path: steep, text: `${text}\n`, baseHash: hash });
  const [mine] = (await client.history.list({})).moments as [Moment];
  show();
  act(() => useTimeline.setState({ moments: [{ ...mine, kind: 'outside', actor }], status: 'ready' }));
  expect(await stop(/by another program while Ada was working/)).toBeTruthy();
  expect(screen.getAllByText('while Ada was working')).toHaveLength(2);
});

test('staying here changes nothing', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  show();
  await reload();
  await userEvent.click(await stop(/Opened the project/));
  await userEvent.click(screen.getByRole('button', { name: 'Go back to here' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Stay here' }));
  expect((await client.files.read(steep)).text).toContain('1.4');
  expect((await client.history.list({})).moments).toHaveLength(2);
});

test('asks again when an agent is working', async () => {
  await turns().beginTurn({ sessionId: 's1', actor: ada, title: 'Stronger tea' });
  await save(steep, (t) => t.replace('1.2', '1.4'));
  show();
  await reload();
  await userEvent.click(await stop(/Changed steep/));
  await userEvent.click(screen.getByRole('button', { name: 'Go back to before this' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Go back to here' }));
  expect(await screen.findByText(/Ada is still working/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Wait' }));
  expect((await client.files.read(steep)).text).toContain('1.4');
});

test('an agent that waits for an answer is not said to be working', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  const session = (status: 'working' | 'asking') =>
    ({ s1: { id: 's1', agentId: 'a1', title: 'A stronger brew', status } }) as never;
  act(() => useAgents.setState({ sessions: session('working') }));
  show();
  await reload();
  act(() =>
    useTimeline.setState((s) => ({
      moments: s.moments.map((m, i) => (i === 0 ? { ...m, kind: 'agent-turn', actor: ada, open: true } : m)),
    })),
  );
  const [turn] = stops();
  if (!turn) throw new Error('no row');
  expect(turn.textContent).toContain('Working');
  act(() => useAgents.setState({ sessions: session('asking') }));
  expect(turn.textContent).toContain('Waiting for your answer');
  expect(turn.textContent).not.toContain('Working');
  act(() => useAgents.setState({ sessions: {} }));
});

test('says why one change cannot be taken out', async () => {
  await save(steep, (t) => t.replace('strong: 1.2', 'strong: 1.4'));
  const first = (await client.history.list({})).moments[0] as Moment;
  await client.history.checkpoint('between');
  await save(steep, (t) => t.replace('strong: 1.4', 'strong: 1.6'));
  show({ momentId: first.id });
  await reload();
  await userEvent.click(await screen.findByRole('button', { name: 'Take out' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Take it out' }));
  expect(await screen.findByText(/The same lines have been changed since/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Leave it' }));
  expect((await client.files.read(steep)).text).toContain('1.6');
});

test('moves with the keyboard, and compares two points with Shift', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  await client.history.checkpoint('Here');
  await save('src/App.tsx', (t) => t.replace('Kettle', 'Teapot'));
  show();
  await reload();
  const list = screen.getByRole('listbox');
  list.focus();
  const picked = () => stops().filter((s) => s.getAttribute('aria-selected') === 'true');
  expect(picked()[0]?.getAttribute('aria-label')).toMatch(/Changed App\.tsx, by you/);
  await userEvent.keyboard('{ArrowDown}');
  expect(picked()[0]?.getAttribute('aria-label')).toMatch(/^Here/);
  await userEvent.keyboard('{End}');
  expect(picked()[0]?.getAttribute('aria-label')).toMatch(/^Opened/);
  // Enter goes into the change, Escape comes back.
  await userEvent.keyboard('{ArrowUp}{Enter}');
  await waitFor(() => expect(document.activeElement?.closest('article')).toBeTruthy());
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(list));
  await userEvent.keyboard('{End}{Shift>}{Home}{/Shift}');
  expect(picked()).toHaveLength(2);
  expect(await screen.findByText('What changed in between')).toBeTruthy();
  expect((await screen.findByRole('navigation', { name: 'Files that changed' })).textContent).toMatch(
    /App\.tsx.*steep\.ts/,
  );
});

test('a name in an entry opens its own change, and has a card', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  show();
  await reload();
  const entry = await stop(/^Changed steep/);
  const name = within(entry).getByText('strengthFactor');
  expect(name.closest('[data-about]')).toBeTruthy();
  await userEvent.click(name);
  expect(useTimeline.getState()).toMatchObject({ path: steep, symbolId: `${steep}#strengthFactor` });
});

test('opens on one file or one function from elsewhere', async () => {
  await save(steep, (t) => t.replace('return (cup - 1) * 20', 'return (cup - 1) * 25'));
  await save('src/App.tsx', (t) => t.replace('Kettle', 'Teapot'));
  const { unmount } = show({ symbolId: `${steep}#extraForCup` });
  await waitFor(() => expect(stops()).toHaveLength(1));
  expect(screen.getByText('extraForCup', { selector: 'b' })).toBeTruthy();
  unmount();
  show({ path: 'src/App.tsx' });
  await waitFor(() =>
    expect(stops().map((s) => s.getAttribute('aria-label'))).toEqual([expect.stringMatching(/App\.tsx/)]),
  );
  expect(api).toBeTruthy();
});

test('opens a change at the function someone came for, also when its file has another name now', async () => {
  await turns().beginTurn({ sessionId: 's1', actor: ada, title: 'Two things' });
  for (const [path, add] of [
    ['src/App.tsx', '// first\n'],
    [steep, 'export const sip = () => 1;\n'],
  ] as const) {
    const { text } = await client.files.read(path);
    await client.files.save({ path, text: `${text}${add}`, baseHash: (await client.files.read(path)).hash });
  }
  const files = (await client.history.list({})).moments.flatMap((m) => m.files);
  const turn = { ...((await client.history.list({})).moments[0] as Moment), id: 'both', files };
  const all = async () => turn;
  client.history.get = all;
  const { unmount } = show({ momentId: 'both', path: steep, symbolId: `${steep}#sip` });
  act(() => useTimeline.setState({ moments: [turn], status: 'ready', picked: 'both' }));
  const pressed = () => screen.findByRole('button', { name: /^sip/, pressed: true });
  expect(await pressed()).toBeTruthy();
  unmount();
  show({ momentId: 'both', path: 'src/lib/moved.ts', symbolId: 'src/lib/moved.ts#sip' });
  act(() => useTimeline.setState({ moments: [turn], status: 'ready', picked: 'both' }));
  expect(await pressed()).toBeTruthy();
});

test('a name gives a point a flag and keeps it', async () => {
  await save(steep, (t) => t.replace('1.2', '1.4'));
  show();
  await reload();
  await userEvent.click(await screen.findByRole('button', { name: 'More for this point' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Name this point' }));
  await userEvent.type(await screen.findByLabelText('Name'), 'Strong enough{Enter}');
  await waitFor(async () =>
    expect((await client.history.list({})).moments[0]).toMatchObject({
      pinned: true,
      label: 'Strong enough',
    }),
  );
});

test('shows every function a change touched, and which are gone since', async () => {
  await save(steep, (t) => `${t}\nexport function sipSlowly() {\n  return 'ahh';\n}\n`);
  show();
  await reload();
  await userEvent.click(await stop(/Changed steep/));
  await userEvent.click(screen.getByRole('radio', { name: 'What it touched' }));
  const graph = await client.graph.get();
  act(() => useGraph.setState({ graph: { ...graph, symbols: {} } }));
  expect(screen.getByText(/aren't in the project anymore/)).toBeTruthy();
  act(() => useGraph.setState({ graph }));
  expect((await screen.findByRole('region', { name: 'sipSlowly' })).textContent).toMatch(
    /Added sipSlowly in steep\.ts/,
  );
});

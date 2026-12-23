// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ApiClient, DebugValue } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { startDebug, useDebug } from '../../state/debug';
import { startGraph, useGraph } from '../../state/graph';
import { startProject } from '../../state/project';
import { UiProvider } from '../../ui/UiProvider';
import { runCommand } from '../../workspace/keys';
import { commandById } from '../../workspace/registry';
import { resetWorkspace } from '../../workspace/store';
import { useMarks } from '../blueprint/marks';
import { useChat } from '../chat/store';
import './index';
import { describeStop } from './ask';
import { DebugStrip } from './Host';
import { useLook } from './look';
import { OutputPanel } from './Output';
import { DebugPanel } from './Panel';

let client: ApiClient;
const STEEP = 'src/lib/steep.ts';
beforeEach(async () => {
  localStorage.clear();
  for (const name of ['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth']) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value: 900 });
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  client = createMemoryApi({});
  connectApi(client);
  startProject();
  startGraph();
  startDebug();
  await client.projects.openSample();
  await waitFor(() => expect(useGraph.getState().graph.files[STEEP]).toBeDefined());
  render(
    <UiProvider>
      <DebugStrip />
      <DebugPanel />
      <OutputPanel visible />
    </UiProvider>,
  );
});
afterEach(async () => {
  await client.projects.close();
  cleanup();
  resetWorkspace();
  // Asking an agent with none connected opens a dialog that belongs to the app, not to this screen.
  document.body.style.pointerEvents = '';
});
const press = (id: string) =>
  act(async () => {
    const command = commandById(id);
    if (command) await runCommand(command);
  });
const values = () => screen.getByRole('tree', { name: 'Values' });
async function pauseInSteep() {
  await act(async () => void (await client.debug.setBreakpoint({ path: STEEP, line: 12 })));
  await press('debug.start');
  await userEvent.click(await screen.findByRole('button', { name: 'Run it' }));
  await screen.findByRole('list', { name: /How it got here/ });
  await waitFor(() => expect(within(values()).getByRole('treeitem', { name: /^base: / })).toBeTruthy());
}

test('it asks what to run once, stops, and shows the way there with packages folded away', async () => {
  await pauseInSteep();
  const way = screen.getByRole('list', { name: /How it got here/ });
  const names = within(way)
    .getAllByRole('button')
    .map((b) => b.textContent);
  expect(names).toEqual(['steepSecondssteep.ts:12', 'AppApp.tsx:14', '4 calls in packages']);
  await userEvent.click(within(way).getByRole('button', { name: '4 calls in packages' }));
  expect(within(way).getAllByRole('button')).toHaveLength(6);
  expect(screen.getByRole('region', { name: 'Debugging' }).textContent).toContain('Paused in steepSeconds');
  // Said aloud too, for people who don't see the strip.
  await waitFor(() =>
    expect(document.querySelector('[data-debug-aloud]')?.textContent).toContain(
      'Paused in steepSeconds, breakpoint, line 12.',
    ),
  );
  await press('debug.stop');
  await waitFor(() => expect(useDebug.getState().sessions.at(-1)?.state).toBe('ended'));
  await press('debug.start');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(useDebug.getState().sessions.at(-1)?.state).toBe('paused'));
});

test('steps move the marks on the blueprint, and light up the wire they went along', async () => {
  await pauseInSteep();
  const marks = () => useMarks.getState().from;
  expect(marks().breakpoints?.boxes[`${STEEP}#steepSeconds`]?.look).toBe('point');
  expect(marks().debug?.boxes[`${STEEP}#steepSeconds`]?.label).toBe('Paused');
  await press('debug.into');
  await waitFor(() => expect(marks().debug?.boxes[`${STEEP}#extraForCup`]?.label).toBe('Paused'));
  expect(marks().debug?.boxes['src/App.tsx#App']?.look).toBe('way');
  expect(marks().debug?.wires).toContainEqual(
    expect.objectContaining({ from: `${STEEP}#steepSeconds`, to: `${STEEP}#extraForCup` }),
  );
  await press('debug.stop');
  await waitFor(() => expect(marks().debug).toBeUndefined());
});

test('a value can be changed, and what is different since the last stop says so', async () => {
  await pauseInSteep();
  const user = userEvent.setup();
  act(() => within(values()).getByRole('treeitem', { name: 'cup: 1' }).focus());
  await user.keyboard('{F2}');
  const field = screen.getByRole('textbox', { name: 'New value for cup' });
  await user.clear(field);
  await user.type(field, '3{Enter}');
  await waitFor(() => expect(within(values()).getByRole('treeitem', { name: /^cup: 3/ })).toBeTruthy());
  // The next time around it's another tea.
  await press('debug.goOn');
  await waitFor(() => expect(within(values()).getByRole('treeitem', { name: /^base: .*, changed$/ })), {
    timeout: 5000,
  });
}, 10_000);

test('it answers questions, says when it cannot, and remembers what was asked', async () => {
  await pauseInSteep();
  const user = userEvent.setup();
  const field = screen.getByRole('textbox', { name: 'Ask the program' });
  const log = screen.getByRole('log');
  await user.type(field, 'tea.name{Enter}');
  await waitFor(() => expect(within(log).getByText('"Sencha"')).toBeTruthy());
  await user.type(field, 'nothing{Enter}');
  await waitFor(() => expect(within(log).getByText(/nothing is not defined/)).toBeTruthy());
  await user.keyboard('{ArrowUp}{ArrowUp}');
  expect((field as HTMLInputElement).value).toBe('tea.name');
  await user.keyboard('{ArrowDown}{ArrowDown}');
  expect((field as HTMLInputElement).value).toBe('');
});

test('what is kept an eye on comes along to every stop, and back with the project', async () => {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', { name: 'Keep an eye on' }), 'tea.steep{Enter}');
  await pauseInSteep();
  const eye = screen.getByRole('tree', { name: 'What you keep an eye on' });
  await waitFor(() => expect(within(eye).getByRole('treeitem', { name: 'tea.steep: 75' })).toBeTruthy());
  await act(async () => client.projects.close());
  expect(useLook.getState().watches).toEqual([]);
  await act(async () => void (await client.projects.openSample()));
  await waitFor(() => expect(useLook.getState().watches).toEqual(['tea.steep']));
});

test('something that is missing goes to the terminal, and is not run', async () => {
  const write = vi.spyOn(client.terminal, 'write');
  const start = vi.spyOn(client.debug, 'start');
  await press('debug.choose');
  await userEvent.click(await screen.findByRole('radio', { name: /Tests in tools/ }));
  expect((screen.getByRole('button', { name: 'Run it' }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Put it in the terminal' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  for (const [, text] of write.mock.calls) expect(text).not.toMatch(/[\r\n]/);
  expect(start).not.toHaveBeenCalled();
});

test('an error is said in plain words, and the agent gets a draft that nobody sent', async () => {
  const send = vi.spyOn(client.agents, 'send');
  await press('debug.choose');
  await userEvent.click(await screen.findByRole('radio', { name: /import_teas\.py/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
  expect(await screen.findByText(/turns '3O' into a whole number/)).toBeTruthy();
  await waitFor(() => expect(useLook.getState().scopes.length).toBeGreaterThan(0));
  await userEvent.click(screen.getByRole('button', { name: 'Ask your agent about this' }));
  const drafts = JSON.stringify(useChat.getState());
  expect(drafts).toContain("invalid literal for int() with base 10: '3O'");
  expect(drafts).toContain('to_seconds');
  expect(send).not.toHaveBeenCalled();
});

test('passwords and keys stay out of that draft', () => {
  const value = (name: string, text: string): DebugValue => ({ ref: null, name, value: text });
  const session = {
    ...{ id: 's', start: {}, title: 'npm run dev', language: 'javascript' as const, threads: [] },
    ...{ state: 'paused' as const, can: { setValue: true, conditions: true, logs: true } },
    paused: { threadId: '1', why: 'exception' as const, text: 'Error: refused, token=abc123' },
  };
  const text = describeStop(
    session,
    [],
    [value('apiKey', '"sk-1"'), value('options', '{ user: "sam", password: "hunter2", port: 1 }')],
  );
  for (const secret of ['abc123', 'sk-1', 'hunter2']) expect(text).not.toContain(secret);
  expect(text).toContain('port: 1');
});

test('breakpoints are turned off and removed from the list, and keep what they were told', async () => {
  const user = userEvent.setup();
  await act(async () => {
    await client.debug.setBreakpoint({ path: STEEP, line: 12, when: 'cup > 1' });
    await client.debug.setBreakpoint({ path: STEEP, line: 22 });
  });
  const first = await screen.findByRole('switch', { name: 'Stop at steep.ts:12' });
  expect(screen.getByText('when cup > 1')).toBeTruthy();
  await user.click(first);
  await waitFor(() => expect(first.getAttribute('aria-checked')).toBe('false'));
  expect(useDebug.getState().breakpoints[0]?.when).toBe('cup > 1');
  await user.click(screen.getByRole('button', { name: 'Remove the breakpoint at steep.ts:22' }));
  await waitFor(() => expect(useDebug.getState().breakpoints).toHaveLength(1));
});

test('values of the last stop never stand beside a new one for long', async () => {
  await pauseInSteep();
  await waitFor(() => expect(within(values()).getByRole('treeitem', { name: /^cup:/ })).toBeTruthy());
  const real = client.debug.scopes;
  let answer = () => {};
  const slow = vi.spyOn(client.debug, 'scopes').mockImplementation(async (...ask) => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    return real(...ask);
  });
  await press('debug.into');
  await screen.findByText('Asking the program.');
  expect(screen.queryByRole('treeitem', { name: /^cup:/ })).toBeNull();
  answer();
  slow.mockRestore();
  await waitFor(() => expect(values()).toBeTruthy());
});

test('a key right behind a step still means the same', async () => {
  await pauseInSteep();
  vi.spyOn(client.debug, 'step').mockImplementation(async (id) => {
    const session = useDebug.getState().sessions.find((s) => s.id === id);
    if (session) useDebug.setState({ sessions: [{ ...session, state: 'running', paused: undefined }] });
  });
  await press('debug.over');
  expect(useDebug.getState().sessions[0]?.state).toBe('running');
  // F5 would ask what to run otherwise, and F11 would fill the screen.
  expect(commandById('debug.goOn')?.when?.()).toBe(true);
  expect(commandById('debug.into')?.when?.()).toBe(true);
  expect(commandById('debug.start')?.when?.()).toBe(false);
});

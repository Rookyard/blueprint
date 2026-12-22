// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AgentSession, ApiClient, ChatItem, Focus, Project } from '../../../shared';
import { connectApi } from '../../api';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { registerPanel } from '../../workspace/registry';
import { resetWorkspace, togglePanel, useWorkspace } from '../../workspace/store';
import { followAgain, followWho, startWatching, useWatch } from './engine';
import { mentioned } from './scenes';
import { readBoxes } from './testing';

const steep = 'src/steep.ts';
const app = 'src/App.ts';
const disk: Record<string, string> = {
  [steep]: 'export function steep() {\n  return 1;\n}\n',
  [app]: 'export function App() {\n  return 2;\n}\n',
};
const at = '2026-12-22T06:00:00.000Z';
const session = (id: string, status: AgentSession['status'] = 'working'): AgentSession => ({
  id,
  agentId: `agent_${id}`,
  title: id,
  status,
  startedAt: at,
  lastActiveAt: at,
  workspace: 'shared',
});
const setStatus = (id: string, status: AgentSession['status']) =>
  useAgents.setState((s) => ({ sessions: { ...s.sessions, [id]: session(id, status) } }));
const focus = (id: string, more: Partial<Focus>) =>
  useAgents.setState((s) => ({
    focus: {
      ...s.focus,
      [id]: { sessionId: id, agentId: `agent_${id}`, at, doing: 'edit', title: 'Edit', ...more },
    },
  }));
const say = (id: string, item: ChatItem) =>
  useAgents.setState((s) => ({
    items: { ...s.items, [id]: [...(s.items[id] ?? []).filter((i) => i.id !== item.id), item] },
  }));
const ask = (id: string, n: number): void =>
  say(id, { id: `you${n}`, at, type: 'you', input: { text: 'Please' } });
const edit = (path: string, after: string, status: 'running' | 'done' = 'done'): ChatItem => ({
  id: `edit-${path}-${after.length}`,
  at,
  type: 'tool',
  kind: 'edit',
  title: 'Edit',
  status,
  places: [{ path }],
  edits: [{ path, before: disk[path] ?? null, after }],
});
/** Lets reading and parsing finish, then time pass. */
const pass = async (ms = 0) => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(ms);
};
const place = () => useWatch.getState().scene?.place;

let stop = () => {};
beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(window, { innerWidth: 1440 });
  connectApi({
    on: () => () => {},
    files: { read: async (path: string) => ({ text: disk[path] ?? null }) },
    graph: { parseText: readBoxes },
  } as unknown as ApiClient);
  const read = await Promise.all(Object.entries(disk).map(([path, text]) => readBoxes(path, text)));
  const symbols = Object.fromEntries(read.flat().map((s) => [s.id, s]));
  const files = Object.fromEntries(
    Object.keys(disk).map((path) => [
      path,
      {
        path,
        language: 'typescript' as const,
        lines: 4,
        symbols: Object.keys(symbols).filter((id) => id.startsWith(path)),
        imports: [],
        packages: [],
      },
    ]),
  );
  useGraph.setState({ graph: { version: 1, status: 'ready', files, symbols, wires: {}, areas: [] } });
  registerPanel({
    id: 'watch',
    side: 'right',
    title: '',
    icon: (() => null) as never,
    order: 1,
    component: () => null,
  });
  resetWorkspace();
  useAgents.setState(useAgents.getInitialState(), true);
  useSettings.setState(useSettings.getInitialState(), true);
  useProject.setState({ current: { id: 'p' } as Project });
  stop = startWatching();
  useAgents.setState({ sessions: { a: session('a'), b: session('b') } });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

test('shows the function that is being typed, letter by letter', async () => {
  ask('a', 1);
  const added = '\nexport function cupTimes() {\n  return [steep()];\n}\n';
  for (let i = 1; i <= added.length; i++) {
    focus('a', { path: steep, draft: disk[steep] + added.slice(0, i) });
    await pass(30);
  }
  const { scene, moves } = useWatch.getState();
  expect(scene?.place).toMatchObject({ name: 'cupTimes', isNew: true, symbolId: `${steep}#cupTimes` });
  expect(scene?.text).toBe(disk[steep] + added);
  // Getting its name isn't a move.
  expect(moves).toBe(1);
});

test('looks at a long draft now and then, and at the finished edit right away', async () => {
  let looks = 0;
  connectApi({
    on: () => () => {},
    files: { read: async (path: string) => ({ text: disk[path] ?? null }) },
    graph: {
      parseText: async (...args: Parameters<typeof readBoxes>) => {
        looks++;
        return readBoxes(...args);
      },
    },
  } as unknown as ApiClient);
  ask('a', 1);
  const added = `\nexport function cupTimes() {\n${'  steep();\n'.repeat(200)}}\n`;
  // Out of sight: someone is chatting in the panel meanwhile.
  focus('a', { path: steep, draft: disk[steep] });
  togglePanel('right', 'chat', true);
  for (let i = 0; i < 100; i++) {
    focus('a', { path: steep, draft: disk[steep] + added.slice(0, i * 20) });
    await pass(30);
  }
  // Three seconds of typing, at thirty updates a second.
  expect(looks).toBeLessThan(15);
  // The last piece and the finished edit arrive together, while a look may be going on.
  focus('a', { path: steep, draft: disk[steep] + added });
  say('a', edit(steep, disk[steep] + added));
  await pass(20);
  expect(useWatch.getState().at.a).toMatchObject({ finished: true, text: disk[steep] + added });
});

test('opens the panel by itself once per request, and stays closed when closed', async () => {
  ask('a', 1);
  focus('a', { doing: 'read', path: app });
  await pass();
  expect(useWorkspace.getState().right.panel).toBe('chat');
  focus('a', { path: app, draft: `${disk[app]}\n` });
  expect(useWorkspace.getState().right).toMatchObject({ open: true, panel: 'watch' });
  togglePanel('right', 'chat', true);
  focus('a', { path: steep, draft: `${disk[steep]}\n` });
  await pass(500);
  expect(useWorkspace.getState().right.panel).toBe('chat');
  ask('a', 2);
  focus('a', { path: app, draft: `${disk[app]}\n\n` });
  expect(useWorkspace.getState().right.panel).toBe('watch');
});

test('never opens over the code in a window where it would float', async () => {
  Object.assign(window, { innerWidth: 900 });
  togglePanel('right', 'chat', false);
  ask('a', 1);
  focus('a', { path: app, draft: `${disk[app]}\n` });
  await pass();
  expect(useWorkspace.getState().right.open).toBe(false);
  // With a wider window there's room next to it.
  Object.assign(window, { innerWidth: 1440 });
  focus('a', { path: app, draft: `${disk[app]}\n\n` });
  expect(useWorkspace.getState().right).toMatchObject({ open: true, panel: 'watch' });
});

test('never covers a message the person is still writing, and respects the setting', async () => {
  document.body.innerHTML = '<section><textarea></textarea></section>';
  const box = document.querySelector('textarea')!;
  box.value = 'And also';
  box.focus();
  ask('a', 1);
  focus('a', { path: app, draft: `${disk[app]}\n` });
  expect(useWorkspace.getState().right.panel).toBe('chat');
  box.value = '';
  focus('a', { path: app, draft: `${disk[app]}\n\n` });
  expect(useWorkspace.getState().right.panel).toBe('watch');

  resetWorkspace();
  useSettings.setState((s) => ({ watch: { ...s.watch, follow: false } }));
  ask('a', 2);
  focus('a', { path: app, draft: `${disk[app]}//` });
  expect(useWorkspace.getState().right.panel).toBe('chat');
});

test('holds still when the person works in the code, and follows again when asked', async () => {
  document.body.innerHTML =
    '<main><p id="code"></p><div data-watch><p id="own"></p></div></main><section id="chat"></section>';
  togglePanel('right', 'watch', true);
  const press = (id: string) =>
    document.getElementById(id)?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  focus('a', { path: steep, draft: `${disk[steep]}\n` });
  await pass();
  press('own');
  press('chat');
  expect(useWatch.getState().held).toBe(false);
  press('code');
  expect(useWatch.getState().held).toBe(true);
  focus('a', { path: app, symbolId: `${app}#App`, draft: disk[app]!.replace('2', '3') });
  await pass(3000);
  expect(place()?.path).toBe(steep);
  expect(useWatch.getState().at.a?.place?.path).toBe(app);
  followAgain();
  expect(place()?.path).toBe(app);
});

test('nothing is held when the setting is off or no agent is working', async () => {
  document.body.innerHTML = '<main><p id="code"></p></main>';
  togglePanel('right', 'watch', true);
  focus('a', { path: steep, draft: `${disk[steep]}\n` });
  await pass();
  const press = () => document.getElementById('code')?.dispatchEvent(new Event('wheel', { bubbles: true }));
  useSettings.setState((s) => ({ watch: { ...s.watch, pauseWhenIAct: false } }));
  press();
  expect(useWatch.getState().held).toBe(false);
  useSettings.setState((s) => ({ watch: { ...s.watch, pauseWhenIAct: true } }));
  setStatus('a', 'ready');
  press();
  expect(useWatch.getState().held).toBe(false);
});

test('an agent that hands over whole edits is followed too', async () => {
  ask('a', 1);
  const after = `${disk[app]}\nexport function late() {\n  return 3;\n}\n`;
  say('a', edit(app, after));
  await pass();
  expect(useWatch.getState().scene).toMatchObject({ whole: true, finished: true, text: after });
  expect(place()?.name).toBe('late');
  // Reading on in the same file keeps the finished text, not the one on disk.
  focus('a', { doing: 'read', path: app, title: 'Read App.ts' });
  await pass();
  expect(useWatch.getState().scene?.text).toBe(after);
});

test('an old conversation that is loaded again moves nothing', async () => {
  setStatus('a', 'ready');
  say('a', edit(app, `${disk[app]}// more\n`));
  await pass(1000);
  expect(useWatch.getState().scene).toBeNull();
  expect(useWorkspace.getState().right.panel).toBe('chat');
});

test('running a command clears the stage, thinking leaves it alone', async () => {
  focus('a', { path: steep, draft: `${disk[steep]}\n` });
  await pass();
  focus('a', { doing: 'think', title: 'Thinking' });
  await pass(1000);
  expect(place()?.path).toBe(steep);
  expect(useWatch.getState().scene?.doing).toBe('think');
  focus('a', { doing: 'run', title: 'npm test' });
  await pass(1000);
  expect(useWatch.getState().scene).toMatchObject({ place: null, command: 'npm test' });
});

test('one agent can be picked, and a finished one makes room for the others', async () => {
  focus('a', { path: steep, draft: `${disk[steep]}\n` });
  await pass();
  focus('b', { path: app, draft: `${disk[app]}\n` });
  await pass(100);
  expect(useWatch.getState().scene?.sessionId).toBe('a');
  followWho('b');
  expect(useWatch.getState().scene?.sessionId).toBe('b');
  followWho('a');
  expect(useWatch.getState().scene?.sessionId).toBe('a');
  followWho('latest');
  useAgents.setState((s) => ({ focus: { b: s.focus.b! } }));
  await pass(500);
  expect(useWatch.getState().scene?.sessionId).toBe('b');
});

test('closing the project forgets everything', async () => {
  focus('a', { path: steep, draft: `${disk[steep]}\n` });
  await pass();
  useProject.setState({ current: null });
  expect(useWatch.getState().scene).toBeNull();
  expect(useWatch.getState().at).toEqual({});
});

test('a draft is wired to what it mentions, and only to that', async () => {
  const draft = `${disk[steep]}
export const MOST = 3;
/** App is only a word here. */
export function Cup() {
  const at = { steep: 'App' };
  return <b title="App">{MOST}{at.App}</b>;
}
export function next() {
  return MOST > 1 ? steep : null;
}
`;
  const boxes = await readBoxes('src/steep.tsx', draft);
  const near = (name: string) => {
    const box = boxes.find((b) => b.name === name)!;
    const found = {
      path: steep,
      symbolId: box.id,
      name,
      kind: box.kind,
      range: box.range,
      changed: null,
      isNew: true,
    };
    return mentioned(draft, found, boxes).map((b) => b.name);
  };
  expect(near('Cup')).toEqual(['MOST']);
  expect(near('next')).toEqual(['MOST', 'steep']);
});

test('held still for an agent that then finishes, the view goes on to one still at work', async () => {
  setStatus('a', 'working');
  setStatus('b', 'working');
  focus('a', { path: steep, doing: 'read' });
  await pass(500);
  togglePanel('right', 'watch', true);
  const main = document.body.appendChild(document.createElement('main'));
  main.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(useWatch.getState().held).toBe(true);
  focus('b', { path: app, doing: 'read' });
  await pass(3000);
  expect(place()?.path).toBe(steep);
  setStatus('a', 'ready');
  await pass(700);
  expect(useWatch.getState().held).toBe(false);
  expect(place()?.path).toBe(app);
  main.remove();
});

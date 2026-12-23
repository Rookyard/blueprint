// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ChatItem, ConnectedAgent, Swarm } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { api, connectApi } from '../../api';
import { settleEverything } from '../../app/closing';
import { startAgents, useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { startProject, useProject } from '../../state/project';
import { startSettings } from '../../state/settings';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { allPanels, commandById, viewType } from '../../workspace/registry';
import { useWorkspace } from '../../workspace/store';
import { closeSignIn } from '../agents/store';
import './index';
import { ChatPanel } from './ChatPanel';
import { askAgent, draftMessage, showSession } from './public';
import { RowView } from './Rows';
import { toRows } from './row-list';
import { clearDraft, draftOf, enterProject, NEW, setDraft, useChat } from './store';
import { clearPlan, whoJoins } from './swarm/plan';
import { SwarmView, statusOf } from './swarm/SwarmView';

const agent = (id: string, name: string, color: number): ConnectedAgent => ({
  id,
  kind: id === 'practice' ? 'practice' : 'codex',
  name,
  color,
  auth: 'none',
  hasKey: false,
  addedAt: '2026-01-01T00:00:00.000Z',
});
const at = '2026-12-22T10:00:00.000Z';

async function begin(agents: ConnectedAgent[]): Promise<ApiClient> {
  const client = createMemoryApi({ agents, settings: { name: 'Sam', setupDone: true } });
  connectApi(client);
  await Promise.all([startSettings(), startProject(), startAgents()]);
  await client.projects.openSample();
  return client;
}
const show = () =>
  render(
    <UiProvider>
      <ChatPanel visible />
    </UiProvider>,
  );
const writingBox = () => screen.getByRole('textbox', { name: /^Message to/ }) as HTMLTextAreaElement;

beforeEach(() => {
  useAgents.setState({ connected: [], sessions: {}, items: {}, focus: {}, swarms: {} });
  useChat.setState({
    projectId: null,
    open: NEW,
    listing: false,
    agentId: null,
    drafts: {},
    choices: {},
    focus: 0,
  });
  // Leaving a project keeps what was being written, so this comes after.
  localStorage.clear();
  clearPlan();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the panel', () => {
  it('is registered with its view and commands', () => {
    expect(allPanels('right').some((p) => p.id === 'chat')).toBe(true);
    expect(viewType('swarm')?.tile?.order).toBe(5);
    expect(commandById('chat.new')).toBeDefined();
  });

  it('offers one clear way to connect when nobody is there, and the practice agent', async () => {
    await begin([]);
    show();
    expect(screen.getByRole('button', { name: 'Connect an agent' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /practice agent/ }));
    await waitFor(() => expect(writingBox()).toBeTruthy());
    expect(useAgents.getState().connected.map((a) => a.kind)).toEqual(['practice']);
  });

  it('shows the way to a real agent when only the practice agent is there for a project of their own', async () => {
    await begin([agent('practice', 'Practice agent', 0)]);
    show();
    expect(screen.queryByRole('button', { name: 'Connect an agent' })).toBeNull();
    act(() => useProject.setState((s) => ({ current: s.current && { ...s.current, isSample: false } })));
    expect(screen.getByRole('button', { name: 'Connect an agent' })).toBeTruthy();
  });

  it('asks who to talk to when someone wants to ask an agent and has none', async () => {
    await begin([]);
    act(() => askAgent({ attach: [{ kind: 'file', path: 'src/App.tsx' }] }));
    expect(await screen.findByRole('dialog', { name: 'Connect an agent' })).toBeTruthy();
    expect(useChat.getState().drafts[NEW]?.attach).toEqual([{ kind: 'file', path: 'src/App.tsx' }]);
    await userEvent.keyboard('{Escape}');
  });

  it('starts a conversation with Enter, and keeps new lines with Shift+Enter', async () => {
    await begin([agent('practice', 'Practice agent', 0)]);
    show();
    const start = vi.spyOn(api.agents, 'send');
    await userEvent.type(writingBox(), 'One{Shift>}{Enter}{/Shift}Two{Enter}');
    await waitFor(() => expect(start).toHaveBeenCalled());
    expect(start.mock.calls[0]?.[1]).toEqual({ text: 'One\nTwo' });
    await waitFor(() => expect(useChat.getState().open).not.toBe(NEW));
    expect(writingBox().value).toBe('');
    await userEvent.click(writingBox());
    await userEvent.keyboard('{ArrowUp}');
    expect(writingBox().value).toBe('One\nTwo');
    await userEvent.keyboard('{ArrowDown}');
    expect(writingBox().value).toBe('');
  });

  it('stays with a new conversation when the news about it comes late', async () => {
    await begin([agent('practice', 'Practice agent', 0)]);
    show();
    const send = vi.spyOn(api.agents, 'send').mockResolvedValue();
    vi.spyOn(api.agents, 'start').mockResolvedValue({
      id: 'late',
      agentId: 'practice',
      title: 'Teapots',
      status: 'starting',
      startedAt: at,
      lastActiveAt: at,
      workspace: 'shared',
    });
    await userEvent.type(writingBox(), 'Hello{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalledWith('late', { text: 'Hello' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(useChat.getState().open).toBe('late');
    expect(screen.getByRole('button', { name: 'Teapots' })).toBeTruthy();
  });

  it("says that work only in an agent's own copy goes along with its conversation", async () => {
    await begin([agent('a', 'Ada', 0)]);
    const session = {
      id: 's1',
      agentId: 'a',
      title: 'Teapots',
      status: 'ready' as const,
      startedAt: at,
      lastActiveAt: at,
      workspace: 'own-copy' as const,
      swarmId: 'w1',
    };
    const member = { sessionId: 's1', agentId: 'a', part: '', state: 'done', changed: ['a.ts', 'b.ts'] };
    show();
    // What the project had arrives first, which is nothing.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    act(() =>
      useAgents.setState({
        sessions: { s1: session },
        swarms: { w1: { id: 'w1', members: [member] } } as never,
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Teapots' }));
    const end = vi.spyOn(api.agents, 'end');
    await userEvent.click(screen.getByRole('button', { name: /^Delete/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('what the agent changed in 2 files of its own copy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(end).not.toHaveBeenCalled();
  });

  it('keeps a half-written message for when the person comes back to the project', async () => {
    enterProject('one');
    setDraft(NEW, { text: 'A long and careful message', attach: [{ kind: 'file', path: 'a.ts' }] });
    enterProject('two');
    expect(draftOf(useChat.getState(), NEW).text).toBe('');
    enterProject('one');
    expect(draftOf(useChat.getState(), NEW)).toMatchObject({
      text: 'A long and careful message',
      attach: [{ path: 'a.ts' }],
    });
    // A restart begins with nothing in memory.
    setDraft(NEW, { text: 'A longer one' });
    window.dispatchEvent(new Event('pagehide'));
    useChat.setState({ projectId: null, drafts: {} });
    enterProject('one');
    expect(draftOf(useChat.getState(), NEW).text).toBe('A longer one');
    window.dispatchEvent(new Event('pagehide'));
    useChat.setState({ projectId: null, drafts: { [NEW]: { text: 'From home', attach: [], pictures: [] } } });
    enterProject('one');
    expect(draftOf(useChat.getState(), NEW).text).toBe('A longer one\n\nFrom home');
    clearDraft(NEW);
    enterProject('two');
    enterProject('one');
    expect(draftOf(useChat.getState(), NEW).text).toBe('');
  });

  it('attaches a file with "@"', async () => {
    await begin([agent('a', 'Ada', 0)]);
    show();
    await userEvent.type(writingBox(), 'Look at @steep.t');
    const list = await screen.findByRole('listbox');
    await waitFor(() => expect(within(list).getAllByRole('option')[0]?.textContent).toContain('steep.ts'));
    await userEvent.keyboard('{Enter}');
    expect(writingBox().value).toBe('Look at steep.ts ');
    expect(useChat.getState().drafts[NEW]?.attach).toEqual([{ kind: 'file', path: 'src/lib/steep.ts' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Take off steep.ts' }));
    expect(useChat.getState().drafts[NEW]?.attach).toEqual([]);
  });

  it('takes a pasted picture only when the agent can look at it', async () => {
    const client = await begin([agent('practice', 'Practice agent', 0)]);
    const session = await client.agents.start({ agentId: 'practice', title: 'T' });
    showSession(session.id);
    show();
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });
    const paste = () => fireEvent.paste(writingBox(), { clipboardData: { files: [file], types: ['Files'] } });
    await waitFor(() => expect(writingBox()).toBeTruthy());
    paste();
    await new Promise((r) => setTimeout(r, 30));
    expect(useChat.getState().drafts[session.id]?.pictures ?? []).toEqual([]);
    const now = useAgents.getState().sessions[session.id]!;
    act(() =>
      useAgents.setState({ sessions: { [session.id]: { ...now, status: 'ready', pictures: true } } }),
    );
    paste();
    expect(await screen.findByAltText('shot.png')).toBeTruthy();
    const send = vi.spyOn(api.agents, 'send').mockResolvedValue();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledWith(session.id, {
      text: '',
      pictures: [{ name: 'shot.png', type: 'image/png', data: 'iVBORw==' }],
    });
  });

  it('keeps what was typed when sending fails', async () => {
    await begin([agent('a', 'Ada', 0)]);
    show();
    vi.spyOn(api.agents, 'start').mockRejectedValue(new Error('No program.'));
    await userEvent.type(writingBox(), 'Precious words{Enter}');
    await waitFor(() => expect(api.agents.start).toHaveBeenCalled());
    expect(writingBox().value).toBe('Precious words');
  });

  it('takes a draft from elsewhere without sending or losing anything', async () => {
    await begin([agent('a', 'Ada', 0)]);
    const start = vi.spyOn(api.agents, 'start');
    const send = vi.spyOn(api.agents, 'send');
    useWorkspace.setState((s) => ({ right: { ...s.right, open: false, panel: 'watch' } }));
    show();
    await userEvent.type(writingBox(), 'My words');
    draftMessage({
      text: 'Explain this',
      attach: [{ kind: 'symbol', symbolId: 'src/lib/steep.ts#steepSeconds' }],
    });
    await waitFor(() => expect(writingBox().value).toBe('My words\n\nExplain this'));
    expect(screen.getByText('steepSeconds')).toBeTruthy();
    expect(useWorkspace.getState().right).toMatchObject({ open: true, panel: 'chat' });
    expect(start).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps a draft within its project', () => {
    useProject.setState({ current: null });
    draftMessage({ text: 'Before any project' });
    enterProject('one');
    expect(useChat.getState().drafts[NEW]?.text).toBe('Before any project');
    enterProject('two');
    expect(useChat.getState().drafts).toEqual({});
    // The next project opened while the chat was closed, so the chat hasn't been in it yet.
    const now = { id: 'three', name: 'Three', root: '/three', openedAt: '', fileCount: 0, isSample: false };
    useProject.setState({ current: now });
    draftMessage({ text: 'For the third' });
    enterProject('three');
    expect(useChat.getState().drafts[NEW]?.text).toBe('For the third');
  });

  it('looks through what was said with Ctrl+F, and goes back with Escape', async () => {
    const client = await begin([agent('practice', 'Practice agent', 0)]);
    const session = await client.agents.start({ agentId: 'practice', title: 'Teapots' });
    show();
    await userEvent.click(writingBox());
    await userEvent.keyboard('{Control>}f{/Control}');
    const search = screen.getByRole('textbox', { name: /talked about/ });
    expect(document.activeElement).toBe(search);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(writingBox()));
    await userEvent.keyboard('{Control>}f{/Control}');
    await userEvent.keyboard('teap{Enter}');
    expect(useChat.getState()).toMatchObject({ open: session.id, listing: false });
    expect(writingBox().value).toBe('');
  });

  it('lists conversations and opens one', async () => {
    const client = await begin([agent('practice', 'Practice agent', 0)]);
    const one = await client.agents.start({ agentId: 'practice', title: 'About tea' });
    await client.agents.start({ agentId: 'practice', title: 'About cups' });
    show();
    showSession(one.id);
    const title = await screen.findByRole('button', { name: /About tea/, expanded: false });
    await userEvent.click(title);
    await userEvent.click(screen.getByRole('button', { name: /About cups/ }));
    await screen.findByRole('button', { name: /About cups/, expanded: false });
  });
});

describe('entries', () => {
  const one = async (items: ChatItem[]) => {
    const client = await begin([agent('practice', 'Practice agent', 0)]);
    const session = await client.agents.start({ agentId: 'practice', title: 'T' });
    const connected = useAgents.getState().connected[0];
    render(
      <UiProvider>
        {toRows(items).map((row) => (
          <RowView key={row.key} row={row} session={session} agent={connected} tail={false} />
        ))}
      </UiProvider>,
    );
    return session;
  };

  it('asks with clear buttons and says what "always" means', async () => {
    const ask: ChatItem = {
      id: 'q',
      at,
      type: 'ask',
      title: 'Run a command?',
      detail: 'npm test',
      risk: 'high',
      always: 'Run npm test',
      outside: true,
      options: [
        { id: 'n', label: "Don't", meaning: 'deny' },
        { id: 'a', label: 'Always', meaning: 'always' },
        { id: 'y', label: 'Run it', meaning: 'allow' },
      ],
    };
    const session = await one([ask]);
    const answer = vi.spyOn(api.agents, 'answer').mockResolvedValue();
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Run it', 'Always', "Don't"]);
    expect(screen.getByText(/outside the project's folder/)).toBeTruthy();
    expect(
      screen.getByText(/Always means: run npm test, for Practice agent, in this project only/),
    ).toBeTruthy();
    // The buttons go once it's answered. The keyboard stays in the conversation.
    const log = document.createElement('div');
    log.setAttribute('role', 'log');
    log.tabIndex = 0;
    const question = screen.getByRole('region', { name: 'Practice agent asks' });
    question.before(log);
    log.append(question);
    await userEvent.click(screen.getByRole('button', { name: 'Always' }));
    expect(answer).toHaveBeenCalledWith(session.id, 'q', 'a');
    expect(document.activeElement).toBe(log);
  });

  it('says what to do about a problem, with a button that does it', async () => {
    const end = (more: object): ChatItem => ({ id: 'e', at, type: 'turn-end', reason: 'failed', ...more });
    const client = await begin([agent('practice', 'Practice agent', 0)]);
    const session = await client.agents.start({ agentId: 'practice' });
    const codex = { ...agent('x', 'Codex, work', 1), auth: 'own-sign-in' as const };
    const show = (item: ChatItem) =>
      render(
        <UiProvider>
          {toRows([item]).map((row) => (
            <RowView key={row.key} row={row} session={session} agent={codex} tail={false} />
          ))}
        </UiProvider>,
      );
    const signIn = vi.spyOn(api.agents, 'signIn').mockReturnValue(new Promise(() => {}));
    const { unmount } = show(
      end({ message: "Codex isn't signed in.", hint: 'Look in Settings.', fix: 'sign-in' }),
    );
    expect(screen.getByText("Codex isn't signed in.")).toBeTruthy();
    // The button says it already.
    expect(screen.queryByText('Look in Settings.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('x'));
    act(() => closeSignIn());
    unmount();

    show(end({ message: 'It stopped.', hint: 'Its last words: out of cheese' }));
    expect(screen.getByText('Its last words: out of cheese')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });

  it('shows the start of a long message, and all of it when asked', async () => {
    const log = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    await one([{ id: 'y', at, type: 'you', input: { text: log } }]);
    const words = screen.getByText(/line 0/);
    expect(words.dataset.cut).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Show all of it' }));
    expect(words.dataset.cut).toBeUndefined();
  });

  it('never runs what a message contains, or loads pictures from it', async () => {
    const text =
      'Hi <img src=x onerror=alert(1)> <script>x</script> ![a](https://evil.example/p.png) [go](javascript:alert(1))';
    await one([{ id: 'a', at, type: 'agent', text, streaming: false }]);
    expect(document.querySelector('img, script')).toBeNull();
    expect([...document.querySelectorAll('a')].every((a) => a.href.startsWith('https://'))).toBe(true);
  });
  it('says where a link goes when its words name another place', async () => {
    const text =
      'See [**github.com**/kettle](https://evil.example/kettle) and [the docs](https://nodejs.org).';
    await one([{ id: 'a', at, type: 'agent', text, streaming: false }]);
    const links = [...document.querySelectorAll('a')].map((a) => a.textContent);
    expect(links).toEqual(['github.com/kettle (evil.example)', 'the docs']);
  });

  it('shows what changed and takes it out again', async () => {
    const client = await begin([agent('practice', 'Practice agent', 0)]);
    const read = await client.files.read('src/lib/steep.ts');
    await client.files.save({ path: 'src/lib/steep.ts', text: `${read.text}\n// x\n`, baseHash: read.hash });
    const [moment] = (await client.history.list({ limit: 1 })).moments;
    const session = await client.agents.start({ agentId: 'practice', title: 'T' });
    const undo = vi.fn(async () => ({ ok: true as const, moment: moment! }));
    const history = { get: (id: string) => client.history.get(id), undoOnly: undo };
    connectApi({ ...client, history: history as unknown as ApiClient['history'] });
    const [, row] = toRows([{ id: 'e', at, type: 'turn-end', reason: 'done', momentId: moment?.id }]);
    render(
      <UiProvider>
        <RowView row={row!} session={session} tail />
      </UiProvider>,
    );
    await screen.findByText('Changed 1 file');
    await userEvent.click(screen.getByRole('button', { name: 'Take out' }));
    expect(undo).toHaveBeenCalledWith(moment?.id);
    await screen.findByRole('button', { name: 'Taken out' });
  });
});

describe('the agents view', () => {
  const view = () =>
    render(
      <UiProvider>
        <SwarmView params={{}} tabId="t" visible />
      </UiProvider>,
    );

  it('starts a swarm only when everyone has a part', async () => {
    await begin([agent('a', 'Ada', 0), agent('b', 'Bo', 1)]);
    const { graph } = useGraph.getState();
    useGraph.setState({ graph: { ...graph, files: { 'src/lib/steep.ts': {} as never } } });
    view();
    const start = vi.spyOn(api.agents, 'startSwarm').mockResolvedValue({} as never);
    await userEvent.click(screen.getByRole('button', { name: 'Start a swarm' }));
    const go = () => screen.getByRole('button', { name: 'Start 2 agents' }) as HTMLButtonElement;
    expect(go().disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('What they should build together'), 'Better tea');
    await userEvent.type(screen.getByLabelText("Ada's part"), 'The timer');
    expect(screen.getByText('One agent has no part yet.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Bo's part"), 'The shelf');
    // From the project's own folders, or typed.
    await userEvent.click(screen.getAllByRole('button', { name: 'Pick a folder' })[1]!);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'src/lib' }));
    expect((screen.getAllByLabelText('Stays in')[1] as HTMLInputElement).value).toBe('src/lib');
    useGraph.setState({ graph });
    fireEvent.change(screen.getAllByLabelText('Stays in')[1]!, {
      target: { value: './src\\components/, ../x' },
    });
    await userEvent.click(go());
    expect(start).toHaveBeenCalledWith({
      goal: 'Better tea',
      workspace: 'shared',
      members: [
        { agentId: 'a', brief: 'The timer', area: [] },
        { agentId: 'b', brief: 'The shelf', area: ['src/components'] },
      ],
    });
  });

  it('puts suggested parts into the lanes for the person to change', async () => {
    await begin([agent('a', 'Ada', 0)]);
    view();
    vi.spyOn(api.agents, 'suggestSplit').mockResolvedValue([
      { brief: 'First', area: ['src/lib'] },
      { brief: 'Second', area: [] },
      { brief: 'Third', area: [] },
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Start a swarm' }));
    await userEvent.type(screen.getByLabelText('What they should build together'), 'Tea');
    await userEvent.click(screen.getByRole('button', { name: 'Ask Ada to split it up' }));
    await waitFor(() => expect(screen.getAllByLabelText("Ada's part")).toHaveLength(3));
    const parts = screen.getAllByLabelText("Ada's part") as HTMLTextAreaElement[];
    expect(parts.map((p) => p.value)).toEqual(['First', 'Second', 'Third']);
    expect(useAgents.getState().swarms).toEqual({});
  });

  it('counts everyone, shows what they ask, and lets one that failed try again', async () => {
    await begin([agent('a', 'Ada', 0), agent('b', 'Bo', 1)]);
    const session = (id: string, status: 'asking' | 'failed') => ({
      id: `s${id}`,
      agentId: id,
      title: id,
      status,
      startedAt: at,
      lastActiveAt: at,
      workspace: 'own-copy' as const,
      swarmId: 's',
    });
    const member = (id: string, state: string, more = {}) =>
      ({ agentId: id, brief: `Part ${id}`, area: [], sessionId: `s${id}`, state, ...more }) as never;
    const swarm = (id: string, more = {}): Swarm => ({
      id,
      goal: `Goal ${id}`,
      workspace: 'own-copy',
      startedAt: at,
      status: 'working',
      overlaps: [],
      members: [member('a', 'working'), member('b', 'failed', { problem: 'The line went dead.' })],
      ...more,
    });
    const ask = { id: 'q', at, type: 'ask', title: 'Install a package?', risk: 'low', options: [] } as never;
    act(() =>
      useAgents.setState({
        sessions: { sa: session('a', 'asking'), sb: session('b', 'failed') },
        items: { sa: [ask] },
        swarms: {
          s: swarm('s', { startedAt: '2030-01-01T00:00:00.000Z' }),
          // From before the app was closed. Its work would be easy to forget in a list of old ones.
          old: swarm('old', { status: 'stopped', members: [member('c', 'done', { changed: ['x.ts'] })] }),
        },
      }),
    );
    view();
    expect(screen.getByText('1 needs an answer, 1 ran into a problem')).toBeTruthy();
    expect(screen.getByText('Install a package?')).toBeTruthy();
    expect(screen.getByText('Stopped. Bring in what you want to keep.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bring in 1 file' })).toBeTruthy();
    const retry = vi.spyOn(api.agents, 'retry').mockResolvedValue();
    const bo = within(screen.getByRole('article', { name: 'Bo' }));
    await userEvent.click(bo.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledWith('sb');
  });

  it('starts with one account of each program, and leaves the other to be picked', () => {
    const [mine, work] = [agent('a', 'Codex', 0), { ...agent('b', 'Codex, work', 1), profileFolder: '/b' }];
    const other = { ...agent('c', 'Goose', 2), kind: 'goose' };
    expect(whoJoins([mine, work, other], null)).toEqual(['a', 'c']);
    // At work, someone has the other one set to be used first.
    expect(whoJoins([mine, work, other], 'b')).toEqual(['b', 'c']);
    // Two of one kind without a sign-in of their own, such as two API keys, are two agents.
    expect(whoJoins([mine, agent('b', 'Bo', 1)], null)).toEqual(['a', 'b']);
  });

  it('sums up how a swarm ended, with nobody left out', () => {
    const swarm = (workspace: Swarm['workspace'], members: object[]): Swarm => ({
      ...{ id: 's', goal: 'Tea', startedAt: at, overlaps: [], workspace },
      status: 'merging',
      members: members.map((m) => ({ agentId: 'a', brief: 'x', area: [], state: 'done', ...m })) as never,
    });
    expect(statusOf(swarm('shared', [{ changed: ['a', 'b'] }, { changed: ['b'] }, {}]), 0)).toBe(
      'Finished. 2 files changed.',
    );
    expect(statusOf(swarm('shared', [{}, { state: 'failed' }, { state: 'stopped' }]), 0)).toBe(
      'Finished. 1 ran into a problem, 1 stopped.',
    );
    expect(statusOf(swarm('own-copy', [{ merged: ['a'] }, { changed: ['b'], conflicts: ['b'] }]), 0)).toBe(
      'Finished. 1 file brought in. 1 file needs a decision.',
    );
    expect(statusOf(swarm('own-copy', [{ changed: ['a'] }]), 0)).toBe(
      'Finished. Bring in what you want to keep.',
    );
    expect(statusOf(swarm('shared', [{}]), 0)).toBe('Finished');
  });

  it('offers the parts a practice agent knows', async () => {
    await begin([agent('practice', 'Pim', 0)]);
    view();
    await userEvent.click(screen.getByRole('button', { name: 'Start a swarm' }));
    const [first] = screen.getAllByRole('button', { name: 'Let me keep a favorite tea' });
    await userEvent.click(first!);
    expect((screen.getAllByLabelText("Pim's part")[0] as HTMLTextAreaElement).value).toBe(
      'Let me keep a favorite tea',
    );
    // Taken, so it isn't offered to the other one.
    expect(screen.queryByRole('button', { name: 'Let me keep a favorite tea' })).toBeNull();
  });

  it('says once that an agent needs an answer', async () => {
    await begin([agent('a', 'Ada', 0), agent('b', 'Bo', 1)]);
    const session = (id: string, status: 'working' | 'asking') => ({
      id,
      agentId: id,
      title: id,
      status,
      startedAt: at,
      lastActiveAt: at,
      workspace: 'shared' as const,
      swarmId: 's',
    });
    act(() => useWorkspace.setState((s) => ({ right: { ...s.right, open: true, panel: 'watch' } })));
    const member = (id: string) => ({ agentId: id, brief: `Part ${id}`, area: [], sessionId: id });
    act(() =>
      useAgents.setState({
        sessions: { a: session('a', 'asking'), b: session('b', 'working') },
        swarms: {
          s: {
            id: 's',
            goal: 'Better tea',
            workspace: 'shared',
            startedAt: at,
            status: 'working',
            overlaps: [],
            members: [
              { ...member('a'), state: 'working' },
              { ...member('b'), state: 'working' },
            ],
          },
        },
      }),
    );
    view();
    expect(screen.getByText('1 needs an answer, 1 working')).toBeTruthy();
    const ada = within(screen.getByRole('article', { name: 'Ada' }));
    expect(ada.getByText('Needs your answer')).toBeTruthy();
    expect(ada.queryByText('Waiting for your answer')).toBeNull();
  });
});

it('says so when an agent waits for an answer out of sight', async () => {
  await begin([agent('a', 'Ada', 0)]);
  render(
    <UiProvider>
      <Toasts />
    </UiProvider>,
  );
  const session = (status: 'working' | 'asking') => ({
    s: {
      id: 's',
      agentId: 'a',
      title: 'T',
      status,
      startedAt: at,
      lastActiveAt: at,
      workspace: 'shared' as const,
    },
  });
  // Watch shows the question itself, so nothing is put on top of it.
  act(() => useWorkspace.setState((s) => ({ right: { ...s.right, open: true, panel: 'watch' } })));
  act(() => useAgents.setState({ sessions: session('asking') }));
  expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
  act(() => useWorkspace.setState((s) => ({ right: { ...s.right, open: false } })));
  act(() => useAgents.setState({ sessions: session('working') }));
  act(() => useAgents.setState({ sessions: session('asking') }));
  await userEvent.click(await screen.findByRole('button', { name: 'Answer' }));
  expect(useChat.getState().open).toBe('s');

  // Answered somewhere else, in Watch for example: the message has nothing left to say.
  const now = (status: 'asking' | 'working') =>
    act(() => useAgents.setState((s) => ({ sessions: { s: { ...s.sessions.s!, status } } })));
  act(() => useChat.setState({ open: NEW }));
  now('working');
  now('asking');
  expect(await screen.findByText('Ada needs your answer.')).toBeTruthy();
  now('working');
  await waitFor(() => expect(screen.queryByText('Ada needs your answer.')).toBeNull());
});

it('asks before closing while an agent works', async () => {
  await begin([agent('a', 'Ada', 0)]);
  expect(await settleEverything()).toBe(true);
  useAgents.setState({
    sessions: {
      s: {
        id: 's',
        agentId: 'a',
        title: 'T',
        status: 'working',
        startedAt: at,
        lastActiveAt: at,
        workspace: 'shared',
      },
    },
  });
  render(<UiProvider>{null}</UiProvider>);
  const stop = vi.spyOn(api.agents, 'stop').mockResolvedValue();
  const first = settleEverything();
  await userEvent.click(await screen.findByRole('button', { name: 'Keep working' }));
  expect(await first).toBe(false);
  expect(stop).not.toHaveBeenCalled();
  const second = settleEverything();
  await userEvent.click(await screen.findByRole('button', { name: 'Stop it and close' }));
  expect(await second).toBe(true);
  expect(stop).toHaveBeenCalledWith('s');
});

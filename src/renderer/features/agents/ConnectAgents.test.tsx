// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ConnectedAgent, Detected } from '../../../shared';
import { AppError } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { startAgents, useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { settingsNow, startSettings } from '../../state/settings';
import { UiProvider } from '../../ui/UiProvider';
import { ConnectAgents, connectAgent } from './public';
import { useConnect } from './store';

// The real one needs a screen to measure letters on.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    private place?: HTMLElement;
    loadAddon() {}
    open(place: HTMLElement) {
      this.place = place;
    }
    write(text: string) {
      this.place?.append(text);
    }
    focus() {}
    dispose() {}
    onData() {}
    onResize() {}
    attachCustomKeyEventHandler() {}
  },
}));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));

const claude: Detected = { kind: 'claude-code', found: true, signedIn: 'yes', signedInWith: 'plan' };
const codex: Detected = { kind: 'codex', found: true, signedIn: 'no' };
const gemini: Detected = { kind: 'gemini-cli', found: true, version: '0.71', signedIn: 'unknown' };
const agent = (more: Partial<ConnectedAgent> = {}): ConnectedAgent => ({
  id: 'agent_1',
  kind: 'claude-code',
  name: 'Claude Code',
  color: 0,
  auth: 'own-sign-in',
  hasKey: false,
  addedAt: '2026-12-22T00:00:00.000Z',
  ...more,
});

let api: ApiClient;
/** What's on this computer. Tests change it halfway, like a person installing something. */
let computer: Detected[];
const onConnected = vi.fn();
const user = userEvent.setup();

async function start(
  mode: 'setup' | 'manage' | 'dialog',
  { here = [], agents = [] }: { here?: Detected[]; agents?: ConnectedAgent[] } = {},
) {
  computer = here;
  api = createMemoryApi({ agents, settings: { appearance: { motion: 'calm' } } });
  vi.spyOn(api.agents, 'detect').mockImplementation(async (kind) =>
    computer.filter((d) => !kind || d.kind === kind),
  );
  vi.spyOn(api.agents, 'check').mockResolvedValue({ ok: true, message: 'Hello there.' });
  vi.spyOn(api.agents, 'signIn').mockResolvedValue({ terminalId: 'term_1' });
  vi.spyOn(api.agents, 'models').mockResolvedValue([]);
  vi.spyOn(api.agents, 'connect');
  vi.spyOn(api.agents, 'update');
  vi.spyOn(api.agents, 'disconnect');
  vi.spyOn(api.terminal, 'close').mockResolvedValue(undefined);
  vi.spyOn(api.terminal, 'history').mockResolvedValue('Open this page to sign in');
  connectApi(api);
  await Promise.all([startSettings(), startAgents()]);
  if (mode === 'dialog') act(() => connectAgent());
  else
    render(
      <UiProvider>
        <ConnectAgents mode={mode} onConnected={onConnected} />
      </UiProvider>,
    );
  await screen.findByRole('button', { name: 'Look again' });
}
const press = async (name: string | RegExp) => user.click(await screen.findByRole('button', { name }));
const names = () => useAgents.getState().connected.map((a) => a.name);

beforeEach(() => {
  onConnected.mockClear();
  useConnect.setState({
    found: {},
    looked: false,
    looking: false,
    hello: {},
    signingIn: null,
    installs: {},
    fresh: null,
  });
});
afterEach(async () => {
  if (screen.queryByRole('dialog', { name: 'Connect an agent' })) await user.keyboard('{Escape}');
  cleanup();
});

it('in a browser preview, never asks for a key and says what the installed app does', async () => {
  computer = [];
  api = createMemoryApi();
  connectApi(api);
  await Promise.all([startSettings(), startAgents()]);
  const { app } = useProject.getState();
  useProject.setState({ app: { ...app, isPreview: true } });
  render(
    <UiProvider>
      <ConnectAgents mode="manage" />
    </UiProvider>,
  );
  expect(await screen.findByText(/This is a preview in your browser/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add a key' })).toBeNull();
  await press(/Connect Practice agent/i);
  await waitFor(() => expect(names()).toEqual(['Practice agent']));
  useProject.setState({ app });
});

describe('in setup', () => {
  it('connects a program that is signed in, with one press and no question to it', async () => {
    await start('setup', { here: [claude] });
    expect(screen.getByText('Found, signed in with your plan')).toBeTruthy();
    await press('Connect Claude Code');
    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(names()).toEqual(['Claude Code']);
    expect(onConnected).toHaveBeenCalledOnce();
    // A hello costs the person a little, so it isn't sent when there's nothing to find out.
    expect(api.agents.check).not.toHaveBeenCalled();
  });

  it('gives the keyboard to the agent that was connected', async () => {
    await start('setup', { here: [claude] });
    await press('Connect Claude Code');
    const more = await screen.findByRole('button', { name: 'More for Claude Code' });
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it('says hello to a program that cannot say whether it is signed in', async () => {
    await start('setup', { here: [gemini] });
    await press('Connect Gemini CLI');
    expect(await screen.findByText('Hello there.')).toBeTruthy();
    expect(api.agents.check).toHaveBeenCalledOnce();
  });

  it('offers to sign in when the hello finds that out', async () => {
    await start('setup', { here: [gemini] });
    vi.mocked(api.agents.check).mockResolvedValue({
      ok: false,
      message: "Gemini CLI isn't signed in.",
      fix: 'sign-in',
    });
    await press('Connect Gemini CLI');
    await screen.findByText(/isn't signed in/);
    expect(screen.queryByText('Connected')).toBeNull();
    await press('Sign in');
    expect(await screen.findByRole('dialog', { name: 'Sign in to Gemini CLI' })).toBeTruthy();
  });

  it('shows how to get one when there is none, and finds it afterwards', async () => {
    await start('setup');
    expect(screen.getByText(/didn't find a coding agent it can use yet/)).toBeTruthy();
    await press('How to get Claude Code');
    expect(screen.getByText('irm https://claude.ai/install.ps1 | iex')).toBeTruthy();
    computer = [claude];
    await press("It's installed, look again");
    expect(await screen.findByRole('button', { name: 'Connect Claude Code' })).toBeTruthy();
  });

  it('leaves out what a first run does not need', async () => {
    await start('setup', { here: [claude] });
    expect(screen.queryByText('Another agent')).toBeNull();
    expect(screen.queryByRole('button', { name: /Practice agent/ })).toBeNull();
  });
});

describe('with only a desktop app, or nothing', () => {
  const noCode: Detected = {
    kind: 'claude-code',
    found: false,
    signedIn: 'unknown',
    desktopApp: { name: 'Claude', why: 'no-program' },
  };
  const locked: Detected = {
    kind: 'codex',
    found: false,
    signedIn: 'unknown',
    desktopApp: { name: 'ChatGPT', why: 'locked' },
  };
  /** The installer's terminal, ended by hand. */
  const installer = () => {
    let changed: ((now: unknown) => void) | undefined;
    const on = api.on.bind(api);
    vi.spyOn(api, 'on').mockImplementation(((name: never, listener: never) => {
      if (name === 'terminal:changed') changed = listener;
      return on(name, listener);
    }) as typeof api.on);
    vi.spyOn(api.agents, 'install').mockResolvedValue({ terminalId: 'term_9' });
    return () => act(async () => changed?.({ id: 'term_9', running: false, exitCode: 0 }));
  };

  it('says that the app is here, what is missing, and shows the command before running it', async () => {
    await start('setup', { here: [noCode, locked] });
    expect(screen.getByText(/^The Claude and ChatGPT apps are here/)).toBeTruthy();
    expect(screen.getByText('You have the Claude app. One step is missing')).toBeTruthy();
    expect(screen.getByText(/when you first open its Code tab/)).toBeTruthy();
    expect(screen.getByText(/keeps its Codex where other apps can't start it/)).toBeTruthy();
    expect(screen.getByText('irm https://claude.ai/install.ps1 | iex')).toBeTruthy();
  });
  it('installs with one press, then offers the sign-in by itself', async () => {
    await start('setup', { here: [noCode] });
    const end = installer();
    await press('Install Claude Code here');
    expect(api.agents.install).toHaveBeenCalledExactlyOnceWith('claude-code');
    expect(await screen.findByRole('application', { name: 'Installing Claude Code' })).toBeTruthy();
    computer = [{ ...claude, signedIn: 'no', signedInWith: undefined }];
    await end();
    const signIn = await screen.findByRole('button', { name: 'Sign in to Claude Code' });
    expect(document.activeElement).toBe(signIn);
    expect(api.terminal.close).toHaveBeenCalledWith('term_9');
    expect(screen.queryByRole('application')).toBeNull();
  });
  it('keeps what the installer said when the agent still is not here', async () => {
    await start('manage', { here: [noCode] });
    const end = installer();
    await press('Install Claude Code here');
    await screen.findByRole('application', { name: 'Installing Claude Code' });
    await end();
    expect((await screen.findByRole('alert')).textContent).toContain("Claude Code isn't here yet");
    expect(screen.getByRole('application', { name: 'Installing Claude Code' })).toBeTruthy();
    vi.mocked(api.agents.install).mockRejectedValue(new AppError('no-npm', 'It needs npm.', 'Get Node.js.'));
    await press('Try again');
    expect((await screen.findByRole('alert')).textContent).toBe('It needs npm. Get Node.js.');
  });
  it('takes a program someone points at, and says so when it is the wrong one', async () => {
    await start('setup');
    const pick = vi.spyOn(api.agents, 'pickProgram').mockResolvedValue(null);
    await press('How to get Claude Code');
    await press("It's somewhere else");
    expect(screen.queryByRole('alert')).toBeNull();
    pick.mockRejectedValue(new AppError('wrong-program', "That isn't Claude Code.", 'Look for claude.exe.'));
    await press("It's somewhere else");
    expect((await screen.findByRole('alert')).textContent).toBe(
      "That isn't Claude Code. Look for claude.exe.",
    );
    pick.mockResolvedValue({ ...claude, from: 'picked' });
    await press("It's somewhere else");
    expect(await screen.findByText('The one you picked, signed in with your plan')).toBeTruthy();
  });
  it('makes the one obvious step the strong button: signing in to the one that is here', async () => {
    const from = { from: 'desktop-app', desktopApp: { name: 'Claude' } } as const;
    await start('setup', { here: [{ ...claude, ...from, signedIn: 'no' }, codex] });
    const look = (name: string) => screen.getByRole('button', { name }).className;
    expect(look('Sign in to Claude Code')).toMatch(/primary/);
    expect(look('Sign in to Codex')).not.toMatch(/primary/);
    cleanup();
    await start('setup', { here: [codex, claude] });
    expect(look('Connect Claude Code')).toMatch(/primary/);
    expect(look('Sign in to Codex')).not.toMatch(/primary/);
  });
  it('says where a found one came from', async () => {
    const from = { from: 'desktop-app', desktopApp: { name: 'Claude' } } as const;
    await start('setup', { here: [{ ...claude, ...from }] });
    expect(screen.getByText('Came with the Claude app, signed in with your plan')).toBeTruthy();
  });
  it('tells where it looked, and that Linux inside Windows was left out', async () => {
    const at = 'C:\\Users\\sam\\.local\\bin';
    await start('setup', {
      here: [{ kind: 'claude-code', found: false, signedIn: 'unknown', looked: [at], linux: ['Ubuntu'] }],
    });
    expect(screen.getByText(/Linux is on this computer too \(Ubuntu\)/)).toBeTruthy();
    expect(screen.queryByText(at)).toBeNull();
    await press('Where it looked');
    expect(screen.getByText(at)).toBeTruthy();
  });
});

describe('signing in', () => {
  it("runs the program's own sign-in and connects when that says it worked", async () => {
    await start('setup', { here: [codex] });
    await press('Sign in to Codex');
    const dialog = await screen.findByRole('dialog', { name: 'Sign in to Codex' });
    expect(await within(dialog).findByText('Open this page to sign in')).toBeTruthy();
    computer = [{ ...codex, signedIn: 'yes', signedInWith: 'plan' }];
    await user.click(within(dialog).getByRole('button', { name: "I'm signed in" }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onConnected).toHaveBeenCalledOnce();
    expect(api.terminal.close).toHaveBeenCalledWith('term_1');
    expect(names()).toEqual(['Codex']);
  });

  it('stays open when the program says it is not signed in yet', async () => {
    await start('setup', { here: [codex] });
    await press('Sign in to Codex');
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: "I'm signed in" }).disabled).toBe(false),
    );
    await press("I'm signed in");
    expect((await screen.findByRole('alert')).textContent).toContain("isn't signed in yet");
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('leaves nothing behind when someone changes their mind', async () => {
    await start('setup', { here: [codex] });
    await press('Sign in to Codex');
    await press('Not now');
    await waitFor(() => expect(names()).toEqual([]));
    expect(await screen.findByRole('button', { name: 'Sign in to Codex' })).toBeTruthy();
  });

  it('keeps an agent that was there before when its new sign-in is stopped', async () => {
    await start('manage', { here: [codex], agents: [agent({ kind: 'codex', name: 'Codex' })] });
    await press('Sign in to Codex');
    await press('Not now');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(names()).toEqual(['Codex']);
  });
});

describe('with an API key', () => {
  it('asks for the key, connects, says hello, and keeps the key nowhere on the screen', async () => {
    await start('setup');
    await press('Add a key');
    await press('Connect');
    expect(screen.getByText('Paste your key here first.')).toBeTruthy();
    const field = screen.getByLabelText<HTMLInputElement>('Key');
    expect(field.type).toBe('password');
    await user.type(field, '  sk-test-1 ');
    await press('Connect');
    expect(await screen.findByText('Hello there.')).toBeTruthy();
    expect(vi.mocked(api.agents.connect).mock.calls[0]?.[0]).toMatchObject({
      kind: 'blueprint-key',
      provider: 'anthropic',
      auth: 'api-key',
      key: 'sk-test-1',
    });
    expect(JSON.stringify(useAgents.getState())).not.toContain('sk-test-1');
    expect(document.body.innerHTML).not.toContain('sk-test-1');
  });

  it('says why when the key cannot be saved, and keeps what was typed', async () => {
    await start('setup');
    vi.mocked(api.agents.connect).mockRejectedValue(
      new AppError('no-encryption', "The key can't be saved safely.", 'Sign in to Windows normally.'),
    );
    await press('Add a key');
    await user.type(screen.getByLabelText('Key'), 'sk-test-1');
    await press('Connect');
    expect((await screen.findByRole('alert')).textContent).toBe(
      "The key can't be saved safely. Sign in to Windows normally.",
    );
    expect(screen.getByLabelText<HTMLInputElement>('Key').value).toBe('sk-test-1');
  });

  it('opens the key field when the key was refused', async () => {
    await start('setup');
    vi.mocked(api.agents.check).mockResolvedValue({
      ok: false,
      message: "Anthropic didn't accept the key.",
      fix: 'key',
    });
    await press('Add a key');
    await user.type(screen.getByLabelText('Key'), 'sk-wrong');
    await press('Connect');
    await press('Change the key');
    const field = await screen.findByLabelText('New key');
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard('sk-right');
    await press('Save changes');
    await waitFor(() =>
      expect(vi.mocked(api.agents.update).mock.calls[0]?.[1]).toMatchObject({ key: 'sk-right' }),
    );
    // What it said about the old key is gone.
    await waitFor(() => expect(screen.queryByText(/didn't accept the key/)).toBeNull());
  });
});

describe('in settings', () => {
  const pick = async (item: string) => {
    await press('More for Claude Code');
    await user.click(await screen.findByRole('menuitem', { name: item }));
  };

  it('says hello when asked, and says what went wrong in the same place', async () => {
    await start('manage', { here: [claude], agents: [agent()] });
    await press('Say hello to Claude Code');
    expect(await screen.findByText('Hello there.')).toBeTruthy();
    vi.mocked(api.agents.check).mockRejectedValue(new AppError('x', "It didn't start.", 'Try again.'));
    await press('Say hello to Claude Code');
    expect((await screen.findByText(/It didn't start/)).textContent).toBe("It didn't start. Try again.");
  });

  it('changes the name and color, and gives the keyboard back', async () => {
    await start('manage', { here: [claude], agents: [agent()] });
    await pick('Change');
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    await user.clear(name);
    await user.type(name, 'Builder');
    await user.click(screen.getByRole('radio', { name: 'First color' }));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Second color' }));
    await press('Save changes');
    await waitFor(() =>
      expect(useAgents.getState().connected[0]).toMatchObject({ name: 'Builder', color: 1 }),
    );
    const more = await screen.findByRole('button', { name: 'More for Builder' });
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it('asks before it disconnects', async () => {
    await start('manage', { here: [claude], agents: [agent()] });
    await pick('Disconnect');
    await press('Cancel');
    expect(names()).toEqual(['Claude Code']);
    await pick('Disconnect');
    await press('Disconnect');
    await waitFor(() => expect(names()).toEqual([]));
  });

  it('adds a second account with a sign-in of its own', async () => {
    await start('manage', { here: [claude], agents: [agent()] });
    await pick('Add another account');
    expect((await screen.findByLabelText<HTMLInputElement>('What to call it')).value).toBe(
      'Claude Code, work',
    );
    await press('Sign in');
    expect(await screen.findByRole('dialog', { name: 'Sign in to Claude Code, work' })).toBeTruthy();
    expect(vi.mocked(api.agents.connect).mock.calls[0]?.[0]).toMatchObject({ separateProfile: true });
  });

  it('offers a second account in plain sight, only for programs that can have one', async () => {
    await start('manage', { here: [claude], agents: [] });
    expect(screen.queryByRole('button', { name: 'Add another Claude Code account' })).toBeNull();
    cleanup();
    await start('manage', { here: [claude], agents: [agent()] });
    await press('Add another Claude Code account');
    expect(await screen.findByText(/keeping work and personal separate/)).toBeTruthy();
    await press('Sign in');
    expect(vi.mocked(api.agents.connect).mock.calls[0]?.[0]).toMatchObject({
      kind: 'claude-code',
      name: 'Claude Code, work',
      separateProfile: true,
    });
  });

  it('picks which one is used first', async () => {
    const second = agent({ id: 'agent_2', kind: 'practice', name: 'Practice agent', color: 1, auth: 'none' });
    await start('manage', { here: [claude], agents: [agent(), second] });
    await pick('Use this one first');
    await waitFor(() => expect(settingsNow().agents.defaultAgentId).toBe('agent_1'));
    expect(await screen.findByText('Used first')).toBeTruthy();
  });

  it('says so when the program is gone', async () => {
    await start('manage', { agents: [agent()] });
    expect(await screen.findByText("Claude Code isn't on this computer anymore")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Say hello to Claude Code' })).toBeNull();
  });

  it('connects any other agent by its command', async () => {
    await start('manage');
    await press('Add another agent by its command');
    expect(screen.getByText(/Only use a program you trust/)).toBeTruthy();
    await press('Connect');
    expect(screen.getByText(/Type the command that starts it/)).toBeTruthy();
    await user.type(screen.getByLabelText('Command that starts it'), 'my-agent acp');
    await press('Connect');
    await waitFor(() =>
      expect(useAgents.getState().connected[0]).toMatchObject({ name: 'my-agent', address: 'my-agent acp' }),
    );
  });
});

describe('the dialog', () => {
  it('opens from anywhere, stays open after connecting, and closes when done', async () => {
    await start('dialog', { here: [claude] });
    expect(await screen.findByRole('dialog', { name: 'Connect an agent' })).toBeTruthy();
    await press('Connect Claude Code');
    await press('Done');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(names()).toEqual(['Claude Code']);
  });
});

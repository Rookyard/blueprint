/** What's on this computer, and how the last "say hello" went. Shared by setup, settings and the dialog. */
import { create } from 'zustand';
import type { AgentKindInfo, ConnectedAgent, ConnectInput, Detected } from '../../../shared';
import { AppError } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';

export interface Hello {
  busy: boolean;
  ok?: boolean;
  message?: string;
  hint?: string;
  fix?: 'sign-in' | 'install' | 'key';
}
/** A maker's installer, running in a small terminal. */
export interface Install {
  terminal: string | null;
  state: 'running' | 'looking' | 'failed';
  problem?: string;
}
interface ConnectState {
  /** By kind. Empty until the first look is over. */
  found: Record<string, Detected>;
  looking: boolean;
  looked: boolean;
  hello: Record<string, Hello>;
  /** The agent whose sign-in is open. */
  signingIn: { agent: ConnectedAgent; isNew: boolean } | null;
  /** By kind. Kept here, so an installer goes on when the screen it was started from is closed. */
  installs: Record<string, Install>;
  /** The kind that was just installed or pointed at. It's what the person is busy with. */
  fresh: string | null;
}
export const useConnect = create<ConnectState>(() => ({
  found: {},
  looking: false,
  looked: false,
  hello: {},
  signingIn: null,
  installs: {},
  fresh: null,
}));
const { getState: get, setState: set } = useConnect;

export async function lookAround(): Promise<void> {
  if (get().looking) return;
  set({ looking: true });
  try {
    const list = await api.agents.detect();
    set({ found: Object.fromEntries(list.map((d) => [d.kind, d])) });
  } finally {
    set({ looking: false, looked: true });
  }
}
/** One kind only, for "is it signed in by now?". */
export async function lookFor(kind: string): Promise<Detected | undefined> {
  const [one] = await api.agents.detect(kind);
  if (one) set((s) => ({ found: { ...s.found, [kind]: one } }));
  return one;
}

const setInstall = (kind: string, install: Install | null) =>
  set((s) => {
    const { [kind]: _before, ...rest } = s.installs;
    return { installs: install ? { ...rest, [kind]: install } : rest };
  });
const inWords = (error: unknown) =>
  error instanceof AppError
    ? [error.message, error.hint].filter(Boolean).join(' ')
    : error instanceof Error
      ? error.message
      : "It couldn't be started.";
const closeTerminal = (id: string | null | undefined) => {
  if (id) void api.terminal.close(id).catch(() => {});
};

/** Runs the maker's own installer. When it ends, the agent is looked for without being asked. */
export async function install({ kind, name }: AgentKindInfo): Promise<void> {
  const before = get().installs[kind];
  if (before && before.state !== 'failed') return;
  closeTerminal(before?.terminal);
  setInstall(kind, { terminal: null, state: 'running' });
  let terminal: string;
  try {
    terminal = (await api.agents.install(kind)).terminalId;
  } catch (error) {
    setInstall(kind, { terminal: null, state: 'failed', problem: inWords(error) });
    return;
  }
  // It was stopped before it began.
  if (!get().installs[kind]) return closeTerminal(terminal);
  setInstall(kind, { terminal, state: 'running' });
  let over = false;
  const ended = async (closed: boolean) => {
    if (over) return;
    over = true;
    stop();
    if (get().installs[kind]?.terminal !== terminal) return;
    if (!closed) setInstall(kind, { terminal, state: 'looking' });
    const now = await lookFor(kind).catch(() => undefined);
    if (get().installs[kind]?.terminal !== terminal) return;
    if (now?.found || closed) {
      if (now?.found) set({ fresh: kind });
      setInstall(kind, null);
      if (!closed) closeTerminal(terminal);
      return;
    }
    setInstall(kind, {
      terminal,
      state: 'failed',
      problem: `The installer ended, but ${name} isn't here yet. What it said is above.`,
    });
  };
  const stop = api.on('terminal:changed', (now) => {
    if (now.id === terminal && !now.running) void ended(Boolean(now.closed));
  });
  // A very quick one may have ended before anyone listened.
  const all = await api.terminal.list().catch(() => []);
  if (all.some((t) => t.id === terminal && !t.running)) await ended(false);
}
export function stopInstall(kind: string): void {
  const terminal = get().installs[kind]?.terminal;
  setInstall(kind, null);
  closeTerminal(terminal);
}
const keep = (one: Detected) => set((s) => ({ found: { ...s.found, [one.kind]: one } }));
/** The person points at the program. Nothing changes when they close the window again. */
export async function pick(kind: string): Promise<void> {
  const one = await api.agents.pickProgram(kind);
  if (!one) return;
  stopInstall(kind);
  keep(one);
  set({ fresh: kind });
}
export const forgetPick = async (kind: string) => keep(await api.agents.forgetProgram(kind));

const setHello = (id: string, hello: Hello) => set((s) => ({ hello: { ...s.hello, [id]: hello } }));
export const forgetHello = (id: string) =>
  set((s) => {
    const { [id]: _gone, ...hello } = s.hello;
    return { hello };
  });
/** Has the agent answer one short message, and keeps what came of it. */
export async function sayHello(agent: ConnectedAgent): Promise<boolean> {
  if (get().hello[agent.id]?.busy) return false;
  setHello(agent.id, { busy: true });
  try {
    const result = await api.agents.check(agent.id);
    setHello(agent.id, { busy: false, ...result });
    return result.ok;
  } catch (error) {
    setHello(agent.id, {
      busy: false,
      ok: false,
      message: error instanceof Error ? error.message : `${agent.name} didn't answer.`,
      hint: error instanceof AppError ? error.hint : undefined,
    });
    return false;
  }
}

/** "Codex", then "Codex, work", then "Codex 3": names tell accounts apart everywhere in the app. */
export function freeName(name: string): string {
  const taken = new Set(useAgents.getState().connected.map((a) => a.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}
export function connect(input: ConnectInput & { name: string }): Promise<ConnectedAgent> {
  return api.agents.connect({ ...input, name: freeName(input.name) });
}
export const openSignIn = (agent: ConnectedAgent, isNew = false) => set({ signingIn: { agent, isNew } });
export const closeSignIn = () => set({ signingIn: null });

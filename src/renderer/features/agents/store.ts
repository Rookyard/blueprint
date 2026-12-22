/** What's on this computer, and how the last "say hello" went. Shared by setup, settings and the dialog. */
import { create } from 'zustand';
import type { ConnectedAgent, ConnectInput, Detected } from '../../../shared';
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
interface ConnectState {
  /** By kind. Empty until the first look is over. */
  found: Record<string, Detected>;
  looking: boolean;
  looked: boolean;
  hello: Record<string, Hello>;
  /** The agent whose sign-in is open. */
  signingIn: { agent: ConnectedAgent; isNew: boolean } | null;
}
export const useConnect = create<ConnectState>(() => ({
  found: {},
  looking: false,
  looked: false,
  hello: {},
  signingIn: null,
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

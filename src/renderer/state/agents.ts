import { create } from 'zustand';
import type { AgentKindInfo, AgentSession, ChatItem, ConnectedAgent, Focus, Swarm } from '../../shared';
import { api } from '../api';

interface AgentsState {
  catalog: AgentKindInfo[];
  connected: ConnectedAgent[];
  sessions: Record<string, AgentSession>;
  /** Conversations, oldest entry first. */
  items: Record<string, ChatItem[]>;
  /** What each session is on right now. Missing when it isn't on anything. */
  focus: Record<string, Focus>;
  swarms: Record<string, Swarm>;
}
export const useAgents = create<AgentsState>(() => ({
  catalog: [],
  connected: [],
  sessions: {},
  items: {},
  focus: {},
  swarms: {},
}));

export const agentById = (id: string): ConnectedAgent | undefined =>
  useAgents.getState().connected.find((a) => a.id === id);
/** CSS color for an agent. Falls back to quiet ink when the agent was removed. */
export function agentColor(agents: ConnectedAgent[], id: string): string {
  const agent = agents.find((a) => a.id === id);
  return agent ? `var(--agent-${agent.color})` : 'var(--ink-3)';
}

/** Steps that wait for a yes or got a no. The question says it all, and "Running" would be untrue. */
export function heldBack(items: ChatItem[]): Set<string> {
  const held = new Set<string>();
  for (const item of items) {
    if (item.type !== 'ask' || !item.toolId) continue;
    const answer = item.options.find((o) => o.id === item.answer);
    if (item.answer === undefined || item.dropped || answer?.meaning === 'deny') held.add(item.toolId);
    else held.delete(item.toolId);
  }
  return held;
}

export async function startAgents(): Promise<void> {
  api.on('agents:connected-changed', (connected) => useAgents.setState({ connected }));
  api.on('agents:session', (session) =>
    useAgents.setState((s) => ({ sessions: { ...s.sessions, [session.id]: session } })),
  );
  api.on('agents:session-ended', ({ id }) =>
    useAgents.setState((s) => {
      const { [id]: _gone, ...sessions } = s.sessions;
      const { [id]: _said, ...items } = s.items;
      return { sessions, items };
    }),
  );
  api.on('agents:items', ({ sessionId, items }) =>
    useAgents.setState((s) => {
      const list = [...(s.items[sessionId] ?? [])];
      for (const item of items) {
        // Nearly always one of the last entries, so look from the end.
        const index = list.findLastIndex((i) => i.id === item.id);
        if (index === -1) list.push(item);
        else list[index] = item;
      }
      return { items: { ...s.items, [sessionId]: list } };
    }),
  );
  api.on('agents:focus', (focus) =>
    useAgents.setState((s) => {
      if (!('idle' in focus)) return { focus: { ...s.focus, [focus.sessionId]: focus } };
      const { [focus.sessionId]: _gone, ...rest } = s.focus;
      return { focus: rest };
    }),
  );
  api.on('agents:swarm', (swarm) =>
    useAgents.setState((s) => ({ swarms: { ...s.swarms, [swarm.id]: swarm } })),
  );
  api.on('agents:swarm-cleared', ({ id }) =>
    useAgents.setState((s) => {
      const { [id]: _gone, ...swarms } = s.swarms;
      return { swarms };
    }),
  );
  api.on('projects:opened', () => void loadSessions().catch(console.error));
  api.on('projects:closed', () => {
    whole.clear();
    useAgents.setState({ sessions: {}, items: {}, focus: {}, swarms: {} });
  });

  const [catalog, connected] = await Promise.all([api.agents.catalog(), api.agents.connected()]);
  useAgents.setState({ catalog, connected });
  await loadSessions();
}

/** Conversations belong to a project, so they change with it. */
async function loadSessions() {
  const [sessions, swarms] = await Promise.all([api.agents.sessions(), api.agents.swarms()]);
  useAgents.setState((s) => ({
    sessions: { ...Object.fromEntries(sessions.map((x) => [x.id, x])), ...s.sessions },
    swarms: { ...Object.fromEntries(swarms.map((x) => [x.id, x])), ...s.swarms },
  }));
}

/** Conversations that were read in full. The others only have what was said since the start. */
const whole = new Set<string>();
/** Reads a saved conversation, once. Call it before showing one. */
export async function loadTranscript(sessionId: string): Promise<void> {
  if (whole.has(sessionId)) return;
  whole.add(sessionId);
  try {
    const items = await api.agents.transcript(sessionId);
    useAgents.setState((s) => {
      const known = new Set(items.map((i) => i.id));
      const since = (s.items[sessionId] ?? []).filter((i) => !known.has(i.id));
      return { items: { ...s.items, [sessionId]: [...items, ...since] } };
    });
  } catch (error) {
    whole.delete(sessionId);
    throw error;
  }
}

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

export async function startAgents(): Promise<void> {
  api.on('agents:connected-changed', (connected) => useAgents.setState({ connected }));
  api.on('agents:session', (session) =>
    useAgents.setState((s) => ({ sessions: { ...s.sessions, [session.id]: session } })),
  );
  api.on('agents:session-ended', ({ id }) =>
    useAgents.setState((s) => {
      const { [id]: _gone, ...sessions } = s.sessions;
      return { sessions };
    }),
  );
  api.on('agents:items', ({ sessionId, items }) =>
    useAgents.setState((s) => {
      const list = [...(s.items[sessionId] ?? [])];
      for (const item of items) {
        const index = list.findIndex((i) => i.id === item.id);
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

  const [catalog, connected, sessions, swarms] = await Promise.all([
    api.agents.catalog(),
    api.agents.connected(),
    api.agents.sessions(),
    api.agents.swarms(),
  ]);
  useAgents.setState({
    catalog,
    connected,
    sessions: Object.fromEntries(sessions.map((s) => [s.id, s])),
    swarms: Object.fromEntries(swarms.map((s) => [s.id, s])),
  });
  for (const session of sessions) {
    const items = await api.agents.transcript(session.id);
    useAgents.setState((s) => ({ items: { ...s.items, [session.id]: items } }));
  }
}

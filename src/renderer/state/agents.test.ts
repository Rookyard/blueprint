import { beforeEach, expect, it, vi } from 'vitest';
import type { AgentSession, ApiClient, ChatItem, Focus } from '../../shared';
import { connectApi } from '../api';
import { startAgents, useAgents } from './agents';

const listeners = new Map<string, (payload: unknown) => void>();
const say = (event: string, payload: unknown) => listeners.get(event)?.(payload);
const at = '2026-12-22T06:00:00.000Z';
const words = (id: string, text: string): ChatItem => ({ id, at, type: 'agent', text, streaming: true });
const focus = (sessionId: string, draft: string): Focus => ({
  sessionId,
  agentId: 'a',
  at,
  doing: 'edit',
  title: 'Edit',
  path: 'a.ts',
  draft,
});

let sessions: () => Promise<AgentSession[]> = async () => [];
beforeEach(async () => {
  sessions = async () => [];
  vi.useFakeTimers();
  connectApi({
    on: (event: string, listener: (payload: unknown) => void) => {
      listeners.set(event, listener);
      return () => {};
    },
    agents: {
      catalog: async () => [],
      connected: async () => [],
      sessions: () => sessions(),
      swarms: async () => [],
    },
  } as unknown as ApiClient);
  await startAgents();
  say('projects:closed', {});
  vi.advanceTimersByTime(100);
});

it('draws a flood of words from four agents a few times, not once per word', () => {
  const drawn = vi.fn();
  const stop = useAgents.subscribe(drawn);
  for (let n = 1; n <= 100; n++) {
    for (const id of ['s1', 's2', 's3', 's4']) {
      say('agents:items', { sessionId: id, items: [words(`${id} ${n % 2}`, `word ${n}`)] });
      say('agents:focus', focus(id, `draft ${n}`));
    }
    vi.advanceTimersByTime(10);
  }
  vi.advanceTimersByTime(100);
  stop();
  // A second of 800 updates.
  expect(drawn.mock.calls.length).toBeLessThan(40);
  const { items, focus: now } = useAgents.getState();
  expect(items.s4?.map((i) => i.type === 'agent' && i.text)).toEqual(['word 99', 'word 100']);
  expect(now.s1?.draft).toBe('draft 100');
});

it('shows the first word at once, and never lets a finished turn overtake its last words', () => {
  say('agents:items', { sessionId: 's', items: [words('1', 'Hello')] });
  expect(useAgents.getState().items.s).toHaveLength(1);
  say('agents:items', { sessionId: 's', items: [words('2', 'and bye')] });
  const seen: number[] = [];
  const stop = useAgents.subscribe((s) => {
    if (s.sessions.s) seen.push(s.items.s?.length ?? 0);
  });
  say('agents:session', { id: 's', status: 'ready' } as AgentSession);
  stop();
  expect(seen).toEqual([2]);
});

it('never lists the conversations of the project that was open before', async () => {
  const answers: Array<(sessions: AgentSession[]) => void> = [];
  sessions = () => new Promise((resolve) => answers.push(resolve));
  say('projects:opened', {});
  say('projects:closed', {});
  say('projects:opened', {});
  answers[1]?.([{ id: 'b' } as AgentSession]);
  await vi.advanceTimersByTimeAsync(1);
  answers[0]?.([{ id: 'a' } as AgentSession]);
  await vi.advanceTimersByTimeAsync(1);
  expect(Object.keys(useAgents.getState().sessions)).toEqual(['b']);
});

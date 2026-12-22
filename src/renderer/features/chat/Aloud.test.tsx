// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentSession, ConnectedAgent } from '../../../shared';
import { useAgents } from '../../state/agents';
import { Working } from '../../ui';
import { useWorkspace } from '../../workspace/store';
import { AgentsAloud } from './Aloud';
import { useChat } from './store';

const at = '2026-12-22T10:00:00.000Z';
const session = (id: string, status: AgentSession['status'], more = {}): AgentSession => ({
  id,
  agentId: 'a',
  title: `Job ${id}`,
  status,
  startedAt: at,
  lastActiveAt: at,
  workspace: 'shared',
  ...more,
});
const now = (...sessions: AgentSession[]) =>
  act(() => useAgents.setState({ sessions: Object.fromEntries(sessions.map((s) => [s.id, s])) }));
const said = () => [...(document.querySelector('[aria-live]')?.children ?? [])].map((p) => p.textContent);

describe('what is read out about agents', () => {
  beforeEach(() => {
    useAgents.setState({ connected: [{ id: 'a', name: 'Nib' } as ConnectedAgent], sessions: {} });
    useWorkspace.setState((s) => ({ right: { ...s.right, open: true, panel: 'watch' }, focusMode: false }));
    useChat.setState({ open: '1', listing: false });
    render(<AgentsAloud />);
  });
  afterEach(cleanup);

  it('is that one is done, whatever panel is showing, and again the next time', () => {
    now(session('1', 'working'));
    expect(said()).toEqual([]);
    now(session('1', 'ready'));
    now(session('1', 'working'));
    now(session('1', 'ready'));
    expect(said()).toEqual(['Nib is done: Job 1', 'Nib is done: Job 1']);
  });
  it("is a question in the conversation in front. For others there's a message on screen", () => {
    act(() => useWorkspace.setState((s) => ({ right: { ...s.right, panel: 'terminal' } })));
    now(session('1', 'working'), session('2', 'working'));
    now(session('1', 'asking'), session('2', 'working'));
    expect(said()).toEqual([]);
    act(() => useWorkspace.setState((s) => ({ right: { ...s.right, panel: 'chat' } })));
    now(session('1', 'working'), session('2', 'working'));
    now(session('1', 'asking'), session('2', 'asking'));
    expect(said()).toEqual(['Nib has a question.']);
  });
  it('is a question while someone watches, because no message comes on screen then', () => {
    now(session('2', 'working'));
    now(session('2', 'asking'));
    expect(said()).toEqual(['Nib has a question.']);
  });
  it('is what went wrong', () => {
    now(session('1', 'working'));
    now(session('1', 'failed', { problem: { message: 'The program stopped.' } }));
    expect(said()).toEqual(['Nib ran into a problem. The program stopped.']);
  });
  it("isn't each step it takes", () => {
    render(
      <>
        <Working kind="read" label="Reading steep.ts" quiet />
        <Working kind="write" />
        <Working label="Comparing" />
      </>,
    );
    expect(screen.getAllByRole('status').map((s) => s.textContent)).toEqual(['Comparing']);
  });
});

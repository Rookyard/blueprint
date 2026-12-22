/** What other features may use from chat. */
import type { ReactNode } from 'react';
import type { Actor, PromptInput } from '../../../shared';
import { useAgents } from '../../state/agents';
import { focusPanel } from '../../workspace/focus';
import { togglePanel } from '../../workspace/store';
import { connectAgent } from '../agents/public';
import css from './Said.module.css';
import { addToDraft, openSession, useChat } from './store';

export { AgentsAloud } from './Aloud';
export { beforeAnswering } from './asking';

/** Opens the chat with something already attached, ready for the person to type. Never sends. */
export function draftMessage(input: Partial<PromptInput>): void {
  addToDraft(useChat.getState().open, input);
  togglePanel('right', 'chat', true);
}
/** The same, for a button inside a project: with nobody to talk to yet, it asks who that should be. */
export function askAgent(input: Partial<PromptInput> = {}): void {
  draftMessage(input);
  if (useAgents.getState().connected.length === 0) connectAgent();
}
/** Opens one conversation. The keyboard goes along, which also shows where it is when it's open already. */
export function showSession(sessionId: string): void {
  openSession(sessionId);
  togglePanel('right', 'chat', true);
  focusPanel('right');
}
/** The name of whoever did something. An agent's name opens the conversation it did it in. */
export function SaidIn({
  actor,
  children,
  onLeave,
}: {
  actor: Actor;
  children: ReactNode;
  /** For cards that close when someone goes somewhere from them. */
  onLeave?: () => void;
}) {
  const sessionId = actor.kind === 'agent' ? actor.sessionId : null;
  const there = useAgents((s) => sessionId !== null && sessionId in s.sessions);
  if (!there || sessionId === null) return children;
  return (
    <button
      type="button"
      className={css.said}
      title="Open the conversation"
      onClick={() => {
        onLeave?.();
        showSession(sessionId);
      }}
    >
      {children}
    </button>
  );
}

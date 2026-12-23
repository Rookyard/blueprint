/** What other features may use from chat. */
import type { ReactNode } from 'react';
import type { Actor, PromptInput } from '../../../shared';
import { api } from '../../api';
import { startSession, useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { toastError } from '../../ui';
import { focusPanel } from '../../workspace/focus';
import { togglePanel } from '../../workspace/store';
import { connectAgent } from '../agents/public';
import { rememberPrompt } from './history';
import css from './Said.module.css';
import { addToDraft, enterProject, NEW, openSession, setDraft, useChat } from './store';

export { AgentsAloud } from './Aloud';
export { beforeAnswering } from './asking';

/** Opens the chat with something already attached, ready for the person to type. Never sends. */
export function draftMessage(input: Partial<PromptInput>): void {
  // The panel may not have been open in this project yet, and it starts with this project's own words.
  const project = useProject.getState().current;
  if (project) enterProject(project.id);
  addToDraft(useChat.getState().open, input);
  togglePanel('right', 'chat', true);
}
/**
 * Sends the person's own first words to an agent, in a new conversation like any other: with the model and
 * the permissions they picked for it last. When it can't be sent, the words wait in the box.
 */
export async function startWith(agentId: string, text: string): Promise<void> {
  const project = useProject.getState().current;
  if (!project) return;
  enterProject(project.id);
  togglePanel('right', 'chat', true);
  let id: string | null = null;
  try {
    id = (await startSession({ agentId, ...useChat.getState().choices[agentId] })).id;
    openSession(id, { focus: true });
    rememberPrompt(project.id, text);
    await api.agents.send(id, { text });
  } catch (error) {
    // Nothing typed is ever lost to an error.
    if (!id) useChat.setState({ agentId });
    setDraft(id ?? NEW, { text });
    toastError(error);
  }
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

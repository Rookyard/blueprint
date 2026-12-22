/** What other areas may use from chat. */
import type { PromptInput } from '../../../shared';
import { useAgents } from '../../state/agents';
import { togglePanel } from '../../workspace/store';
import { connectAgent } from '../agents/public';
import { addToDraft, openSession, useChat } from './store';

/**
 * Opens the chat with something already attached, ready for the person to type. Never sends.
 */
export function draftMessage(input: Partial<PromptInput>): void {
  addToDraft(useChat.getState().open, input);
  togglePanel('right', 'chat', true);
}
/** The same, for a button inside a project: with nobody to talk to yet, it asks who that should be. */
export function askAgent(input: Partial<PromptInput> = {}): void {
  draftMessage(input);
  if (useAgents.getState().connected.length === 0) connectAgent();
}
/** Opens one conversation. */
export function showSession(sessionId: string): void {
  openSession(sessionId);
  togglePanel('right', 'chat', true);
}

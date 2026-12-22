/** What other areas may use from chat. */
import type { PromptInput } from '../../../shared';
import { togglePanel } from '../../workspace/store';
import { addToDraft, openSession, useChat } from './store';

export { beforeAnswering } from './asking';

/** Opens the chat with something already attached, ready for the person to type. Never sends. */
export function draftMessage(input: Partial<PromptInput>): void {
  addToDraft(useChat.getState().open, input);
  togglePanel('right', 'chat', true);
}
/** Opens one conversation. */
export function showSession(sessionId: string): void {
  openSession(sessionId);
  togglePanel('right', 'chat', true);
}

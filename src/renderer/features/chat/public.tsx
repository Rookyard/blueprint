/** What other areas may use from chat. v0: the arguments are the promise. */
import type { PromptInput } from '../../../shared';
import { togglePanel } from '../../workspace/store';

/** Opens the chat with something already attached, ready for the person to type. Never sends. */
export function draftMessage(_input: Partial<PromptInput>): void {
  togglePanel('right', 'chat', true);
}
/** Opens one conversation. */
export function showSession(_sessionId: string): void {
  togglePanel('right', 'chat', true);
}

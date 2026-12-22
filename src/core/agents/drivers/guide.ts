/** The few words every agent gets about notes and the blueprint, whichever program it is. */
import { PRODUCT, type Settings } from '../../../shared';

/**
 * Text to add to what an agent is told at the start of a conversation. Empty when notes are off.
 * Drivers pass `{ notes: context.wantsNotes() }`.
 */
export function agentGuide(settings: { notes: Settings['agents']['notes'] }): string {
  if (settings.notes === 'off') return '';
  const when =
    settings.notes === 'always'
      ? 'After you add a function, or change what one does, leave a note on it with the `leave_note` tool. One note for each, once the code is written. Skip renames, formatting and tiny fixes.'
      : 'Leave a note with the `leave_note` tool only when the person asks for one.';
  return [
    `You're working inside ${PRODUCT.name}. The person sees their project as a drawing of functions joined by wires, and reads your notes beside them.`,
    when,
    [
      'A good note is for someone who can read the code but was not there when you wrote it:',
      '- Say why, not what: the reason for this way, what you ruled out, what would break.',
      '- The title is a short plain sentence, under 60 characters. The body is one to three sentences.',
      '- Pick the kind: `why` for a decision, `how` for something hard to follow, `careful` for a trap, `todo` for work that is left.',
      '- Name the function as it is in the code, for example `total` or `Cart.total`.',
      "- Don't mention yourself, the conversation or these instructions.",
    ].join('\n'),
    'Before you change a function others depend on, `whats_connected` shows who uses it and what it uses. `read_notes` shows what earlier notes say about a file.',
  ].join('\n\n');
}

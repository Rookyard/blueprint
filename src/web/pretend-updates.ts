/** Updates for the browser preview: nothing to update, unless a picture or test asks for a state. */
import type { Emitter } from '../core/emitter';
import type { UpdateState, UpdatesApi } from '../shared';

type News = Awaited<ReturnType<UpdatesApi['whatsNew']>>;

export function pretendUpdates(
  emitter: Emitter,
  state: UpdateState = { kind: 'not-here' },
  news: News = null,
): UpdatesApi {
  const show = (next: UpdateState) => {
    state = next;
    emitter.emit('updates:changed', next);
  };
  return {
    state: async () => state,
    look: async () => state,
    get: async () => {
      if (state.kind !== 'found') return;
      const { version, notes } = state;
      show({ kind: 'getting', version, notes, part: 0.34 });
    },
    restart: async () => {},
    whatsNew: async () => news,
  };
}

const notes = `- **The Git screen** shows what changed, and saves it with a message.
- **The debugger** stops at a line and lights up the way there in the blueprint.
- New versions come by themselves. \`Settings\`, *About* says how.

[Everything that changed](https://github.com/)`;
const page = 'https://github.com/';
/** For `?update=ready` in the preview's address. */
export const pretendStates: Record<string, UpdateState> = {
  found: { kind: 'found', version: '1.1.0', notes, page, size: 128_400_000 },
  'by-hand': { kind: 'by-hand', version: '1.1.0', notes, page },
  getting: { kind: 'getting', version: '1.1.0', notes, part: 0.34 },
  ready: { kind: 'ready', version: '1.1.0', notes },
  newest: { kind: 'newest', at: new Date().toISOString() },
  off: { kind: 'off' },
};
export const pretendNews: News = { version: '1.1.0', from: '1.0.0', notes };

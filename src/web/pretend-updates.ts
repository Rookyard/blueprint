/** Updates for the browser preview: nothing to update, unless a picture or test asks for a state. */
import type { UpdateState, UpdatesApi } from '../shared';

export function pretendUpdates(state: UpdateState = { kind: 'not-here' }): UpdatesApi {
  return {
    state: async () => state,
    look: async () => state,
    get: async () => {},
    restart: async () => {},
    whatsNew: async () => null,
  };
}

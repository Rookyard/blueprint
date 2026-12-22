/** Looks for new versions of the app and puts them in place. */
import type { Emitter } from '../../core/emitter';
import type { Folder } from '../../core/platform';
import type { Settings, UpdateState, UpdatesApi } from '../../shared';

export interface UpdatesParts {
  emitter: Emitter;
  settings: () => Settings;
  data: Folder;
  /** Closes the app like the person would, asking about unsaved work. False when they stayed. */
  close: () => Promise<boolean>;
}
export function createUpdatesService(_parts: UpdatesParts): UpdatesApi & { begin(): void } {
  const state: UpdateState = { kind: 'not-here' };
  return {
    begin: () => {},
    state: async () => state,
    look: async () => state,
    get: async () => {},
    restart: async () => {},
    whatsNew: async () => null,
  };
}

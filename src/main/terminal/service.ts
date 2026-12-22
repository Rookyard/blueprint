/** v0. Owned by the `terminal` area. */
import type { Emitter } from '../../core/emitter';
import { AppError, type TerminalApi } from '../../shared';

export function createTerminalService(
  _emitter: Emitter,
  _cwd: () => string | null,
): TerminalApi & { closeAll(): void } {
  return {
    shells: async () => [],
    list: async () => [],
    create: async () => {
      throw new AppError('not-built', "The terminal isn't built yet.");
    },
    history: async () => '',
    write: async () => {},
    resize: async () => {},
    close: async () => {},
    closeAll: () => {},
  };
}

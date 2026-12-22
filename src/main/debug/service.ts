/** Starts programs under a debugger and follows them step by step. */
import type { Emitter } from '../../core/emitter';
import type { Folder } from '../../core/platform';
import type { OpenProject } from '../../core/project';
import { AppError, type DebugApi, type Settings } from '../../shared';

export interface DebugParts {
  emitter: Emitter;
  project: () => OpenProject | null;
  root: () => string | null;
  settings: () => Settings;
  /** Where breakpoints are kept, by project. */
  data: Folder;
}
export function createDebugService(_parts: DebugParts): DebugApi & { stopAll(): Promise<void> } {
  const lists = ['targets', 'sessions', 'breakpoints', 'lines'];
  return new Proxy({} as DebugApi & { stopAll(): Promise<void> }, {
    get: (_target, method) => async () => {
      if (lists.includes(String(method))) return [];
      if (method === 'targetFor') return null;
      if (method === 'stopOnErrors') return 'uncaught';
      if (method === 'stopAll') return undefined;
      throw new AppError('not-yet', "The debugger isn't connected yet.");
    },
  });
}

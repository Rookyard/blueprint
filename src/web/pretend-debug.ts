/** Debug for the browser preview, which has no programs to run: a small made-up story that answers like the real one. */
import type { Emitter } from '../core/emitter';
import type { OpenProject } from '../core/project';
import { AppError, type DebugApi } from '../shared';

export function pretendDebug(_emitter: Emitter, _project: () => OpenProject | null): DebugApi {
  return new Proxy({} as DebugApi, {
    get: (_target, method) => async () => {
      if (['targets', 'sessions', 'breakpoints', 'lines'].includes(String(method))) return [];
      if (method === 'targetFor') return null;
      if (method === 'stopOnErrors') return 'uncaught';
      throw new AppError('preview', 'This works in the installed app, not in this preview.');
    },
  });
}

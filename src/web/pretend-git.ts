/** Git for the browser preview, which has no programs to run: a small made-up story that answers like the real one. */
import type { Emitter } from '../core/emitter';
import type { OpenProject } from '../core/project';
import { AppError, type GitApi } from '../shared';

export function pretendGit(_emitter: Emitter, _project: () => OpenProject | null): GitApi {
  return new Proxy({} as GitApi, {
    get: (_target, method) => async () => {
      if (method === 'state' || method === 'refresh') return { kind: 'no-repository' };
      throw new AppError('preview', 'This works in the installed app, not in this preview.');
    },
  });
}

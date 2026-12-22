/** Runs the person's own git program for the Git screen. */
import type { Emitter } from '../../core/emitter';
import type { OpenProject } from '../../core/project';
import { AppError, type GitApi, type GitState } from '../../shared';

export interface GitParts {
  emitter: Emitter;
  /** The project that's open now, if any. */
  project: () => OpenProject | null;
  /** Its folder on the disk. */
  root: () => string | null;
}
export function createGitService(_parts: GitParts): GitApi & { stop(): Promise<void> } {
  const nothing: GitState = { kind: 'no-project' };
  return new Proxy({} as GitApi & { stop(): Promise<void> }, {
    get: (_target, method) => async () => {
      if (method === 'state' || method === 'refresh') return nothing;
      if (method === 'stop') return undefined;
      throw new AppError('not-yet', "Git isn't connected yet.");
    },
  });
}

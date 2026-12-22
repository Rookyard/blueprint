import { expect, test } from 'vitest';
import { Emitter } from '../../core/emitter';
import type { ApiClient, Project } from '../../shared';
import { connectApi } from '../api';
import { startProject, useProject } from './project';

test('a project that opens while the window is still starting is not missed', async () => {
  const emitter = new Emitter();
  const opened = { id: 'one', name: 'One' } as Project;
  connectApi({
    on: emitter.on,
    projects: {
      current: async () => null,
      // A list with a folder on a network drive takes a moment.
      recent: async () => {
        emitter.emit('projects:opened', opened);
        return [];
      },
    },
    app: { info: async () => ({ version: '1' }) },
  } as unknown as ApiClient);
  await startProject();
  expect(useProject.getState()).toMatchObject({ current: opened, recent: [], app: { version: '1' } });
});

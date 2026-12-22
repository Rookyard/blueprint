/** v0 of the desktop side of agents. Owned by the `connections` area. */
import { z } from 'zod';
import { practiceDriver } from '../../core/agents/drivers/practice';
import type { AgentHost } from '../../core/agents/service';
import type { Folder } from '../../core/platform';
import { AppError, type ConnectedAgent } from '../../shared';
import { JsonFile } from '../json-file';

export function createAgentHost(data: Folder): AgentHost {
  const file = new JsonFile<ConnectedAgent[]>(data, 'agents.json', (raw) =>
    z
      .array(z.custom<ConnectedAgent>((v) => typeof v === 'object' && v !== null && 'kind' in v))
      .parse(raw ?? []),
  );
  return {
    drivers: [practiceDriver],
    detect: async () => [],
    load: () => file.read(),
    save: (agents) => file.write(agents),
    setKey: async () => {},
    key: async () => null,
    makeProfile: async () => undefined,
    signIn: async () => {
      throw new AppError('not-built', "Signing in from here isn't built yet.");
    },
  };
}

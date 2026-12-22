/**
 * Everything of ours that needs the desktop, in one go for `main/index.ts`:
 *
 *   createAgentHost(data, { terminal, ...agentParts(commandRunner) })
 *
 * `commandRunner` comes from `main/agents/runner.ts`.
 */
import { net } from 'electron';
import { agentGuide, type CommandRunner, keyDriver } from '../core/agents/drivers';
import type { AgentDriver } from '../core/ports';
import { type Bridge, bridgeFor } from './index';

export function agentParts(runner: CommandRunner): {
  drivers: AgentDriver[];
  bridge: (context: Parameters<typeof bridgeFor>[0]) => Promise<Bridge>;
  guide: typeof agentGuide;
} {
  return {
    // The system's own network settings count, so it also works behind a company proxy.
    drivers: [keyDriver({ fetch: (url, init) => net.fetch(url, init), runner })],
    bridge: (context) => bridgeFor(context),
    guide: agentGuide,
  };
}

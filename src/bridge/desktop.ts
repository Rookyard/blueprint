/** Everything of ours that needs the desktop, ready for `main/agents/host.ts`. */
import { net } from 'electron';
import { agentGuide, keyDriver, practiceDriver } from '../core/agents/drivers';
import type { AgentDriver } from '../core/ports';
import { commandRunner } from './commands';
import { bridgeFor } from './index';

/** Our own agent for people with a key, and the practice agent. Add them to the host's drivers. */
export function ownDrivers(): AgentDriver[] {
  return [
    // Goes through the system's own network settings, so company proxies work.
    keyDriver({ fetch: (url, init) => net.fetch(url, init), runner: commandRunner() }),
    practiceDriver,
  ];
}

/** For drivers that run other programs: the notes tool, and the few words that go with it. */
export const agentExtras = {
  bridge: (context: Parameters<typeof bridgeFor>[0]) => bridgeFor(context),
  guide: agentGuide,
};

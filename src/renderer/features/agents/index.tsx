/** Connecting agents and accounts. */
import { Plugs } from '@phosphor-icons/react';
import { registerCommands } from '../../workspace/registry';
import { connectAgent } from './public';

registerCommands({
  id: 'agents.connect',
  title: 'Connect an agent',
  group: 'Agents',
  icon: Plugs,
  run: connectAgent,
});

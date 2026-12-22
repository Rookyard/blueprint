/** The first run: name, look, agent. */
import { ArrowCounterClockwise } from '@phosphor-icons/react';
import { settleEverything } from '../../app/closing';
import { enter } from '../../app/phase';
import { registerCommands } from '../../workspace/registry';

export { Setup } from './Setup';

/** Goes through the three questions again, with the answers they have now. Nothing is reset. */
export async function restartSetup(): Promise<void> {
  // The way there leaves the workspace, so unsaved files come first.
  if (await settleEverything()) enter('setup');
}

registerCommands({
  id: 'setup.again',
  title: 'Go through setup again',
  group: 'Help',
  icon: ArrowCounterClockwise,
  home: true,
  run: restartSetup,
});

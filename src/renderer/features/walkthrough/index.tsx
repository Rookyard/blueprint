/** Shows how things work the first time a project opens, and whenever someone asks. */
import { Path } from '@phosphor-icons/react';
import { useProject } from '../../state/project';
import { changeSettings } from '../../state/settings';
import { toast } from '../../ui';
import { registerCommands } from '../../workspace/registry';
import { begin } from './tour';

registerCommands({
  id: 'walkthrough.start',
  title: 'Show me around',
  group: 'Help',
  icon: Path,
  home: true,
  run: async () => {
    if (useProject.getState().current) return begin('', true);
    // There's nothing to show without a project, so it waits for one.
    await changeSettings({ walkthrough: { state: 'waiting', step: '' } });
    toast('Open a project, and it starts there.');
  },
});

/** New versions of the app: a quiet word when there's one, and the setting for it. */
import { ArrowClockwise, DownloadSimple } from '@phosphor-icons/react';
import { useUpdates } from '../../state/updates';
import { registerCommands } from '../../workspace/registry';
import { openSettings } from '../settings/public';
import { getUpdate, lookNow, restartNow, sayWhenItFails } from './actions';

const kind = () => useUpdates.getState().update.kind;
const everywhere = { anywhere: true, home: true };

sayWhenItFails();
registerCommands(
  {
    id: 'updates.look',
    title: 'Look for a new version',
    group: 'App',
    icon: ArrowClockwise,
    // The answer shows there.
    run: () => {
      openSettings('about');
      lookNow();
    },
    when: () => ['off', 'newest', 'failed'].includes(kind()),
    ...everywhere,
  },
  {
    id: 'updates.get',
    title: 'Get the new version',
    group: 'App',
    icon: DownloadSimple,
    run: getUpdate,
    when: () => ['found', 'by-hand'].includes(kind()),
    ...everywhere,
  },
  {
    id: 'updates.restart',
    title: 'Restart to update',
    group: 'App',
    icon: ArrowClockwise,
    run: restartNow,
    when: () => kind() === 'ready',
    ...everywhere,
  },
);

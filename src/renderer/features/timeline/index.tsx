/** The timeline: every change, who made it, and the way back. */
import { ClockCounterClockwise, FloppyDisk } from '@phosphor-icons/react';
import { baseName } from '../../../shared';
import { useProject } from '../../state/project';
import { later } from '../../workspace/later';
import { registerCommands, registerView } from '../../workspace/registry';
import { openView } from '../../workspace/store';
import { savePoint } from './actions';
import './halfway';
import './held';
import { nameMoment } from './NamePoint';
import type { OldVersionParams } from './OldVersion';
import type { TimelineParams } from './Timeline';

const hasProject = () => useProject.getState().current !== null;

registerView<TimelineParams>({
  type: 'timeline',
  icon: ClockCounterClockwise,
  title: () => 'Timeline',
  key: () => 'timeline',
  // The moment it was on may be cleaned up by then.
  comesBackWith: {},
  component: later(() => import('./Timeline').then((m) => m.Timeline)),
  tile: { order: 2, params: {}, label: 'Timeline' },
});
registerView<OldVersionParams>({
  type: 'old-version',
  icon: ClockCounterClockwise,
  title: ({ path }) => `${baseName(path)}, earlier`,
  key: ({ momentId, path, side }) => `${momentId}:${side}:${path}`,
  component: later(() => import('./OldVersion').then((m) => m.OldVersion)),
});
registerCommands(
  {
    id: 'timeline.open',
    title: 'Open the timeline',
    group: 'Timeline',
    icon: ClockCounterClockwise,
    when: hasProject,
    run: () => void openView('timeline', {}),
  },
  {
    id: 'timeline.save',
    title: 'Save this point on the timeline',
    group: 'Timeline',
    keys: 'Ctrl+Alt+S',
    icon: FloppyDisk,
    when: hasProject,
    run: () =>
      savePoint((moment) => {
        openView('timeline', { momentId: moment.id });
        nameMoment(moment);
      }),
  },
);

/** The timeline: every change, who made it, and the way back. */
import { ClockCounterClockwise, FloppyDisk, HardDrives } from '@phosphor-icons/react';
import { baseName } from '../../../shared';
import { useProject } from '../../state/project';
import { registerCommands, registerSettings, registerView } from '../../workspace/registry';
import { openView } from '../../workspace/store';
import { savePoint } from './actions';
import { nameMoment } from './NamePoint';
import { OldVersion, type OldVersionParams } from './OldVersion';
import { TimelineSettings } from './Settings';
import { Timeline, type TimelineParams } from './Timeline';

const hasProject = () => useProject.getState().current !== null;

registerView<TimelineParams>({
  type: 'timeline',
  icon: ClockCounterClockwise,
  title: () => 'Timeline',
  key: () => 'timeline',
  component: Timeline,
  tile: { order: 2, params: {}, label: 'Timeline' },
});
registerView<OldVersionParams>({
  type: 'old-version',
  icon: ClockCounterClockwise,
  title: ({ path }) => `${baseName(path)}, earlier`,
  key: ({ momentId, path, side }) => `${momentId}:${side}:${path}`,
  component: OldVersion,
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
registerSettings({
  id: 'timeline',
  title: 'Timeline',
  order: 55,
  icon: HardDrives,
  component: TimelineSettings,
  keywords: 'history storage disk space days size clean keep undo versions',
});

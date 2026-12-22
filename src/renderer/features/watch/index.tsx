/** "Watch your agent build". Owned by the `watch` area. */
import { ArrowsOut, Binoculars } from '@phosphor-icons/react';
import { useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { registerCommands, registerPanel, registerView, type ViewProps } from '../../workspace/registry';
import { openView, togglePanel } from '../../workspace/store';
import { followAgain, startWatching, useWatch } from './engine';
import { isBusy } from './scenes';
import { Watch } from './Watch';

const TITLE = 'Watch your agent build';

const Panel = ({ visible }: { visible: boolean }) => <Watch visible={visible} />;
const View = ({ visible }: ViewProps<Record<string, never>>) => <Watch visible={visible} big />;

registerPanel({
  id: 'watch',
  side: 'right',
  title: TITLE,
  icon: Binoculars,
  order: 2,
  component: Panel,
  useBadge: () => useAgents((s) => Object.values(s.sessions).filter(isBusy).length),
});
registerView<Record<string, never>>({
  type: 'watch',
  icon: Binoculars,
  title: () => 'Watch',
  key: () => 'watch',
  component: View,
});

const inProject = () => useProject.getState().current !== null;
registerCommands(
  {
    id: 'watch.show',
    title: TITLE,
    group: 'Agents',
    keys: 'Ctrl+Alt+W',
    icon: Binoculars,
    run: () => togglePanel('right', 'watch', true),
    when: inProject,
  },
  {
    id: 'watch.big',
    title: 'Watch your agent on the big stage',
    group: 'Agents',
    icon: ArrowsOut,
    run: () => void openView('watch', {}),
    when: inProject,
  },
  {
    id: 'watch.follow',
    title: 'Follow the agent again',
    group: 'Agents',
    run: followAgain,
    when: () => useWatch.getState().held,
  },
);

const stop = startWatching();
// While developing, a fresh copy of this file takes over from the old one.
import.meta.hot?.dispose(stop);

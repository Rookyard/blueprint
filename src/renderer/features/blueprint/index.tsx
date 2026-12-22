import { CrosshairSimple, ListBullets, MagnifyingGlass, TreeStructure } from '@phosphor-icons/react';
import { later } from '../../workspace/later';
import { registerCommands, registerView } from '../../workspace/registry';
import { openView, useWorkspace } from '../../workspace/store';
import type { BlueprintParams } from './Blueprint';
import { openBlueprint } from './open';

export type { BlueprintParams } from './Blueprint';

registerView<BlueprintParams>({
  type: 'blueprint',
  icon: TreeStructure,
  title: () => 'Blueprint',
  key: () => 'blueprint',
  component: later(() => import('./Blueprint').then((m) => m.Blueprint)),
  tile: { order: 1, params: { focus: null }, label: 'Blueprint' },
});

const isShowing = () => {
  const { tabs, panes, activePane } = useWorkspace.getState();
  const active = panes.find((p) => p.id === activePane)?.active;
  return Boolean(openBlueprint.current && active && tabs[active]?.type === 'blueprint');
};
registerCommands(
  {
    id: 'blueprint.show',
    title: 'Show the blueprint',
    group: 'Blueprint',
    keys: 'Ctrl+Shift+B',
    icon: TreeStructure,
    run: () => void openView('blueprint', { focus: null }),
  },
  {
    id: 'blueprint.find',
    title: 'Find a box',
    group: 'Blueprint',
    keys: 'Ctrl+F',
    icon: MagnifyingGlass,
    when: isShowing,
    run: () => openBlueprint.current?.find(),
  },
  {
    id: 'blueprint.fit',
    title: 'Fit the blueprint to the screen',
    group: 'Blueprint',
    icon: CrosshairSimple,
    when: isShowing,
    run: () => openBlueprint.current?.fit(),
  },
  {
    id: 'blueprint.list',
    title: 'Switch between picture and list',
    group: 'Blueprint',
    icon: ListBullets,
    when: isShowing,
    run: () => openBlueprint.current?.toggleList(),
  },
);

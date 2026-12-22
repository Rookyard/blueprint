/** "Take it apart": long functions, components, classes and files as named pieces. */
import { ArrowsOutLineVertical } from '@phosphor-icons/react';
import { nameOfSymbol, type ProjectPath } from '../../../shared';
import { useGraph } from '../../state/graph';
import { registerCommands, registerView } from '../../workspace/registry';
import { useWorkspace } from '../../workspace/store';
import { Apart, type PartsParams } from './Apart';
import { takeApart } from './public';

registerView<PartsParams>({
  type: 'parts',
  icon: ArrowsOutLineVertical,
  title: (p) => `${nameOfSymbol(p.symbolId)}, apart`,
  key: (p) => p.symbolId,
  component: Apart,
});

/** The file in the editor tab that's showing, when there is one the blueprint knows. */
function openFile(): ProjectPath | null {
  const { panes, activePane, tabs } = useWorkspace.getState();
  const tab = tabs[panes.find((p) => p.id === activePane)?.active ?? ''];
  const path = tab?.type === 'editor' ? (tab.params as { path?: unknown }).path : null;
  return typeof path === 'string' && useGraph.getState().graph.files[path] ? path : null;
}
registerCommands({
  id: 'parts.file',
  title: 'Take this file apart',
  group: 'Code',
  icon: ArrowsOutLineVertical,
  run: () => {
    const path = openFile();
    if (path) takeApart(path);
  },
  when: () => openFile() !== null,
});

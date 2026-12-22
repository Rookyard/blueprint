/** v0. Owned by the `blueprint` area. */
import { TreeStructure } from '@phosphor-icons/react';
import type { ProjectPath, SymbolId } from '../../../shared';
import { useGraph } from '../../state/graph';
import { registerView, type ViewProps } from '../../workspace/registry';
import { goTo } from '../../workspace/store';

export interface BlueprintParams {
  /** A box or a file to look at. Null shows the whole project. */
  focus: SymbolId | ProjectPath | null;
}
function Blueprint(_props: ViewProps<BlueprintParams>) {
  const graph = useGraph((s) => s.graph);
  return (
    <ul style={{ height: '100%', overflow: 'auto', padding: 16 }}>
      {Object.values(graph.symbols).map((s) => (
        <li key={s.id}>
          <button type="button" className="code" onClick={() => goTo({ symbolId: s.id })}>
            {s.signature}
          </button>
        </li>
      ))}
    </ul>
  );
}
registerView<BlueprintParams>({
  type: 'blueprint',
  icon: TreeStructure,
  title: () => 'Blueprint',
  key: () => 'blueprint',
  component: Blueprint,
  tile: { order: 1, params: { focus: null }, label: 'Blueprint' },
});

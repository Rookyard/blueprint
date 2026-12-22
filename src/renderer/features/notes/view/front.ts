import { type ProjectPath, pathOfSymbol } from '../../../../shared';
import { useWorkspace } from '../../../workspace/store';

/** The file in front of the person: in the editor, or in the middle of the blueprint. */
export function frontPath(state = useWorkspace.getState()): ProjectPath | null {
  const active = state.panes.find((p) => p.id === state.activePane)?.active;
  const tab = active ? state.tabs[active] : undefined;
  const params = (tab?.params ?? {}) as { path?: unknown; focus?: unknown };
  if (tab?.type === 'editor' && typeof params.path === 'string') return params.path;
  if (tab?.type === 'blueprint' && typeof params.focus === 'string') return pathOfSymbol(params.focus);
  return null;
}
export const useFrontPath = (): ProjectPath | null => useWorkspace(frontPath);

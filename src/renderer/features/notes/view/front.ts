import { type ProjectPath, pathOfSymbol } from '../../../../shared';
import { useWorkspace } from '../../../workspace/store';

/** The file in front of the person: in the editor, taken apart, or in the middle of the blueprint. */
export function frontPath(state = useWorkspace.getState()): ProjectPath | null {
  const active = state.panes.find((p) => p.id === state.activePane)?.active;
  const tab = active ? state.tabs[active] : undefined;
  const params = (tab?.params ?? {}) as {
    path?: unknown;
    focus?: unknown;
    symbolId?: unknown;
  };
  if (tab?.type === 'editor' && typeof params.path === 'string') return params.path;
  if (tab?.type === 'parts' && typeof params.symbolId === 'string') return pathOfSymbol(params.symbolId);
  if (tab?.type === 'blueprint' && typeof params.focus === 'string' && !params.focus.startsWith('area:')) {
    return pathOfSymbol(params.focus);
  }
  return null;
}
export const useFrontPath = (): ProjectPath | null => useWorkspace(frontPath);

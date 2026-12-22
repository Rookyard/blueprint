/** What other features may use from the timeline. */
import type { ProjectPath, SymbolId } from '../../../shared';
import { openView } from '../../workspace/store';

/** Opens the timeline with only the changes to one file or one function. */
export function showChangesTo(target: { path: ProjectPath } | { symbolId: SymbolId }): void {
  openView('timeline', { ...target });
}

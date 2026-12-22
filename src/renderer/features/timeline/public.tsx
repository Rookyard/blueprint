/** What other areas may use from the timeline. */
import type { Moment, ProjectPath, SymbolId } from '../../../shared';
import { openView } from '../../workspace/store';

export { type GoBackInput, goBackTo, takeOut, undoGoingBack } from './actions';

/** Opens the timeline at one moment, with a file or function of it in view. */
export function showMoment(
  momentId: Moment['id'],
  at: { path?: ProjectPath; symbolId?: SymbolId } = {},
): void {
  openView('timeline', { momentId, ...at });
}
/** Opens the timeline with only the changes to one file or one function. */
export function showChangesTo(target: { path: ProjectPath } | { symbolId: SymbolId }): void {
  openView('timeline', { ...target });
}

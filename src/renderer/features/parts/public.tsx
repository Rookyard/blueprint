/** What other features may use from "take it apart". The props are the promise. */
import type { SymbolId, SymbolNode } from '../../../shared';
import { useGraph } from '../../state/graph';
import { openView } from '../../workspace/store';
import { isWorthIt } from './slicing';

export { PartsList, type PartsListProps } from './PartsList';

/** Opens the full "taken apart" view. Works for a box and for a whole file. */
export function takeApart(symbolId: SymbolId): void {
  openView('parts', { symbolId });
}
/** True for long or busy code, where taking it apart really helps. Offer it there. */
export const worthTakingApart = (symbol: SymbolNode): boolean =>
  isWorthIt(symbol, useGraph.getState().out.get(symbol.id) ?? []);

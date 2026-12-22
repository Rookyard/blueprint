/** What other areas may use from "take it apart". v0: the props are the promise. */
import type { Part, SymbolId } from '../../../shared';

export interface PartsListProps {
  symbolId: SymbolId;
  onPick?: (part: Part) => void;
  /** Fewer words, for inside a box of the blueprint. */
  compact?: boolean;
}
/** A function, component, class or file as a short list of named parts in reading order. */
export function PartsList(_props: PartsListProps) {
  return null;
}
/** Opens the full "taken apart" view. */
export function takeApart(_symbolId: SymbolId): void {}

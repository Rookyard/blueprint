/** What other areas may use from the blueprint. v0: the props are the promise, the insides are not. */
import type { SymbolId } from '../../../shared';

export interface MiniBlueprintProps {
  /** The box in the middle. */
  center: SymbolId;
  /** How many steps of connected boxes to show around it. */
  reach?: number;
  /** Boxes to mark, with a CSS color, for example the one an agent is writing. */
  marks?: Record<SymbolId, string>;
  onPick?: (id: SymbolId) => void;
}
/** A small live blueprint around one box, for the watch panel and the timeline. */
export function MiniBlueprint(_props: MiniBlueprintProps) {
  return null;
}

/** Marks other features put on the blueprint: where the debugger is, which way the program went. */
import { create } from 'zustand';
import type { SymbolId } from '../../../shared';

export interface BlueprintMarks {
  /** Boxes, with a CSS color and a word or two for their label. A box that isn't showing passes its mark to the box around it. */
  boxes: Record<SymbolId, { color: string; label?: string }>;
  /** Wires to light up, from one function to the next. */
  wires: Array<{ from: SymbolId; to: SymbolId; color: string }>;
}
export const useMarks = create<{ from: Record<string, BlueprintMarks> }>(() => ({ from: {} }));

/** `source` is the feature's own name. Null takes its marks away. */
export function markBlueprint(source: string, marks: BlueprintMarks | null): void {
  useMarks.setState((s) => {
    const { [source]: _old, ...rest } = s.from;
    return { from: marks ? { ...rest, [source]: marks } : rest };
  });
}

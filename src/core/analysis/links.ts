/** What reading one file says about its connections, before the whole project is put together. */
import type { Range, SymbolId, WireKind } from '../../shared';

export interface FileLinks {
  wires: Array<{ from: SymbolId; to: SymbolId; kind: WireKind; site: Range; sure: boolean }>;
  /** Uses of a member that is only described somewhere: a method of an interface, `timer.start`. */
  through: Array<{ from: SymbolId; member: string; kind: WireKind; site: Range }>;
  /** Boxes that make such a member real. */
  gives: Array<{ member: string; box: SymbolId }>;
}

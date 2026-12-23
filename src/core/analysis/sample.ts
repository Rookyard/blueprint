/**
 * A small project in each language, for the tests every language has to pass (`checklist.test.ts`).
 * It's in `sample.ts` in the language's folder and nothing in the app uses it.
 */
import type { PartKind, SymbolId, SymbolNode } from '../../shared';

interface Edit {
  path: string;
  from: string;
  to: string;
}
export interface Sample {
  /** At least two files, of which one uses the other, with settings if the language has any. */
  files: Record<string, string>;
  /** Every box that isn't a file, with what matters about it. */
  boxes: Record<SymbolId, Partial<SymbolNode>>;
  /** Every wire: `a.rs#start calls b.rs#go`, with ` ?` at the end when it's only likely. */
  wires: string[];
  /** A change inside one function, and the names of what it touched. */
  edit: Edit & { touched: string[] };
  /** What someone's code looks like in the middle of typing. All boxes have to stay. */
  half: Edit;
  /** A box and the first level of what it's made of. */
  parts: { id: SymbolId; are: Array<`${PartKind}: ${string}`> };
  /** One of thousands of files: number `i` uses `others`. For measuring. */
  many: (i: number, others: number[]) => { path: string; text: string };
}

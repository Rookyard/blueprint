/// <reference types="vite/types/importMeta.d.ts" />
/**
 * What reads each language: `reader.ts` and `grammar.ts` in its folder, found by the name of the folder.
 * It's apart from `table.ts` because the desktop's main program also asks which files count, and must
 * not carry every reader and every grammar for that.
 */
import type { LanguageId } from '../../shared';
import type { ScannedBox } from './python/scan';
import type { ReadTree, TreeOptions } from './tree';
import type { Start, TreeFiles } from './trees';

export interface LanguageReader {
  start: Start;
  tree?: TreeOptions;
  /** Reads the text itself, without a grammar. */
  parse?: ReadTree;
  /** Finds boxes for the timeline without a parser. Without it, the parser does that too. */
  scan?: (text: string, path: string) => ScannedBox[];
}

const readers = import.meta.glob<{ reader: LanguageReader }>('./*/reader.ts', { eager: true });
/** As WebAssembly, each in a chunk of its own, so only what a project needs is loaded. */
const grammars = import.meta.glob<{ grammar: string }>('./*/grammar.ts');

/** None for TypeScript, which the compiler reads. */
export const readerFor = (id: LanguageId): LanguageReader | undefined => readers[`./${id}/reader.ts`]?.reader;
export const grammarFor = (id: LanguageId) => grammars[`./${id}/grammar.ts`];

/** Starts every reader for one project. */
export function startReaders(): Map<LanguageId, TreeFiles> {
  const shared = new Map<string, unknown>();
  return new Map(
    Object.entries(readers).map(([path, { reader }]) => [
      path.split('/')[1] as LanguageId,
      reader.start(shared),
    ]),
  );
}

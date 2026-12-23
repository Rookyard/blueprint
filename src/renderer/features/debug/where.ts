/** Lines and functions: which function a line is in, and where a function starts doing something. */
import type { ProjectGraph, ProjectPath, SymbolId, SymbolNode } from '../../../shared';

/** The innermost function around a line. The file itself when it's outside of all of them. */
export function symbolAt(graph: ProjectGraph, path: ProjectPath, line: number): SymbolId | ProjectPath {
  let found: SymbolNode | undefined;
  for (const id of graph.files[path]?.symbols ?? []) {
    const symbol = graph.symbols[id];
    if (!symbol || symbol.range.start.line > line || symbol.range.end.line < line) continue;
    if (!found || symbol.range.start.line >= found.range.start.line) found = symbol;
  }
  return found?.id ?? path;
}
/** The first line in a function that does something. Its own line when it's all on one. */
export function firstLineIn(text: string, symbol: Pick<SymbolNode, 'range' | 'nameRange'>): number {
  const lines = text.split('\n');
  const start = symbol.nameRange.start.line;
  let inside = false;
  let quoted = '';
  for (let line = start; line <= Math.min(symbol.range.end.line, lines.length); line++) {
    const words = lines[line - 1]?.trim() ?? '';
    if (!inside) {
      // Ruby writes nothing at the end of a line that begins something.
      inside = /([{:]|=>)$/.test(words) || /^def\s+[^(]*(\([^()]*\))?$/.test(words);
      continue;
    }
    if (quoted) {
      if (words.includes(quoted)) quoted = '';
      continue;
    }
    // What a Python function says about itself.
    const quote = /^[rRbBuU]*("""|''')/.exec(words)?.[1];
    if (quote) {
      if (!words.slice(words.indexOf(quote) + 3).includes(quote)) quoted = quote;
      continue;
    }
    if (/\w/.test(words) && !/^(\/\/|\/?\*|#)/.test(words)) return line;
  }
  return start;
}
/** `--port 3000 "a b"` as separate words. Quotes hold spaces, and a backslash is part of a Windows path. */
export function splitWords(text: string): string[] {
  return [...text.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(([word]) =>
    word.replace(/"([^"]*)"|'([^']*)'/g, (_all, double?: string, single?: string) => double ?? single ?? ''),
  );
}
export const joinWords = (words: readonly string[]): string =>
  words.map((w) => (/\s/.test(w) || w === '' ? (w.includes('"') ? `'${w}'` : `"${w}"`) : w)).join(' ');

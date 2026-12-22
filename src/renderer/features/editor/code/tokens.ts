/** Turns text into colored pieces, line by line, without an editor. */
import type { LanguageSupport } from '@codemirror/language';
import { type Tree, TreeFragment } from '@lezer/common';
import { highlightCode } from '@lezer/highlight';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectPath } from '../../../../shared';
import { codeHighlighter } from './highlight';
import { languageNow, loadLanguage } from './languages';

export interface Token {
  text: string;
  /** Class names, or '' for plain text. */
  look: string;
}
export type TokenLine = Token[];

/** The part that differs between two texts, found from both ends. Null when they're the same. */
export function changedSpan(a: string, b: string) {
  if (a === b) return null;
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let end = 0;
  while (end < most - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  return { fromA: start, toA: a.length - end, fromB: start, toB: b.length - end };
}

/** Reading a file for its colors never holds up the screen longer than this. */
const BUDGET = 40;

export interface Parsed {
  text: string;
  tree: Tree;
  fragments: readonly TreeFragment[];
}
/** Many boxes often show parts of one file, so the last few readings are kept. */
const lately = new Map<string, { support: LanguageSupport; parsed: Parsed }>();
const KEPT = 24;

export function parse(text: string, support: LanguageSupport, earlier?: Parsed | null): Parsed {
  const known = lately.get(text);
  if (known?.support === support) return known.parsed;
  const parsed = read(text, support, earlier);
  // Text that's being typed is read in small steps and never asked for twice.
  if (!earlier && text.length > 400 && text.length < 400_000) {
    lately.set(text, { support, parsed });
    const [oldest] = lately.keys();
    if (lately.size > KEPT && oldest !== undefined) lately.delete(oldest);
  }
  return parsed;
}
function read(text: string, support: LanguageSupport, earlier?: Parsed | null): Parsed {
  let fragments: readonly TreeFragment[] = [];
  if (earlier) {
    const span = changedSpan(earlier.text, text);
    if (!span) return earlier;
    fragments = TreeFragment.applyChanges(earlier.fragments, [span]);
  }
  const reading = support.language.parser.startParse(text, fragments);
  const until = performance.now() + BUDGET;
  let tree = reading.advance();
  let steps = 0;
  while (!tree) {
    if (++steps % 32 === 0 && reading.stoppedAt === null && performance.now() > until) {
      reading.stopAt(reading.parsedPos);
    }
    tree = reading.advance();
  }
  return { text, tree, fragments: TreeFragment.addTree(tree, fragments) };
}

/** `first` and `last` count from 0 and are both included. */
export function toLines(text: string, tree: Tree | null, first = 0, last = Infinity): TokenLine[] {
  let from = 0;
  for (let line = 0; line < first && from !== -1; line++) from = text.indexOf('\n', from) + 1 || -1;
  if (from === -1) return [];
  let to = from;
  for (let line = first; line <= last; line++) {
    const next = text.indexOf('\n', to);
    if (next === -1) {
      to = text.length;
      break;
    }
    if (line === last) {
      to = next;
      break;
    }
    to = next + 1;
  }
  if (!tree)
    return text
      .slice(from, to)
      .split('\n')
      .map((line) => (line ? [{ text: line, look: '' }] : []));
  const lines: TokenLine[] = [[]];
  highlightCode(
    text,
    tree,
    codeHighlighter,
    (piece, look) => lines.at(-1)?.push({ text: piece, look }),
    () => lines.push([]),
    from,
    to,
  );
  return lines;
}

export function useLanguage(path: ProjectPath): LanguageSupport | null {
  const [support, setSupport] = useState(() => ({ path, value: languageNow(path) }));
  useEffect(() => {
    let current = true;
    void loadLanguage(path).then((value) => current && setSupport({ path, value }));
    return () => {
      current = false;
    };
  }, [path]);
  return support.path === path ? support.value : languageNow(path);
}

/** Colored lines of a text. Growing text is read from where it changed, so live typing stays cheap. */
export function useTokens(path: ProjectPath, text: string, first?: number, last?: number): TokenLine[] {
  const support = useLanguage(path);
  const earlier = useRef<{ support: LanguageSupport; parsed: Parsed } | null>(null);
  return useMemo(() => {
    if (!support) return toLines(text, null, first, last);
    const parsed = parse(text, support, earlier.current?.support === support ? earlier.current.parsed : null);
    earlier.current = { support, parsed };
    return toLines(text, parsed.tree, first, last);
  }, [support, text, first, last]);
}

/** Splits the pieces of one line where `ranges` begin and end, and adds a class inside them. */
export function markInside(line: TokenLine, ranges: Array<[number, number]>, look: string): TokenLine {
  if (ranges.length === 0) return line;
  const out: TokenLine = [];
  let at = 0;
  for (const token of line) {
    let from = 0;
    while (from < token.text.length) {
      const here = at + from;
      const inside = ranges.find(([a, b]) => a <= here && here < b);
      const stop = inside
        ? inside[1]
        : Math.min(...ranges.filter(([a]) => a > here).map(([a]) => a), Infinity);
      const to = Math.min(token.text.length, stop - at);
      out.push({
        text: token.text.slice(from, to),
        look: inside ? `${token.look} ${look}`.trim() : token.look,
      });
      from = to;
    }
    at += token.text.length;
  }
  return out;
}

/** How many leading spaces or tabs every line that isn't blank shares. */
export function sharedIndent(lines: string[]): number {
  let shared = Infinity;
  for (const line of lines) {
    if (line.trim() === '') continue;
    shared = Math.min(shared, line.length - line.trimStart().length);
  }
  return shared === Infinity ? 0 : shared;
}
export function dropColumns(line: TokenLine, count: number): TokenLine {
  if (count === 0) return line;
  let left = count;
  const out: TokenLine = [];
  for (const token of line) {
    if (left >= token.text.length) left -= token.text.length;
    else {
      out.push(left ? { ...token, text: token.text.slice(left) } : token);
      left = 0;
    }
  }
  return out;
}

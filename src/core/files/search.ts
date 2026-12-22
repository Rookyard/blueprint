/** Finding text in files, and working out what replacing it would give. */
import ignore from 'ignore';
import { AppError, type ProjectPath, type SearchHit, type SearchQuery } from '../../shared';
import { Pace } from './pace';
import { withPlainEndings } from './text';

/** Longest piece of a line that's sent to the screen. */
const SHOWN = 300;
const LETTER = '[\\p{L}\\p{N}_]';

export interface Match {
  start: number;
  end: number;
  /** What it would become, when the query has a replacement. */
  becomes?: string;
}
export type Finder = (text: string) => Iterable<Match>;

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Turns what was typed into something that finds matches, or says what's wrong with the pattern. */
export function finderFor(query: SearchQuery): Finder {
  const typed = withPlainEndings(query.text);
  const source = query.regex ? typed : literal(typed);
  const whole = (letter: string) => `(?<!${letter})(?:${source})(?!${letter})`;
  const flags = query.caseSensitive ? 'g' : 'gi';
  let pattern: RegExp;
  try {
    pattern = new RegExp(query.wholeWord ? whole(LETTER) : source, `${flags}um`);
  } catch {
    try {
      // Some patterns people use every day aren't valid in the stricter Unicode mode.
      pattern = new RegExp(query.wholeWord ? whole('\\w') : source, `${flags}m`);
    } catch {
      throw new AppError('bad-pattern', "That pattern isn't complete yet.", 'Check brackets and slashes.');
    }
  }
  const { replacement } = query;
  const becomes = (match: RegExpExecArray): string | undefined => {
    if (replacement === undefined) return undefined;
    return query.regex ? fill(replacement, match) : replacement;
  };
  function* within(text: string, offset: number): Iterable<Match> {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (match[0] === '') {
        // Matching nothing, as `x*` does everywhere, isn't worth showing.
        pattern.lastIndex += 1;
        continue;
      }
      const start = offset + match.index;
      yield { start, end: start + match[0].length, becomes: becomes(match) };
    }
  }
  // A pattern stays on one line unless it asks for a line break, so `\s+` doesn't join lines.
  const byLine = query.regex && !/\\n|\n|\\r/.test(typed);
  if (!byLine) return (text) => within(text, 0);
  return function* (text) {
    let at = 0;
    while (at <= text.length) {
      const end = text.indexOf('\n', at);
      const stop = end === -1 ? text.length : end;
      yield* within(text.slice(at, stop), at);
      if (end === -1) return;
      at = end + 1;
    }
  };
}

/** `$1`, `$<name>`, `$&` and `$$`, plus `\n` and `\t`, as in other editors. */
function fill(replacement: string, match: RegExpExecArray): string {
  return replacement.replace(
    /\\([nt\\])|\$(?:(\$)|(&)|(\d{1,2})|<([^>]+)>)/g,
    (all, slash?: string, dollar?: string, everything?: string, number?: string, name?: string) => {
      if (slash) return slash === 'n' ? '\n' : slash === 't' ? '\t' : '\\';
      if (dollar) return '$';
      if (everything) return match[0];
      if (number) return Number(number) < match.length ? (match[Number(number)] ?? '') : all;
      return name && match.groups ? (match.groups[name] ?? '') : all;
    },
  );
}

/** Matches with their line numbers and the line around them. */
export function* hitsIn(path: ProjectPath, text: string, find: Finder): Iterable<SearchHit> {
  let line = 1;
  let lineStart = 0;
  const advance = (to: number) => {
    for (let next = text.indexOf('\n', lineStart); next !== -1 && next < to; ) {
      line++;
      lineStart = next + 1;
      next = text.indexOf('\n', lineStart);
    }
  };
  for (const match of find(text)) {
    advance(match.start);
    const start = { line, column: match.start - lineStart };
    const breaks = text.slice(match.start, match.end).split('\n');
    const last = breaks.at(-1) ?? '';
    const end =
      breaks.length === 1
        ? { line, column: match.end - lineStart }
        : { line: line + breaks.length - 1, column: last.length };
    const lineEnd = text.indexOf('\n', lineStart);
    const full = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
    const from = full.length <= SHOWN ? 0 : Math.max(0, Math.min(start.column - 60, full.length - SHOWN));
    const hit: SearchHit = { path, range: { start, end }, line: full.slice(from, from + SHOWN) };
    if (from > 0) hit.from = from;
    if (match.becomes !== undefined) hit.becomes = match.becomes;
    yield hit;
  }
}

/** `src, *.{ts,tsx}` in the words of a .gitignore: a name counts anywhere, a folder counts whole. */
export function pathFilter(include: string | undefined, exclude: string | undefined) {
  const wanted = patterns(include);
  const unwanted = patterns(exclude);
  const inside = wanted.length > 0 ? ignore().add(wanted) : null;
  const outside = unwanted.length > 0 ? ignore().add(unwanted) : null;
  return (path: ProjectPath): boolean => (inside === null || inside.ignores(path)) && !outside?.ignores(path);
}
function patterns(typed = ''): string[] {
  const list: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of `${typed},`) {
    if (char === '{') depth++;
    if (char === '}') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      const clean = current.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^!/, '\\!');
      if (clean !== '') list.push(...withoutBraces(clean));
      current = '';
    } else current += char;
  }
  return list;
}
function withoutBraces(pattern: string): string[] {
  const braces = /\{([^{}]*)\}/.exec(pattern);
  if (!braces) return [pattern];
  const before = pattern.slice(0, braces.index);
  const after = pattern.slice(braces.index + braces[0].length);
  return (braces[1] ?? '').split(',').flatMap((choice) => withoutBraces(before + choice.trim() + after));
}

export interface SearchOptions {
  files: () => Promise<ProjectPath[]>;
  /** Null for files that aren't text, or are too big to look through. */
  read: (path: ProjectPath) => Promise<string | null>;
  /** True once a newer search started. */
  outdated: () => boolean;
}
const FILES_AT_ONCE = 32;
const LONGEST = 20_000;

export async function searchFiles(query: SearchQuery, { files, read, outdated }: SearchOptions) {
  const hits: SearchHit[] = [];
  const limit = query.limit ?? 500;
  if (query.text === '') return { hits, more: false };
  const find = finderFor(query);
  const wanted = pathFilter(query.include, query.exclude);
  const pace = new Pace();
  const started = performance.now();
  const check = () => {
    if (outdated()) throw new AppError('search-replaced', 'A newer search took over.');
  };
  const paths = (await files()).filter(wanted);
  // Files are read ahead while earlier ones are looked through, and results stay in order.
  const ahead: Array<Promise<string | null>> = [];
  for (const [i, path] of paths.entries()) {
    check();
    for (let next = i + ahead.length; ahead.length < FILES_AT_ONCE && next < paths.length; next++) {
      ahead.push(read(paths[next] ?? '').catch(() => null));
    }
    const text = await ahead.shift();
    if (!text) continue;
    await pace.rest();
    check();
    for (const hit of hitsIn(path, text, find)) {
      if (hits.length >= limit) return { hits, more: true };
      hits.push(hit);
    }
    // A pattern that takes this long isn't one anybody meant to run on everything.
    if (performance.now() - started > LONGEST) return { hits, more: true };
  }
  return { hits, more: false };
}

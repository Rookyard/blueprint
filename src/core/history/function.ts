/** Going back for one function only: its old text in today's file, or a clear reason why not. */
import type { SymbolNode } from '../../shared';
import { nameOfSymbol } from '../../shared';
import { lineEnds, withLineEnds } from './merge';

export type ReadSymbols = (path: string, text: string) => Promise<SymbolNode[]>;
type Answer = { ok: true; text: string } | { ok: false; reason: string };

const COMMENT = /^(\/\/|@\w)/;
const PYTHON_COMMENT = /^(#|@\w)/;

/** Comments and decorators right above a function belong to it. */
function whole(path: string, lines: string[], symbol: SymbolNode): { from: number; to: number } | null {
  let first = symbol.range.start.line - 1;
  let column = symbol.range.start.column;
  const last = symbol.range.end.line - 1;
  if (lines[first] === undefined || lines[last] === undefined) return null;
  if (lines[first]?.slice(0, column).trim() === '') {
    const comment = path.endsWith('.py') ? PYTHON_COMMENT : COMMENT;
    for (let i = first - 1; i >= 0; i--) {
      const line = lines[i]?.trim() ?? '';
      if (line.endsWith('*/')) {
        while (i > 0 && !lines[i]?.includes('/*')) i--;
        // Not a comment that trails some other code.
        if (!lines[i]?.trim().startsWith('/*')) break;
      } else if (!comment.test(line)) break;
      first = i;
      column = (lines[i]?.length ?? 0) - (lines[i]?.trimStart().length ?? 0);
    }
  }
  const offset = (line: number) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  return { from: offset(first) + column, to: offset(last) + symbol.range.end.column };
}

export async function replaceFunction(
  path: string,
  id: string,
  now: string,
  then: string,
  read: ReadSymbols,
): Promise<Answer> {
  const name = nameOfSymbol(id);
  const [today, old] = await Promise.all([read(path, now), read(path, then)]);
  const here = today.find((s) => s.id === id);
  const there = old.find((s) => s.id === id);
  if (!there) return { ok: false, reason: `${name} wasn't in this file at that point.` };
  if (!here)
    return { ok: false, reason: `${name} isn't in today's file anymore, so there's no place to put it.` };
  const target = whole(path, now.split('\n'), here);
  const source = whole(path, then.split('\n'), there);
  if (!target || !source) return { ok: false, reason: `Couldn't find where ${name} starts and ends.` };
  const lead = (text: string, at: number) => text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  const indent = lead(now, target.from);
  const oldIndent = lead(then, source.from);
  let piece = withLineEnds(then.slice(source.from, source.to), lineEnds(now));
  if (indent !== oldIndent && (indent + oldIndent).trim() === '') {
    // It moved to another depth since, for example into a class.
    piece = piece
      .split('\n')
      .map((line, i) => (i > 0 && line.startsWith(oldIndent) ? indent + line.slice(oldIndent.length) : line))
      .join('\n');
  }
  const text = now.slice(0, target.from) + piece + now.slice(target.to);

  // Read the result again: the function must be the old one and everything else must be untouched.
  const result = await read(path, text);
  const inside = (s: SymbolNode, all: SymbolNode[]): boolean => {
    for (let at: SymbolNode | undefined = s; at; at = all.find((x) => x.id === at?.parentId)) {
      if (at.id === id) return true;
    }
    return false;
  };
  const around = new Set<string>();
  for (let at: SymbolNode | undefined = here; at?.parentId; ) {
    around.add(at.parentId);
    const parent: string = at.parentId;
    at = today.find((s) => s.id === parent);
  }
  const rest = (all: SymbolNode[]) =>
    all
      .filter((s) => !inside(s, all) && !around.has(s.id))
      .map((s) => `${s.id} ${s.bodyHash}`)
      .join('\n');
  const done = result.find((s) => s.id === id);
  if (done?.bodyHash !== there.bodyHash || rest(result) !== rest(today)) {
    return { ok: false, reason: `Putting the old ${name} in would disturb the code around it.` };
  }
  return { ok: true, text };
}

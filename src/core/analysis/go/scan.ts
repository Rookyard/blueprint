/**
 * Finds functions, types and values at the top of a Go file without a parser, for the timeline.
 * Names come out exactly as in `read.ts`.
 */
import type { ScannedBox } from '../python/scan';
import { Names } from '../text';

export function scanGo(text: string): ScannedBox[] {
  const boxes: ScannedBox[] = [];
  const names = new Names();
  const code = withoutText(text);
  const add = (own: string, kind: ScannedBox['kind'], start: number, end: number) => {
    const name = own.split('.').pop() ?? own;
    boxes.push({ own: names.take(own), name, kind, start, end: code.slice(0, end).trimEnd().length });
  };
  const top = /^(func|type|var)\b/gm;
  for (let match = top.exec(code); match; match = top.exec(code)) {
    const start = match.index;
    const end = endOf(code, start);
    top.lastIndex = Math.max(end, start + 1);
    const said = code.slice(start, end);
    if (match[1] === 'func') {
      const [, receiver, name] = /^func\s*(?:\(([^)]*)\)\s*)?([\p{L}_][\p{L}\p{N}_]*)/u.exec(said) ?? [];
      if (!name || name === '_') continue;
      const on = receiver?.replace(/\[.*$/s, '').match(/([\p{L}_][\p{L}\p{N}_]*)\s*$/u)?.[1];
      add(on ? `${on}.${name}` : name, on ? 'method' : 'function', start, end);
      continue;
    }
    const kind = match[1] === 'type' ? 'class' : 'value';
    const open = /^\w+\s*\(/.exec(said);
    const specs = open ? specsIn(code, start + open[0].length, end) : [{ from: start + 4, to: end }];
    const isOnly = specs.length === 1;
    for (const { from, to } of specs) {
      const list = /^\s*([\p{L}_][\p{L}\p{N}_]*(?:\s*,\s*[\p{L}_][\p{L}\p{N}_]*)*)/u.exec(
        code.slice(from, to),
      )?.[1];
      const all = (list ?? '').split(/\s*,\s*/).filter((name) => name && name !== '_');
      const isWhole = isOnly && (kind === 'class' || (!open && !list?.includes(',')));
      for (const name of kind === 'class' ? all.slice(0, 1) : all) {
        add(name, kind, isWhole ? start : from, isWhole ? end : to);
      }
    }
  }
  return boxes;
}

/** Text and comments as spaces, so brackets and words in them don't count. */
function withoutText(text: string): string {
  return text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|`[^`]*(?:`|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g,
    // A line that ends inside of text doesn't end anything else.
    (found) => (found[0] === '/' ? found.replace(/[^\n]/g, ' ') : '_'.repeat(found.length)),
  );
}

/** Where a declaration ends: at the end of a line, once every bracket is closed. */
function endOf(code: string, start: number): number {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const char = code[i]!;
    if (char === '{' || char === '(' || char === '[') depth++;
    else if (char === '}' || char === ')' || char === ']') depth--;
    else if (char === '\n') {
      if (depth <= 0 && !/[-+*/%&|^<>=!,.:]\s*$/.test(code.slice(Math.max(start, i - 40), i))) return i;
      // Half-written code: the next declaration at the edge ends this one.
      if (depth > 0 && /^(func|type|var|const|import)\s/.test(code.slice(i + 1, i + 8))) return i;
    }
  }
  return code.length;
}
function specsIn(code: string, start: number, end: number): Array<{ from: number; to: number }> {
  const found: Array<{ from: number; to: number }> = [];
  let at = start;
  while (at < end) {
    const skip = code.slice(at, end).search(/[^\s;]/);
    if (skip === -1 || code[at + skip] === ')') break;
    const from = at + skip;
    const to = Math.min(endOf(code, from), end);
    found.push({ from, to });
    at = Math.max(to, from + 1);
  }
  return found;
}

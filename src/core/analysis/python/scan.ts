/**
 * Finds functions, classes and top-level values in Python by lines and indentation, without a
 * parser. The timeline needs an answer right away and on broken code, where a parser would have to
 * be loaded first. Names come out exactly as in `read.ts`.
 */
import { Names } from '../text';

export interface ScannedBox {
  /** `Shop.add`, `add~2` */
  own: string;
  name: string;
  kind: 'function' | 'class' | 'method' | 'value';
  start: number;
  end: number;
  /** Where its comment starts, when it isn't the one right above it. */
  comment?: number;
  parent?: ScannedBox;
}

const DEF = /^(?:async[ \t]+)?def[ \t]+([\p{L}_][\p{L}\p{N}_]*)/u;
const CLASS = /^class[ \t]+([\p{L}_][\p{L}\p{N}_]*)/u;
const OVERLOAD = /^[ \t]*@(?:\w+\.)?overload[ \t]*(?:#.*)?$/m;
const VALUE = /^([\p{L}_][\p{L}\p{N}_]*)[ \t]*(?::[^=]+)?=(?!=)/u;

export function scanPython(text: string, isStub = false): ScannedBox[] {
  const boxes: ScannedBox[] = [];
  const names = new Names();
  const tops = new Set<string>();
  const open: Array<{ indent: number; box: ScannedBox }> = [];
  let decorated = -1;
  let lastEnd = 0;
  let at = 0;

  while (at < text.length) {
    let indent = 0;
    let from = at;
    for (; from < text.length; from++) {
      const char = text[from];
      if (char === ' ') indent++;
      else if (char === '\t') indent = (Math.floor(indent / 8) + 1) * 8;
      else if (char !== '\f') break;
    }
    const char = text[from];
    if (char === undefined) break;
    if (char === '\n' || char === '\r' || char === '#') {
      at = nextLine(text, from);
      continue;
    }
    while (open.length > 0 && indent <= open[open.length - 1]!.indent) open.pop()!.box.end = lastEnd;
    const end = endOfStatement(text, from);
    const line = text.slice(from, Math.min(end, from + 400));
    const parent = open[open.length - 1]?.box;
    if (char === '@') {
      if (decorated === -1) decorated = from;
    } else {
      const def = DEF.exec(line);
      const cls = def ? null : CLASS.exec(line);
      const name = def?.[1] ?? cls?.[1];
      const isOverload = !isStub && def && decorated !== -1 && OVERLOAD.test(text.slice(decorated, from));
      if (isOverload) {
        // Only the types of the function that comes after. See `read.ts`.
      } else if (name) {
        const box: ScannedBox = {
          own: names.take(parent ? `${parent.own}.${name}` : name),
          name,
          kind: cls ? 'class' : parent?.kind === 'class' ? 'method' : 'function',
          start: decorated === -1 ? from : decorated,
          end,
          parent,
        };
        boxes.push(box);
        if (!parent) tops.add(name);
        open.push({ indent, box });
      } else if (indent === 0) {
        const value = VALUE.exec(line)?.[1];
        if (value && !tops.has(value) && !/^__\w+__$/.test(value)) {
          tops.add(value);
          const isFunction = /^[^=]*=\s*lambda\b/.test(line);
          boxes.push({
            own: names.take(value),
            name: value,
            kind: isFunction ? 'function' : 'value',
            start: from,
            end,
          });
        }
      }
      decorated = -1;
    }
    lastEnd = end;
    at = nextLine(text, end);
  }
  for (const { box } of open) box.end = lastEnd;
  return boxes;
}

function nextLine(text: string, from: number): number {
  const line = text.indexOf('\n', from);
  return line === -1 ? text.length : line + 1;
}

/** Where a statement's last line ends, past open brackets, long strings and `\` at line ends. */
function endOfStatement(text: string, from: number): number {
  let depth = 0;
  let last = from;
  for (let i = from; i < text.length; i++) {
    const char = text[i]!;
    if (char === '#') {
      const line = text.indexOf('\n', i);
      if (line === -1) return last + 1;
      i = line - 1;
    } else if (char === '"' || char === "'") {
      i = endOfString(text, i) - 1;
      last = i;
    } else if (char === '\\') {
      if (text[i + 1] === '\r') i++;
      i++;
    } else if (char === '\n') {
      if (depth <= 0) return last + 1;
      // A bracket that never closes: a new definition at the start of a line ends it.
      if (/^(?:(?:async[ \t]+)?def|class|@|import|from)\b/.test(text.slice(i + 1, i + 12))) return last + 1;
    } else if (char === '(' || char === '[' || char === '{') {
      depth++;
      last = i;
    } else if (char === ')' || char === ']' || char === '}') {
      depth--;
      last = i;
    } else if (char !== ' ' && char !== '\t' && char !== '\r') last = i;
  }
  return Math.min(last + 1, text.length);
}

function endOfString(text: string, from: number): number {
  const quote = text[from]!;
  const long = text.startsWith(quote.repeat(3), from);
  if (long) {
    for (let i = from + 3; i < text.length; i++) {
      if (text[i] === '\\') i++;
      else if (text.startsWith(quote.repeat(3), i)) return i + 3;
    }
    return text.length;
  }
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i + 1;
    else if (text[i] === '\n') return i;
  }
  return text.length;
}

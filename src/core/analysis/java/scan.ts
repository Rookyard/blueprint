/**
 * Finds classes and methods in a Java file without a parser, for the timeline. Names come out
 * exactly as in `read.ts`.
 */
import type { ScannedBox } from '../python/scan';
import { Names } from '../text';

const HEAD =
  /(?:^|[\s;{}])(class|interface|enum|record|@\s*interface)\s+([\p{L}_$][\p{L}\p{N}_$]*)(?=[\s<{(])/u;
const WORDS = new Set(
  'if for while switch catch synchronized return new throw else do try assert super this yield'.split(' '),
);

export function scanJava(text: string): ScannedBox[] {
  const boxes: ScannedBox[] = [];
  const names = new Names();
  const code = withoutText(text);

  /** Goes through the inside of a class, one member at a time. */
  const members = (from: number, to: number, outer: string, kind: string) => {
    let at = from;
    if (kind === 'enum') {
      // The constants come first, up to a `;`.
      for (let depth = 0; at < to; at++) {
        const char = code[at]!;
        if ('({['.includes(char)) depth++;
        else if (')}]'.includes(char)) depth--;
        else if (char === ';' && depth === 0) break;
      }
      at++;
    }
    while (at < to) {
      const skip = code.slice(at, to).search(/[^\s;]/);
      if (skip === -1) return;
      const start = at + skip;
      const { end, body, isAssigned } = memberAt(code, start, to);
      at = Math.max(end, start + 1);
      const head = withoutNotes(code.slice(start, body ?? end));
      const type = isAssigned ? null : HEAD.exec(` ${head}`);
      if (type && !/\)\s*$/.test(head.slice(0, type.index))) {
        const word = type[1]!.startsWith('@') ? 'interface' : type[1]!;
        const own = outer ? `${outer}.${type[2]}` : type[2]!;
        boxes.push({ own: names.take(own), name: type[2]!, kind: 'class', start, end });
        if (body !== undefined) members(body + 1, end - 1, own, word);
        continue;
      }
      if (!outer || isAssigned) continue;
      const short = outer.split('.').pop() ?? outer;
      const called = /([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/u.exec(head)?.[1];
      const isMaker = called === short && !/[\p{L}\p{N}_$>\]]\s+$/u.test(typeBefore(head, short));
      const isCompact = kind === 'record' && !called && new RegExp(`(^|\\s)${short}\\s*$`).test(head);
      if (!isCompact && (!called || WORDS.has(called))) continue;
      // An interface that only describes a method has nothing to show for it.
      if (kind === 'interface' && body === undefined) continue;
      const name = isMaker || isCompact ? 'constructor' : called!;
      boxes.push({ own: names.take(`${outer}.${name}`), name, kind: 'method', start, end });
    }
  };
  members(0, code.length, '', 'file');
  return boxes;
}

/** What stands before the name of a method, without words like `public`. */
function typeBefore(head: string, name: string): string {
  const before = head.slice(0, head.search(new RegExp(`${name.replace(/\$/g, '\\$')}\\s*\\(`)));
  return before
    .replace(/\b(public|protected|private|static|final|abstract|synchronized|native|default|strictfp)\b/g, '')
    .replace(/^\s*<[^()]*>\s*/, '')
    .replace(/^\s+$/, '');
}
/** `@Get("/teas")` says nothing about the name of what comes after it. */
function withoutNotes(head: string): string {
  let rest = head;
  for (;;) {
    const note = /@(?!\s*interface\b)[\w.]+\s*/.exec(rest);
    if (!note) return rest;
    let end = note.index + note[0].length;
    if (rest[end] === '(') {
      let depth = 0;
      do {
        if (rest[end] === '(') depth++;
        else if (rest[end] === ')') depth--;
        end++;
      } while (depth > 0 && end < rest.length);
    }
    rest = `${rest.slice(0, note.index)} ${rest.slice(end)}`;
  }
}

/** Text and comments as spaces, so brackets and words in them don't count. */
function withoutText(text: string): string {
  return text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g,
    (found) => (found[0] === '/' ? found.replace(/[^\n]/g, ' ') : '_'.repeat(found.length)),
  );
}

/** A member ends with its `;` or with the bracket that closes its body. */
function memberAt(code: string, start: number, to: number) {
  let depth = 0;
  let body: number | undefined;
  let isAssigned = false;
  for (let i = start; i < to; i++) {
    const char = code[i]!;
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (char === '=' && depth === 0 && body === undefined) isAssigned = true;
    else if (char === '{') {
      if (depth === 0 && !isAssigned) body = i;
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0 && body !== undefined) return { end: i + 1, body, isAssigned };
      if (depth < 0) return { end: i + 1, body, isAssigned };
    } else if (char === ';' && depth === 0) return { end: i + 1, body, isAssigned };
  }
  return { end: to, body, isAssigned };
}

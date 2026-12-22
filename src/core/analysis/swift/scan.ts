/**
 * Finds types, functions and values worked out each time in a Swift file without a parser, for the
 * timeline. Names come out exactly as in `read.ts`.
 */
import type { ScannedBox } from '../python/scan';
import { Names } from '../text';
import { SCREENS } from './read';
import { readySwift, textIn } from './ready';

const MODIFIERS = new Set(
  `public private fileprivate internal open package static final lazy weak unowned mutating nonmutating override
  required convenience dynamic optional indirect isolated nonisolated distributed async infix prefix postfix
  borrowing consuming`.split(/\s+/),
);
const WORD = /[\p{L}_`][\p{L}\p{N}_`]*/uy;
const FUNCTION = /\s*([^\s(<]+|<[^\s(]*)/y;
/** What a line can start with when it goes on with the one before. */
const GOES_ON = /^(->|[.{?:+*&|=,)\]<>]|-\s|(where|async|throws|rethrows|else|as|is|catch)\b)/;
/** What a line can't end with. `Int?` and `[Tea]` can. */
const NOT_DONE = /(->|[=,:+*/&|<([]|\s-)$/;

export function scanSwift(text: string): ScannedBox[] {
  const code = withoutText(text);
  const found: Array<ScannedBox & { isMore?: boolean }> = [];
  const declared = new Set<string>();

  const wordAt = (at: number) => {
    WORD.lastIndex = at;
    return WORD.exec(code)?.[0] ?? '';
  };
  const skipSpace = (at: number) => {
    let i = at;
    while (i < code.length && /\s/.test(code[i]!)) i++;
    return i;
  };
  /** Right behind the bracket that closes the one here. */
  const closed = (at: number, to: number) => {
    let depth = 0;
    for (let i = at; i < to; i++) {
      const char = code[i]!;
      if (char === '(' || char === '[' || char === '{') depth++;
      else if (char === ')' || char === ']' || char === '}') {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    return to;
  };
  /** Goes to the end of what starts here: a body, or a line that isn't continued. */
  const finish = (from: number, to: number, isExpression: boolean) => {
    let isAssigned = isExpression;
    for (let i = from; i < to; i++) {
      const char = code[i]!;
      if (char === '(' || char === '[') i = closed(i, to) - 1;
      else if (char === '{') {
        const end = closed(i, to);
        if (!isAssigned) return { end, body: i };
        i = end - 1;
      } else if (char === '=' && !/[=!<>]/.test(code[i - 1]!) && code[i + 1] !== '=') isAssigned = true;
      else if (char === ';' || char === '}') return { end: i };
      else if (char === '\n') {
        const next = skipSpace(i);
        if (next >= to) return { end: i };
        const before = code.slice(Math.max(from, i - 80), i).trimEnd();
        if (!GOES_ON.test(code.slice(next, next + 12)) && !NOT_DONE.test(before)) return { end: i };
        i = next - 1;
      }
    }
    return { end: to };
  };

  const members = (from: number, to: number, outer: string, kind: string, isScreen: boolean) => {
    let hasMain = isScreen;
    let at = skipSpace(from);
    while (at < to) {
      if (code[at] === ';' || code[at] === '}' || code[at] === ')') {
        at = skipSpace(at + 1);
        continue;
      }
      const start = at;
      let word = '';
      for (;;) {
        if (code[at] === '@') {
          at++;
          while (at < to && /[\w.]/.test(code[at]!)) at++;
          if (code[at] === '(') at = closed(at, to);
        } else {
          word = wordAt(at);
          const next = skipSpace(at + word.length);
          const isOfType = word === 'class' && /^(func|var|let|subscript|override|final)$/.test(wordAt(next));
          if (!MODIFIERS.has(word) && !isOfType) break;
          at = code[next] === '(' ? closed(next, to) : next;
        }
        at = skipSpace(at);
      }
      const add = (own: string, name: string, box: ScannedBox['kind'], end: number, isMore = false) => {
        found.push({ own, name, kind: box, start, end: code.slice(0, end).trimEnd().length, isMore });
      };
      const inside = (name: string) => (outer ? `${outer}.${name}` : name);
      const after = skipSpace(at + word.length);
      if (
        /^(struct|class|enum|actor|protocol|extension)$/.test(word) &&
        (wordAt(after) || code[after] === '[')
      ) {
        const isMore = word === 'extension';
        const open = code.indexOf('{', after);
        const list = isMore && code[after] === '[' ? code.slice(after, closed(after, to)) : '';
        // `extension [Tea]` adds to every list of teas.
        const short = list
          ? list.includes(':')
            ? 'Dictionary'
            : 'Array'
          : (/^[\p{L}\p{N}_`.]+/u.exec(code.slice(after, after + 200))?.[0] ?? '');
        const own = isMore ? short : inside(short);
        if (open === -1 || open >= to) return;
        const end = closed(open, to);
        const supers = /:([\s\S]*)$/.exec(
          code.slice(after + (list || short).length, open).replace(/^\s*<[^{]*?>(?=\s*:)/, ''),
        );
        const isShown =
          !isMore &&
          word !== 'protocol' &&
          Boolean(
            supers?.[1]
              ?.replace(/\bwhere\b[\s\S]*$/, '')
              .split(',')
              .some((one) => SCREENS.test(one.trim())),
          );
        if (!isMore) declared.add(own);
        add(own, short.split('.').pop() ?? short, 'class', end, isMore);
        members(open + 1, end - 1, own, word, isShown);
        at = skipSpace(end);
        continue;
      }
      if (/^(func|init|deinit|subscript)$/.test(word)) {
        FUNCTION.lastIndex = at + word.length;
        const named = word === 'func' ? FUNCTION.exec(code) : null;
        const name = named?.[1]?.replace(/`/g, '') ?? word;
        const { end, body } = finish(named ? FUNCTION.lastIndex : at + word.length, to, false);
        const isMain = hasMain && name === 'body' && word === 'func';
        if (isMain) hasMain = false;
        else if ((kind !== 'protocol' || body !== undefined) && name !== 'func')
          add(inside(name), name, outer ? 'method' : 'function', end);
        at = skipSpace(Math.max(end, at + 1));
        continue;
      }
      if (word === 'var' || word === 'let') {
        const { end, body } = finish(after, to, false);
        const name = wordAt(after).replace(/`/g, '');
        const isComputed =
          body !== undefined && !/^\s*(willSet|didSet)\b/.test(code.slice(body + 1, body + 200));
        if (hasMain && name === 'body' && isComputed) hasMain = false;
        else if (name && outer && isComputed && kind !== 'protocol') add(inside(name), name, 'method', end);
        else if (name && !outer)
          for (const one of namesIn(code.slice(after, end))) add(one, one, 'value', end);
        at = skipSpace(Math.max(end, at + 1));
        continue;
      }
      if (word === 'operator') {
        // `infix operator +++` ends like a sum that goes on.
        const line = code.indexOf('\n', at);
        at = line === -1 ? to : skipSpace(line);
        continue;
      }
      at = skipSpace(Math.max(finish(at, to, true).end, at + 1));
    }
  };
  members(0, code.length, '', 'file', false);

  const names = new Names();
  const seen = new Set<string>();
  const boxes: ScannedBox[] = [];
  for (const { isMore, ...box } of found) {
    // More about a type of this file belongs to that type.
    if (isMore && (declared.has(box.own) || seen.has(box.own))) continue;
    if (box.kind === 'class') seen.add(box.own);
    boxes.push({ ...box, own: names.take(box.own) });
  }
  return boxes;
}

/** `a` and `b` in `let a = 1, b = 2`. */
function namesIn(code: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let isNew = true;
  for (let i = 0; i < code.length; i++) {
    const char = code[i]!;
    if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) depth--;
    if (depth > 0 || /\s/.test(char)) continue;
    if (char === ',') isNew = true;
    else if (isNew) {
      const name = /^[\p{L}_`][\p{L}\p{N}_`]*/u.exec(code.slice(i))?.[0];
      if (name) names.push(name.replace(/`/g, ''));
      isNew = false;
    }
  }
  return names;
}

/** Text and comments as spaces, so brackets and words in them don't count. */
function withoutText(text: string): string {
  const code = readySwift(text);
  const parts: string[] = [];
  let at = 0;
  for (const { start, end, isComment } of textIn(code)) {
    parts.push(code.slice(at, start));
    const inside = code.slice(start, end);
    parts.push(isComment ? inside.replace(/[^\n]/g, ' ') : '_'.repeat(inside.length));
    at = end;
  }
  parts.push(code.slice(at));
  return parts.join('');
}

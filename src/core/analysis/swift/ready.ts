/**
 * Swift's own words for the compiler (`#if`, `#available`, `#Preview`) stand in the middle of code, in
 * places where no grammar expects them. They're turned into spaces here, so every place stays the same.
 */

/** Where text and comments are. What stands between the brackets of `"\(name)"` counts as text too. */
export function textIn(code: string): Array<{ start: number; end: number; isComment: boolean }> {
  const found: Array<{ start: number; end: number; isComment: boolean }> = [];
  for (let i = 0; i < code.length; i++) {
    const char = code[i]!;
    if (char !== '/' && char !== '"' && char !== '#') continue;
    const end = char === '/' ? commentEnd(code, i) : stringEnd(code, i);
    if (end === undefined) continue;
    found.push({ start: i, end, isComment: char === '/' });
    i = end - 1;
  }
  return found;
}
function commentEnd(code: string, start: number): number | undefined {
  if (code[start + 1] === '/') {
    const end = code.indexOf('\n', start);
    return end === -1 ? code.length : end;
  }
  if (code[start + 1] !== '*') return undefined;
  // Unlike in most languages, one comment can hold another.
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    if (code[i] === '/' && code[i + 1] === '*') depth++;
    else if (code[i] === '*' && code[i + 1] === '/') depth--;
    else continue;
    i++;
    if (depth === 0) return i + 1;
  }
  return code.length;
}
function stringEnd(code: string, start: number): number | undefined {
  let marks = 0;
  while (code[start + marks] === '#') marks++;
  let i = start + marks;
  if (code[i] !== '"') return undefined;
  // Long text starts on a line of its own, so `#"""#` is only a quote.
  const isLong = code.startsWith('"""', i) && /^\s*(\n|$)/.test(code.slice(i + 3, i + 40));
  const close = (isLong ? '"""' : '"') + '#'.repeat(marks);
  const special = `\\${'#'.repeat(marks)}`;
  i += isLong ? 3 : 1;
  while (i < code.length) {
    if (code.startsWith(close, i)) return i + close.length;
    if (code[i] === '\n' && !isLong) return i;
    if (!code.startsWith(special, i)) {
      i++;
      continue;
    }
    i += special.length;
    if (code[i] !== '(') {
      i++;
      continue;
    }
    for (let depth = 0; i < code.length; i++) {
      if (code[i] === '\n' && !isLong) return i;
      if (code[i] === '(') depth++;
      else if (code[i] === ')' && --depth === 0) {
        i++;
        break;
      } else if (code[i] === '"') i = (stringEnd(code, i) ?? i + 1) - 1;
    }
  }
  return code.length;
}

const spaces = (text: string) => text.replace(/[^\r\n]/g, ' ');

/**
 * The same code without words for the compiler. Both sides of an `#else` stay in it, unless only
 * the first one is asked for: together they don't always make sense.
 */
export function readySwift(code: string, onlyFirst = false): string {
  if (!code.includes('#') && code.search(NEWER) === -1) return code;
  const texts = textIn(code);
  const plain = withoutNewer(code, texts);
  return plain.includes('#') ? withoutMarks(plain, texts, onlyFirst) : plain;
}

/**
 * Words the grammar doesn't know yet, or not in this place. None of them says anything about what leads
 * where: `if await cup.isEmpty`, `throws(Spilled)`, `_ = consume cup`, `nonisolated(unsafe) var`.
 */
const NEWER =
  /\b(?:if|while|guard)\s+(await)\s|(?:,|&&|\|\||\btry[?!])\s*(await)\s|:\s*(sending|isolated)\s|\bthrows(\([\w.]+\))|[=(,]\s*(consume|copy)\s+(?=[a-z_])|\b(nonisolated\(unsafe\))|\b(isolated)\s+deinit\b|\n[ \t]*(&\s+[\w.]+)(?=\s*\n)/g;
/** `"\(#function)"` */
const IN_TEXT = /\\\(\s*(#)(?=(?:function|file|fileID|filePath|line|column)\b)/g;

function withoutNewer(code: string, texts: ReturnType<typeof textIn>): string {
  const spots: Array<{ start: number; end: number }> = [];
  let at = 0;
  for (const found of code.matchAll(NEWER)) {
    while (at < texts.length && texts[at]!.end <= found.index) at++;
    const text = texts[at];
    if (text && text.start <= found.index) continue;
    const word = found.slice(1).find((part) => part !== undefined) ?? '';
    const start = found.index + found[0].lastIndexOf(word);
    spots.push({ start, end: start + word.length });
  }
  for (const found of code.matchAll(IN_TEXT)) {
    const start = found.index + found[0].length - 1;
    spots.push({ start, end: start + 1 });
  }
  if (spots.length === 0) return code;
  spots.sort((a, b) => a.start - b.start);
  const parts: string[] = [];
  let done = 0;
  for (const { start, end } of spots) {
    if (start < done) continue;
    parts.push(code.slice(done, start), spaces(code.slice(start, end)));
    done = end;
  }
  parts.push(code.slice(done));
  return parts.join('');
}

function withoutMarks(code: string, texts: ReturnType<typeof textIn>, onlyFirst: boolean): string {
  const parts: string[] = [];
  let done = 0;
  const put = (start: number, end: number, text: string) => {
    parts.push(code.slice(done, start), text);
    done = end;
  };
  /** For every `#if` around this place: where its other side started. */
  const open: Array<number | undefined> = [];
  let at = 0;
  const look = (to: number) => {
    const word = /#([a-zA-Z_]\w*)/g;
    word.lastIndex = at;
    for (let found = word.exec(code); found && found.index < to; found = word.exec(code)) {
      const start = found.index;
      if (start < done) continue;
      const name = found[1]!;
      if (/^(if|elseif|else|endif)$/.test(name)) {
        const line = code.indexOf('\n', start);
        const end = line === -1 ? code.length : line;
        word.lastIndex = end;
        const isLeftOut = open.some((from) => from !== undefined);
        if (name === 'if') open.push(undefined);
        else if (name !== 'endif') {
          if (onlyFirst && open.length > 0) open[open.length - 1] ??= start;
        } else {
          const from = open.pop();
          if (from !== undefined && !open.some((other) => other !== undefined)) {
            put(from, end, spaces(code.slice(from, end)));
            continue;
          }
        }
        if (!isLeftOut && open.every((from) => from === undefined))
          put(start, end, spaces(code.slice(start, end)));
      } else if (open.some((from) => from !== undefined)) continue;
      else if (/^(un)?available$/.test(name)) {
        const end = code.indexOf(')', start);
        if (end !== -1) put(start, end + 1, `true${spaces(code.slice(start + 4, end + 1))}`);
      } else if (/^(error|warning|sourceLocation)$/.test(name)) {
        const line = code.indexOf('\n', start);
        const end = line === -1 ? code.length : line;
        put(start, end, spaces(code.slice(start, end)));
      } else put(start, start + 1, ' ');
    }
  };
  for (const { start, end } of texts) {
    look(start);
    at = end;
  }
  look(code.length);
  const last = open.find((from) => from !== undefined);
  if (last !== undefined && last >= done) put(last, code.length, spaces(code.slice(last)));
  parts.push(code.slice(done));
  return parts.join('');
}

/**
 * Roblox' Lua has types, `+=`, `continue` and more, and the grammar only knows plain Lua. This hides
 * what it can't follow behind spaces, or writes it another way. Every letter stays where it is.
 */
interface Token {
  text: string;
  start: number;
  end: number;
  kind: 'name' | 'text' | 'sign' | 'ticks';
}
const TOKEN =
  /--\[(=*)\[[\s\S]*?(?:\]\1\]|$)|--[^\n]*|\s+|([A-Za-z_]\w*)|("(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|\[(=*)\[[\s\S]*?(?:\]\4\]|$))|(`)|(0[xX][\da-fA-F_]+|\d[\w.]*|\.\.\.|\.\.=|\/\/=|::|->|[-+*/%^]=|[=~<>]=|\.\.|[\s\S])/gy;

function tokensIn(text: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let found = TOKEN.exec(text); found; found = TOKEN.exec(text)) {
    const [, , name, words, , ticks, sign] = found;
    if (ticks) TOKEN.lastIndex = endOfTicks(text, found.index);
    const whole = ticks ? text.slice(found.index, TOKEN.lastIndex) : found[0];
    if (whole === '') break;
    const kind = name ? 'name' : words ? 'text' : ticks ? 'ticks' : sign ? 'sign' : undefined;
    if (kind) tokens.push({ text: whole, start: found.index, end: found.index + whole.length, kind });
  }
  return tokens;
}
/** Behind `Hello {name}`, whose values can hold another one. */
function endOfTicks(text: string, start: number, depth = 0): number {
  let braces = 0;
  for (let i = start + 1; i < text.length; i++) {
    const sign = text[i];
    if (sign === '\\') i++;
    else if (sign === '`' && braces === 0) return i + 1;
    else if (sign === '`' && depth < 20) i = endOfTicks(text, i, depth + 1) - 1;
    else if (sign === '{') braces++;
    else if (sign === '}') braces = Math.max(0, braces - 1);
  }
  return text.length;
}
const CLOSES: Record<string, string> = { '(': ')', '{': '}', '[': ']', '<': '>' };
/** What a value can't end with, so an `if` behind it is one too. */
const BEFORE_VALUE = /^(=|\(|,|\{|\[|return|and|or|not|\.\.|[-+*/%^<>]|[=~<>]=|[-+*/]=|\.\.=|;)$/;

export function luau(text: string): string | undefined {
  const tokens = tokensIn(text);
  const letters = text.split('');
  const at = (i: number) => tokens[i]?.text ?? '';
  const isName = (i: number) => tokens[i]?.kind === 'name';
  const write = (token: Token | undefined, words: string) => {
    if (!token) return;
    for (let i = token.start; i < token.end; i++) letters[i] = words[i - token.start] ?? ' ';
  };
  /** The token behind what was hidden last. */
  let hidden = 0;
  const hide = (from: number, to: number) => {
    const [first, last] = [tokens[from], tokens[to - 1]];
    if (!first || !last) return;
    for (let i = first.start; i < last.end; i++) if (letters[i] !== '\n') letters[i] = ' ';
    hidden = to;
  };
  /** Behind the bracket that closes this one. */
  const over = (i: number): number => {
    const [open, close] = [at(i), CLOSES[at(i)]];
    let depth = 0;
    for (let j = i; j < tokens.length; j++) {
      if (at(j) === open) depth++;
      else if (at(j) === close && --depth === 0) return j + 1;
    }
    return tokens.length;
  };
  /** Behind a type: `Map<string, number>?`, `(a: number) -> ()`, `{ [string]: Tea }`. */
  const overType = (start: number): number => {
    let i = start;
    for (;;) {
      while (at(i) === '|' || at(i) === '&') i++;
      if (at(i) === '...') i++;
      if (at(i) === '(' || at(i) === '{') i = over(i);
      else if (at(i) === 'typeof' && at(i + 1) === '(') i = over(i + 1);
      else if (tokens[i]?.kind === 'text') i++;
      else if (isName(i)) {
        i++;
        while (at(i) === '.' && isName(i + 1)) i += 2;
        if (at(i) === '<') i = over(i);
        if (at(i) === '...') i++;
      } else return i;
      while (at(i) === '?') i++;
      if (at(i) === '->') i++;
      else if (at(i) !== '|' && at(i) !== '&') return i;
    }
  };
  /** `a: number, b: string` */
  const names = (start: number, end: number) => {
    let i = start;
    while (i < end) {
      if (at(i) === ':' && (isName(i - 1) || at(i - 1) === '...')) {
        const to = overType(i + 1);
        hide(i, to);
        i = Math.max(to, i + 1);
      } else i++;
    }
  };
  /** What an `end` or an `else` belongs to. */
  const open: Array<'block' | 'value'> = [];
  let isAfterSign = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) break;
    const word = token.text;
    const before = i === hidden ? ';' : at(i - 1);
    const wasSign = isAfterSign;
    isAfterSign = false;
    if (token.kind === 'ticks') {
      write(token, `"${word.slice(1, -1).replace(/["\n\\]/g, '_')}"`);
      continue;
    }
    if (token.kind === 'sign') {
      if (/^([-+*/%^]|\/\/|\.\.)=$/.test(word)) write(token, '='.padStart(word.length));
      else if (word === '::' && !(at(i + 2) === '::' && isName(i + 1))) {
        const to = overType(i + 1);
        hide(i, to);
        i = Math.max(i, to - 1);
      } else if (word === '::') i += 2;
      // `@native` in front of a function.
      else if (word === '@' && isName(i + 1)) {
        hide(i, i + 2);
        i++;
      }
      continue;
    }
    if (token.kind !== 'name' || before === '.' || before === ':') continue;
    if (word === 'function') {
      open.push('block');
      let j = i + 1;
      while (isName(j) || at(j) === '.' || at(j) === ':') j++;
      if (at(j) === '<') {
        const to = over(j);
        hide(j, to);
        j = to;
      }
      if (at(j) !== '(') continue;
      const close = over(j);
      names(j + 1, close - 1);
      let end = close;
      if (at(close) === ':') {
        end = overType(close + 1);
        hide(close, end);
      }
      i = end - 1;
    } else if (word === 'const' && at(i + 1) === 'function') write(token, 'local');
    else if ((word === 'local' || (word === 'const' && isName(i + 1))) && at(i + 1) !== 'function') {
      if (word === 'const') write(token, 'local');
      let j = i + 1;
      while (j < tokens.length && isName(j)) {
        j++;
        if (at(j) === ':') {
          const to = overType(j + 1);
          hide(j, to);
          j = to;
        }
        if (at(j) !== ',') break;
        j++;
      }
      i = Math.max(i, j - 1);
    } else if (word === 'for') {
      let j = i + 1;
      while (j < tokens.length && at(j) !== 'in' && at(j) !== '=' && at(j) !== 'do') j++;
      names(i + 1, j);
      i = j - 1;
    } else if (word === 'type' && isName(i + 1) && /^[=<]$/.test(at(i + 2))) {
      let j = i + 2;
      if (at(j) === '<') j = over(j);
      const to = overType(j + 1);
      hide(before === 'export' ? i - 1 : i, to);
      i = to - 1;
    } else if (word === 'continue' && !/^[=.:([,]$/.test(at(i + 1))) write(token, 'break');
    else if (word === 'do' || word === 'repeat') open.push('block');
    else if (word === 'end' || word === 'until') open.pop();
    else if (word === 'if') {
      const isValue = wasSign || (BEFORE_VALUE.test(before) && before !== ';');
      open.push(isValue ? 'value' : 'block');
      if (isValue) hide(i, i + 1);
    } else if (open[open.length - 1] === 'value') {
      if (word === 'then') write(token, 'and');
      else if (word === 'elseif') write(token, '    or');
      else if (word === 'else') {
        write(token, ' or');
        open.pop();
        isAfterSign = true;
      }
    }
  }
  const ready = letters.join('');
  return ready === text ? undefined : ready;
}

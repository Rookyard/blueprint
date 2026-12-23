/**
 * The grammar stumbles over things that shells take without a word. So a script is only half written
 * when something that was opened isn't closed: a text, a bracket, an `if` without its `fi`.
 */
const OPENS: Record<string, string> = { if: 'fi', case: 'esac', do: 'done', '{': '}' };
/** What comes after these is a command again. */
const BEFORE_COMMAND = /^(then|do|else|elif|if|while|until|!|time|\{)$/;

export function isWhole(text: string): boolean {
  const open: string[] = [];
  /** Where texts end that start with `<<END`. */
  let waiting: Array<{ word: string; isIndented: boolean }> = [];
  let at = 0;
  let isCommand = true;

  /** Goes behind the sign that ends a text, with everything that's put into it. */
  const over = (end: string): boolean => {
    while (at < text.length) {
      const sign = text[at];
      if (sign === '\\') at += 2;
      else if (sign === end) {
        at++;
        return true;
      } else if (text.startsWith('$(', at)) {
        at += 2;
        if (!code(')')) return false;
      } else if (text.startsWith('${', at)) {
        at += 2;
        if (!over('}')) return false;
      } else if (sign === '"' || sign === '`') {
        at++;
        if (!over(sign)) return false;
      } else if (sign === "'" && end === '}' && !isInText) {
        const next = text.indexOf("'", at + 1);
        if (next === -1) return false;
        at = next + 1;
      } else at++;
    }
    return false;
  };
  let isInText = false;
  const words = (): boolean => {
    const was = isInText;
    isInText = true;
    const isClosed = over('"');
    isInText = was;
    return isClosed;
  };

  /** Everything up to a bracket, or up to the end of the file. */
  const code = (end?: string): boolean => {
    const depth = open.length;
    const wasInText = isInText;
    isInText = false;
    isCommand = true;
    while (at < text.length) {
      const sign = text[at] ?? '';
      if (sign === '\n') {
        at++;
        isCommand = true;
        for (const { word, isIndented } of waiting) {
          for (;;) {
            if (at >= text.length) return false;
            const lineEnd = text.indexOf('\n', at);
            const line = text.slice(at, lineEnd === -1 ? text.length : lineEnd);
            at = lineEnd === -1 ? text.length : lineEnd + 1;
            if ((isIndented ? line.replace(/^\t+/, '') : line) === word) break;
          }
        }
        waiting = [];
      } else if (/\s/.test(sign)) at++;
      else if (sign === '\\') at += 2;
      else if (sign === '#' && /[\s;(]/.test(text[at - 1] ?? '\n')) {
        while (at < text.length && text[at] !== '\n') at++;
      } else if (sign === "'") {
        const isEscaped = text[at - 1] === '$';
        at++;
        if (isEscaped) {
          if (!over("'")) return false;
        } else {
          const next = text.indexOf("'", at);
          if (next === -1) return false;
          at = next + 1;
        }
        isCommand = false;
      } else if (sign === '"') {
        at++;
        if (!words()) return false;
        isCommand = false;
      } else if (sign === '`') {
        at++;
        if (!over('`')) return false;
        isCommand = false;
      } else if (text.startsWith('${', at)) {
        at += 2;
        if (!over('}')) return false;
        isCommand = false;
      } else if (sign === '(') {
        at++;
        if (!code(')')) return false;
        isCommand = true;
      } else if (sign === ')') {
        at++;
        if (open.length === depth) {
          isInText = wasInText;
          return end === ')';
        }
        // `start)` in a `case`.
        if (open[open.length - 1] !== 'esac') return false;
        isCommand = true;
      } else if (/[;&|]/.test(sign)) {
        at++;
        isCommand = true;
      } else if (text.startsWith('<<', at) && text[at + 2] !== '<' && text[at - 1] !== '<') {
        const [all = '<<', dash, , word = ''] =
          /^<<(-?)\s*(['"\\]?)([\w.-]*)['"]?/.exec(text.slice(at, at + 80)) ?? [];
        if (word && !/^\d/.test(word)) waiting.push({ word, isIndented: dash === '-' });
        at += all.length;
      } else {
        const start = at;
        while (at < text.length && !/[\s;&|()<>'"`\\]/.test(text[at] ?? '') && !text.startsWith('${', at))
          at++;
        if (at === start) at++;
        const word = text.slice(start, at);
        if (isCommand && Object.hasOwn(OPENS, word)) open.push(OPENS[word] ?? '');
        else if (word === 'do') open.push('done');
        else if (isCommand && /^(fi|esac|done|\})$/.test(word) && text[at] !== ')') {
          if (open.length === depth || open.pop() !== word) return false;
          isCommand = false;
          continue;
        }
        isCommand = isCommand && (BEFORE_COMMAND.test(word) || /^\w+\+?=/.test(word));
      }
    }
    return end === undefined && open.length === depth;
  };
  return code();
}

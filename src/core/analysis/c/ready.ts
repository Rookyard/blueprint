/**
 * What the compiler sees of a C file isn't what's written in it: macros come first. The grammar gets by
 * with most of them, and here is what helps with the rest. C++ and Objective-C can use this as it is.
 * Every letter stays where it is, only what's in the way turns into spaces.
 */
const blank = (text: string) => text.replace(/[^\n]/g, ' ');

/** `API_EXPORT int go(void)`, `int go(void) NOTHROW {`, `struct API_EXPORT cart {`. */
export function withoutNotes(text: string): string | undefined {
  // Each has a space before or after it, or looking for them would take forever.
  const name = '[A-Z_][A-Z0-9_]{2,}(?:\\([^()\\n]*\\))?';
  const next = text
    .replace(
      new RegExp(
        `^([ \\t]*(?:(?:static|extern|inline|const)[ \\t]+)*)((?:${name}[ \\t]+)+)(?=[a-z_]\\w*[ \\t*&]+[\\w*&:~])`,
        'gm',
      ),
      (_, before: string, note: string) => before + blank(note),
    )
    .replace(
      new RegExp(`(\\))((?:\\s+${name}(?![\\w(]))+)(?=\\s*[{;])`, 'g'),
      (_, before: string, note: string) => before + blank(note),
    )
    .replace(
      new RegExp(`\\b(struct|class|union|enum)([ \\t]+${name})(?=[ \\t]+\\w)`, 'g'),
      (_, before: string, note: string) => before + blank(note),
    );
  return next === text ? undefined : next;
}

/**
 * What only C++ sees in a header that both use, which is mostly `extern "C" {` with its end far away,
 * and what nobody sees, behind `#if 0`.
 */
export function withoutCpp(text: string): string {
  if (!/__cplusplus|#[ \t]*if[ \t]+0\b/.test(text)) return text;
  return text.replace(
    /^([ \t]*#[ \t]*(?:if(?:def)?\b[^\n]*__cplusplus|if[ \t]+0\b)[^\n]*\n)((?:(?![ \t]*#[ \t]*(?:if|else|elif|endif))[^\n]*\n)*)(?=[ \t]*#[ \t]*(?:else|elif|endif))/gm,
    (all, first: string, inside: string) => (/^[ \t]*#[ \t]*if.*!/.test(first) ? all : first + blank(inside)),
  );
}

/**
 * Both sides of an `#else` don't always make sense together: `if (a) {` in one and `if (b) {` in the
 * other. Where brackets stay open in one, only the first side is left, as if there were no `#if`.
 */
export function withoutElse(text: string): string | undefined {
  const lines = text.split('\n');
  /** Lines that split a block, from its `#if` to where it is now. */
  const open: number[][] = [];
  let isChanged = false;
  for (const [index, line] of lines.entries()) {
    const word = /^\s*#\s*(if|ifdef|ifndef|else|elif|elifdef|endif)\b/.exec(line)?.[1];
    if (!word) continue;
    if (word.startsWith('if')) {
      open.push([index]);
      continue;
    }
    const block = open[open.length - 1];
    block?.push(index);
    if (!block || word !== 'endif') continue;
    open.pop();
    const sides = block.slice(0, -1).map((from, i) => lines.slice(from + 1, block[i + 1]).join('\n'));
    if (sides.every((side) => depthOf(side) === 0)) continue;
    isChanged = true;
    for (const at of block) lines[at] = blank(lines[at] ?? '');
    for (let at = (block[1] ?? index) + 1; at < index; at++) lines[at] = blank(lines[at] ?? '');
  }
  return isChanged ? lines.join('\n') : undefined;
}
export function withoutBoth(text: string): string | undefined {
  const first = withoutElse(text);
  return first && withoutNotes(first);
}

/** How many brackets stay open at the end. */
const depthOf = (text: string): number => {
  let depth = 0;
  for (const sign of withoutText(text).match(/[{}]/g) ?? []) depth += sign === '{' ? 1 : -1;
  return depth;
};
/** Without comments and texts, which can hold brackets that mean nothing. */
const withoutText = (text: string) =>
  text.replace(/\/\*[\s\S]*?(\*\/|$)|\/\/[^\n]*|"(\\[\s\S]|[^"\\\n])*"?|'(\\.|[^'\\\n])*'?/g, (all) =>
    blank(all),
  );

let last: { text: string; is: boolean } | undefined;
/**
 * A grammar never understands every macro, so what it stumbles over says little. Code is half written
 * when its brackets don't fit together.
 */
export function isHalfWritten(text: string): boolean {
  if (last?.text === text) return last.is;
  const own = withoutCpp(text);
  const code = withoutText(withoutElse(own) ?? own).replace(/^[ \t]*#[ \t]*define\b(\\\r?\n|[^\n])*/gm, '');
  const open: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let is = false;
  for (const [sign] of code.matchAll(/[()[\]{}]/g)) {
    if (!pairs[sign]) open.push(sign);
    else if (open.pop() !== pairs[sign]) {
      is = true;
      break;
    }
  }
  is ||= open.length > 0;
  last = { text, is };
  return is;
}

/**
 * The grammar for Dart is older than Dart 3. What came since is rewritten into something it knows, letter
 * for letter in the same place: records, patterns, `switch` that gives a value, class modifiers, enums with
 * methods. The code people see and everything that's said about it still comes from the real text.
 */

/** The same text with nothing in its strings and comments, so brackets can be counted. */
export function masked(text: string): string {
  const out = text.split('');
  const blank = (from: number, to: number, by = ' ') => {
    for (let i = from; i < to; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = by;
  };
  /** From behind the first quote to behind the last. Code in `${}` is code and stays. */
  const string = (from: number, quote: string, isRaw: boolean): number => {
    let i = from;
    while (i < text.length) {
      if (text.startsWith(quote, i)) return i + quote.length;
      if (quote.length === 1 && text[i] === '\n') return i;
      if (!isRaw && text[i] === '\\') {
        blank(i, i + 2, '_');
        i += 2;
      } else if (!isRaw && text[i] === '$' && text[i + 1] === '{') {
        blank(i, i + 2, '_');
        i = code(i + 2, true);
        blank(i - 1, i, '_');
      } else blank(i, ++i, '_');
    }
    return i;
  };
  const code = (from: number, isInside: boolean): number => {
    let depth = 0;
    let i = from;
    while (i < text.length) {
      const at = text[i] ?? '';
      if (at === '/' && text[i + 1] === '/') {
        const end = text.indexOf('\n', i);
        blank(i, end < 0 ? text.length : end);
        i = end < 0 ? text.length : end;
      } else if (at === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        blank(i, end < 0 ? text.length : end + 2);
        i = end < 0 ? text.length : end + 2;
      } else if (at === '"' || at === "'") {
        const quote = text.startsWith(at.repeat(3), i) ? at.repeat(3) : at;
        const isRaw = text[i - 1] === 'r' && !/[\w$]/.test(text[i - 2] ?? ' ');
        i = string(i + quote.length, quote, isRaw);
      } else {
        if (at === '{') depth++;
        else if (at === '}' && isInside && depth-- === 0) return i + 1;
        i++;
      }
    }
    return i;
  };
  code(0, false);
  return out.join('');
}

const OPENS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
/** Where each bracket closes. What doesn't fit has no end. */
function pairs(mask: string): Map<number, number> {
  const ends = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    const at = mask[i] ?? '';
    if (OPENS[at]) open.push(i);
    else if (at === ')' || at === ']' || at === '}') {
      const from = open[open.length - 1];
      if (from !== undefined && OPENS[mask[from] ?? ''] === at) {
        ends.set(from, i);
        open.pop();
      }
    }
  }
  return ends;
}

const GENERICS = /<[^()<>=;]*(?:<[^()<>=;]*(?:<[^()<>=;]*>[^()<>=;]*)*>[^()<>=;]*)*>(?=\()/g;

/** The whole of an enum, for one that has more in it than names. The bracket it ends with. */
export function endOfEnum(text: string, semicolon: number): number {
  const mask = masked(text);
  let depth = 0;
  for (let i = semicolon + 1; i < mask.length; i++) {
    if (mask[i] === '{') depth++;
    else if (mask[i] === '}' && depth-- === 0) return i + 1;
  }
  return text.length;
}

export function ready(text: string): string {
  const mask = masked(text);
  const ends = pairs(mask);
  const out = text.split('');
  const clear = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (!/\s/.test(out[i] ?? ' ')) out[i] = ' ';
  };
  const put = (at: number, word: string) => {
    for (let i = 0; i < word.length; i++) out[at + i] = word[i] ?? ' ';
  };
  const each = (pattern: RegExp, work: (found: RegExpExecArray) => void) => {
    for (const found of mask.matchAll(pattern)) work(found);
  };
  const before = (at: number) => {
    let i = at - 1;
    while (i >= 0 && /\s/.test(mask[i] ?? '')) i--;
    return i;
  };
  const after = (at: number) => {
    let i = at;
    while (i < mask.length && /\s/.test(mask[i] ?? '')) i++;
    return i;
  };
  const wordBefore = (at: number) => /[\w$]+$/.exec(mask.slice(Math.max(0, at - 40), at + 1))?.[0] ?? '';
  /** Where one of these stands in there, outside of any bracket in it. */
  const inside = (from: number, to: number, sign: RegExp): number[] => {
    const found: number[] = [];
    for (let i = from; i < to; i++) {
      if (sign.test(mask.slice(i, i + 5))) found.push(i);
      const end = OPENS[mask[i] ?? ''] && ends.get(i);
      if (end) i = end;
    }
    return found;
  };
  /** Of a pattern only the names it makes stay: `Circle(:final r, x: var y)` is `r, y`. */
  const onlyNames = (from: number, to: number): boolean => {
    const names: Array<[number, number]> = [];
    const said = mask.slice(from, to);
    for (const found of said.matchAll(
      /(?:\b(?:final|var)\s+)([a-z_$][\w$]*)|:\s*([a-z_$][\w$]*)|\b[A-Z][\w$<>?, ]*\s+([a-z_$][\w$]*)|(?<=[([,{]\s*)([a-z_$][\w$]*)(?=\s*[,)\]}])/g,
    )) {
      const name = found[1] ?? found[2] ?? found[3] ?? found[4] ?? '';
      if (/^(final|var|null|true|false|when|const|_)$/.test(name)) continue;
      const at = from + found.index + found[0].lastIndexOf(name);
      if (text[at - 1] !== '.') names.push([at, at + name.length]);
    }
    clear(from, to);
    let last = -1;
    for (const [start, end] of names) {
      put(start, text.slice(start, end));
      if (last >= 0) out[last] = ',';
      last = end;
    }
    return names.length > 0;
  };

  // `sealed class`, `abstract interface class`, `extension type Id(int value)`.
  each(/\b((?:(?:abstract|sealed|base|interface|final|mixin)\s+)+)(?=(?:class|mixin)\s+[\w$]+)/g, (found) =>
    clear(found.index, found.index + (found[1]?.length ?? 0)),
  );
  each(/\bextension\s+type\s+(?:const\s+)?([\w$]+)[^({;]*\(/g, (found) => {
    const open = found.index + found[0].length - 1;
    const name = found.index + found[0].indexOf(found[1] ?? '', 10);
    clear(found.index, name);
    put(found.index, 'class');
    if (!/[<(]/.test(mask[name + (found[1]?.length ?? 0)] ?? '')) {
      const at = name + (found[1]?.length ?? 0);
      clear(at, mask.indexOf('<', at) > 0 && mask.indexOf('<', at) < open ? mask.indexOf('<', at) : open);
    }
    clear(open, (ends.get(open) ?? open) + 1);
  });
  // `class Opened extends Event;`, `library;`, `typedef Json = Map<String, dynamic>;`
  each(/^[ \t]*library\s*;/gm, (found) => clear(found.index, found.index + found[0].length));
  each(/\b(?:class|mixin|extension\s+type)\s+[\w$]+[^{;=]*;/g, (found) =>
    put(found.index + found[0].length - 1, '{}'),
  );
  each(/\btypedef\s+([\w$]+)\s*(<[^=;()]*>)?\s*=\s*([^;(]+|\([^;]*\)\??\s*);/g, (found) => {
    if (/\bFunction\b/.test(found[0])) return;
    const name = found[1] ?? '';
    const type = found.index + found[0].lastIndexOf(found[3] ?? '');
    const semicolon = found.index + found[0].length - 1;
    clear(found.index, type);
    put(found.index, `mixin ${name} on`);
    if (mask[semicolon - 1] === '?') out[semicolon - 1] = ' ';
    put(semicolon, '{}');
  });
  each(/\bextension\s+on\s+/g, (found) => {
    clear(found.index, found.index + found[0].length);
    put(found.index, 'class');
    const brace = mask.indexOf('{', found.index);
    const mark = mask.lastIndexOf('?', brace);
    if (mark > found.index) out[mark] = ' ';
    for (let i = found.index; i < brace; i++) if (mask[i] === '.') out[i] = '_';
  });

  // An enum with methods: the names, and behind them the rest as if it stood by itself.
  each(/\benum\s+([\w$]+)[^{;]*\{/g, (found) => {
    const open = found.index + found[0].length - 1;
    const close = ends.get(open);
    if (!close) return;
    const [semicolon] = inside(open + 1, close, /^;/);
    // `green('Green')`: what a name is made with.
    for (const at of inside(open + 1, semicolon ?? close, /^[<(.]/)) {
      const comma = inside(at, semicolon ?? close, /^,/)[0] ?? semicolon ?? close;
      if (mask[before(at)] !== ')') clear(at, comma);
    }
    if (semicolon === undefined) return;
    out[semicolon] = '}';
    out[close] = ' ';
    const last = before(semicolon);
    if (mask[last] === ',') out[last] = ' ';
    let from = semicolon + 1;
    const name = found[1] ?? '';
    for (let i = from; i < close; i++) {
      const end = OPENS[mask[i] ?? ''] ? ends.get(i) : undefined;
      if (end) i = end;
      const isEnd = mask[i] === ';' || (mask[i] === '}' && end !== undefined);
      if (!isEnd) continue;
      const start = after(from);
      const said = mask.slice(start, i + 1);
      const words = said.replace(/@[\w$.]+(\([^)]*\))?\s*/g, '');
      const isMade = new RegExp(`^(?:const\\s+)?${name.replace(/\$/g, '\\$')}(?:\\.[\\w$]+)?\\(`).test(words);
      const factory = /\bfactory\s+[\w$]+\.(?=[\w$]+\()/.exec(said);
      if (isMade || (!/[({]|=>/.test(words.replace(/=.*$/s, '')) && !/\bget\b/.test(words)))
        clear(start, i + 1);
      else if (factory) {
        clear(start + factory.index, start + factory.index + factory[0].length);
        put(start + factory.index, name.slice(0, factory[0].length - 1));
      } else {
        const still = /\bstatic\b/.exec(said);
        if (still) clear(start + still.index, start + still.index + 6);
      }
      from = i + 1;
    }
  });

  // `switch` that gives a value reads as a call with a function for each case.
  each(/\bswitch\s*\(/g, (found) => {
    const close = ends.get(found.index + found[0].length - 1);
    const open = close === undefined ? -1 : after(close + 1);
    const end = ends.get(open);
    if (close === undefined || mask[open] !== '{' || end === undefined) return;
    const isList = /^\s*(case\b|default\s*:|\}|\w+\s*:\s*case\b)/.test(mask.slice(open + 1, end + 1));
    if (isList) {
      for (const start of inside(open + 1, end, /^case\b/)) {
        if (/[\w$]/.test(mask[start - 1] ?? '')) continue;
        const [colon] = inside(start + 4, end, /^:/);
        if (colon === undefined) continue;
        const said = mask.slice(start + 4, colon);
        if (/^\s*(-?[\w$][\w$.]*|["'].*["'])\s*$/s.test(said) || /^\s*const\b/.test(said)) continue;
        const name = /[A-Za-z_$][\w$.]*|-?\d[\w.]*|["'][^"']*["']/.exec(said);
        clear(start + 4, colon);
        const isName = name && !/^(final|var|when)$/.test(name[0]);
        if (isName)
          put(
            start + 4 + name.index,
            text.slice(start + 4 + name.index, start + 4 + name.index + name[0].length),
          );
        else out[after(start + 4)] = '_';
      }
      return;
    }
    out[open] = '(';
    out[end] = ')';
    let from = open + 1;
    for (const stop of [...inside(open + 1, end, /^,/), end]) {
      const [arrow] = inside(from, stop, /^=>/);
      if (arrow !== undefined) {
        const start = after(from);
        const isMore = onlyNames(start, arrow);
        if (isMore && /\s/.test(out[start - 1] ?? '')) out[start - 1] = '(';
        else out[start] = '(';
        out[arrow - 1] = ')';
      }
      from = stop + 1;
    }
  });
  // `if (tea case final it?)`
  each(/\bif\s*\(/g, (found) => {
    const open = found.index + found[0].length - 1;
    const close = ends.get(open);
    const [at] = close === undefined ? [] : inside(open + 1, close, /^case\b/);
    if (at !== undefined && close !== undefined && /\s/.test(mask[at - 1] ?? '')) clear(at, close);
  });

  // `final (a, b) = both()`, `final Tea(:name) = tea`
  each(/\b(?:final|var)\s+([A-Z][\w$.]*(?:<[^()]*>)?)?\s*([([{])/g, (found) => {
    const open = found.index + found[0].length - 1;
    const close = ends.get(open);
    if (close === undefined) return;
    const next = mask.slice(after(close + 1), after(close + 1) + 3);
    if (!/^(=[^=>]|in\s)/.test(next)) return;
    const word = found.index + (found[0].startsWith('var') ? 3 : 5);
    onlyNames(open, close + 1);
    clear(word, open);
    if (next.startsWith('in')) {
      const comma = out.indexOf(',', open);
      if (comma > 0 && comma < close) clear(comma, close + 1);
    }
  });
  // `Icon(size: 24, Icons.add)`: names first, and then one without.
  for (const [open, close] of ends) {
    if (mask[open] !== '(' || !/[\w$>]/.test(mask[open - 1] ?? '')) continue;
    if (!/^\s*[\w$]+\s*:/.test(mask.slice(open + 1, open + 60))) continue;
    const starts = [open, ...inside(open + 1, close, /^,/)]
      .map((at) => after(at + 1))
      .filter((at) => at < close);
    const labels = starts.map((at) => /^[\w$]+\s*:/.exec(mask.slice(at, at + 60))?.[0].length ?? 0);
    const last = labels.lastIndexOf(0);
    for (let i = 0; i < last; i++) clear(starts[i] ?? 0, (starts[i] ?? 0) + (labels[i] ?? 0));
  }
  // Records: `(int, String)` as a type, `(a, b)` as a value.
  for (const [open, close] of ends) {
    if (mask[open] !== '(' || out[open] !== '(') continue;
    const last = before(open);
    const word = wordBefore(last);
    const sign = mask[last] ?? '';
    const next = after(mask[close + 1] === '?' ? close + 2 : close + 1);
    const nextWord = /^[\w$]+/.exec(mask.slice(next, next + 40))?.[0] ?? '';
    const [comma] = inside(open + 1, close, /^,/);
    const isType =
      (last < 0 ||
        /[;{}(,<]/.test(sign) ||
        /^(static|final|late|external|required|covariant|override|typedef)$/.test(word)) &&
      ((nextWord !== '' && !/^(async|sync|is|as|in|await)$/.test(nextWord)) ||
        (/[<,]/.test(sign) &&
          /[>,]/.test(mask[next] ?? '') &&
          /^[\s\w$<>?,.{}()]*$/.test(mask.slice(open + 1, close)) &&
          /\b[A-Z]|\b(int|bool|double|num)\b/.test(mask.slice(open, close)) &&
          isInTypes(mask, open)));
    if (isType && comma !== undefined) {
      const room = close + 1 - open;
      clear(open, close + 1);
      put(open, room >= 6 ? 'Record' : 'R');
      continue;
    }
    if (
      comma === undefined ||
      /^(async|sync)$/.test(nextWord) ||
      /[{]|=>/.test(mask.slice(next, next + 2).replace(/^=[^>]/, ''))
    )
      continue;
    if (!/[=(,[:?&|>{;]/.test(sign) && !/^(return|await|yield|in)$/.test(word)) continue;
    if (sign === '>' && mask[last - 1] !== '=') continue;
    if (/^(for|if|while|switch|catch|assert)$/.test(word)) continue;
    out[open] = '[';
    out[close] = ']';
    for (const at of inside(open + 1, close, /^[\w$]+\s*:/)) {
      if (/[\w$]/.test(mask[at - 1] ?? '')) continue;
      const label = /^[\w$]+\s*:/.exec(mask.slice(at, close))?.[0];
      if (label && /[(,]/.test(mask[before(at)] ?? '')) clear(at, at + label.length);
    }
  }
  // `Provider.of<Cart>(context)` reads as two comparisons in there. What it says is looked up in the text.
  each(GENERICS, (found) => {
    if (!/[\w$]/.test(mask[found.index - 1] ?? '') || /\bextends\b/.test(found[0])) return;
    if (/\b(Function|get|operator)$/.test(mask.slice(Math.max(0, found.index - 9), found.index))) return;
    clear(found.index, found.index + found[0].length);
  });
  // `byType(Button<Tea>)`
  each(/(?<=\b[A-Z][\w$]*)<[\w$.,?<> ]*>(?=\s*[),;\]])/g, (found) => {
    const line = mask.slice(Math.max(0, found.index - 60), found.index);
    if (found[0].includes(' extends ')) return;
    if (!/(\b(as|is!?|extends|implements|with|on)\s+|Function\([^)]*|<[^>]*|=\s*)[\w$.]*$/.test(line))
      clear(found.index, found.index + found[0].length);
  });
  // `.center`, `?tea` in a list, `1_000`.
  each(/(?:[(,:=[{>&|]|\b(?:return|const|await|case)|[?]\s)\s*(\.)[a-z]/g, (found) => {
    const dot = found.index + found[0].length - 2;
    if (/[.?>]/.test(mask[dot - 1] ?? '') || out[dot] !== '.') return;
    out[dot] = ' ';
    const word = /\bconst\s*$/.exec(mask.slice(Math.max(0, dot - 20), dot));
    if (word) clear(Math.max(0, dot - 20) + word.index, dot);
  });
  each(/[[,{]\s*\?(?=[a-zA-Z_])/g, (found) =>
    clear(found.index + found[0].length - 1, found.index + found[0].length),
  );
  each(/\b\d+(?:_+\d+)+\b/g, (found) => put(found.index, found[0].replaceAll('_', '0')));
  return out.join('');
}

/** Between the `<` and `>` of a type, and not between two comparisons. */
function isInTypes(mask: string, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= 0 && i > at - 200; i--) {
    const sign = mask[i] ?? '';
    if (sign === ')' || sign === '>') depth++;
    else if (sign === '(') depth--;
    else if (sign === '<' && depth-- === 0) return /[\w$]/.test(mask[i - 1] ?? '');
    else if (/[;{}=]/.test(sign)) return false;
  }
  return false;
}

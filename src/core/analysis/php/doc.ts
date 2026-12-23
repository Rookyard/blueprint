/** Types that are only written in comments: `@param Item[] $items`. */
import type { Reader, Ty } from '../common';
import type { CodeNode } from '../tree';
import { nameParts } from './names';

/** The comment right before something. */
export function commentOf(node: CodeNode | undefined, read: Reader): string {
  const around = node?.parent?.children ?? [];
  const before = node && around[around.indexOf(node) - 1];
  const said = before?.type === 'comment' ? read.say(before) : '';
  return said.startsWith('/**') ? said : '';
}

/** What stands behind a tag, up to the first space that isn't inside of brackets. */
function wordAfter(text: string, from: number): { word: string; end: number } {
  let at = from;
  while (text[at] === ' ' || text[at] === '\t') at++;
  const start = at;
  let depth = 0;
  for (; at < text.length; at++) {
    const sign = text[at] ?? '';
    if ('<({['.includes(sign)) depth++;
    else if ('>)}]'.includes(sign)) depth--;
    else if (sign === '\n' || (depth <= 0 && /\s/.test(sign))) break;
  }
  return { word: text.slice(start, at), end: at };
}

/** `tagged(comment, 'param', '$items')`. Without a name, the first one of that tag. */
export function tagged(comment: string, tag: string, name?: string): string | undefined {
  let at = comment.indexOf(`@${tag}`);
  while (at !== -1) {
    const from = at + tag.length + 1;
    if (/\s/.test(comment[from] ?? '')) {
      const { word, end } = wordAfter(comment, from);
      const next = /^\s*&?(?:\.\.\.)?(\$\w+)?/.exec(comment.slice(end, end + 200))?.[1];
      if (word && !word.startsWith('$') && (name === undefined || next === name)) return word;
    }
    at = comment.indexOf(`@${tag}`, from);
  }
  return undefined;
}

const PLAIN =
  /^(null|mixed|string|int|integer|float|double|bool|boolean|true|false|void|never|resource|object|callable|scalar|numeric|array-key|positive-int|non-empty-string|class-string.*|array|iterable|list)$/i;

function split(text: string, sign: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const at = text[i] ?? '';
    if ('<({['.includes(at)) depth++;
    else if ('>)}]'.includes(at)) depth--;
    else if (at === sign && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...parts, text.slice(from)].map((part) => part.trim());
}

/** `Collection|Item[]` is a list of items: what's known about the things in it says the most. */
export function typeIn(written: string | undefined, read: Reader, depth = 0): Ty | undefined {
  if (!written || depth > 6) return undefined;
  const all = split(written.replace(/^\?/, ''), '|').flatMap((one) => oneType(one, read, depth) ?? []);
  return all.find((one) => one.args && one.args.length > 0) ?? all[0];
}
function oneType(written: string, read: Reader, depth: number): Ty | undefined {
  const text = written.replace(/^\((.*)\)$/, '$1');
  if (text.endsWith('[]')) {
    const inner = typeIn(text.slice(0, -2), read, depth + 1);
    return inner && { path: ['[]'], args: [inner] };
  }
  const [, base = '', args = ''] = /^([\w\\-]+)<(.*)>$/s.exec(text) ?? [];
  if (base && !/^class-string/i.test(base)) {
    const held = split(args, ',').flatMap((one) => typeIn(one, read, depth + 1) ?? []);
    const last = held[held.length - 1];
    if (/^(array|iterable|list|non-empty-(array|list))$/i.test(base))
      return last && { path: ['[]'], args: [last] };
    return { path: nameParts(base), ...(last ? { args: [last] } : {}) };
  }
  if (text === '$this' || text === 'static' || text === 'self') return read.known(['self']);
  return !PLAIN.test(text) && /^\\?\w+(\\\w+)*$/.test(text) ? { path: nameParts(text) } : undefined;
}

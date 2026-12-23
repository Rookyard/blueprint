/**
 * Reads HTML, and the markup of Vue and Svelte files. It never gives up on a page: browsers don't
 * either. Only a tag that never ends is worth a word.
 */
import type { Range } from '../../../shared';
import type { Tag } from '../parts/model';
import { Lines } from '../text';
import { readInside, type Sheet, type SheetKind, type Span } from './sheet';

export interface Attribute extends Span {
  name: string;
  value: string;
  /** Where the value starts. */
  at: number;
}
export interface Element extends Span {
  tag: string;
  attributes: Attribute[];
  children: Element[];
  parent?: Element;
  /** The words right in it, on one line. */
  words: string;
  /** End of the opening tag. */
  opened: number;
}
export interface ClassUse extends Span {
  name: string;
}
export interface Load extends Span {
  what: 'script' | 'style' | 'page' | 'form' | 'template' | 'picture' | 'layout';
  value: string;
}
export interface Page {
  root: Element;
  title?: string;
  about?: string;
  loads: Load[];
  classes: ClassUse[];
  /** The first element with each id, as `#cart`, and with each class, as `.card`. */
  byName: Map<string, Element>;
  /** Styles written in the page itself. */
  styles: Sheet[];
  problem?: string;
}

const VOID = new Set(
  'area base br col embed hr img input link meta param source track wbr path circle rect line use'.split(' '),
);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
/** What closes when the next one of these starts, because nobody writes the end of them. */
const CLOSES: Record<string, string[]> = {
  li: ['li'],
  p: ['p'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr', 'td', 'th'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  option: ['option'],
  tbody: ['thead', 'tbody', 'tr', 'td', 'th'],
};
const BLOCKS =
  /^(div|ul|ol|dl|table|section|article|header|footer|nav|main|aside|form|h[1-6]|pre|figure|blockquote)$/;
const MOST_DEEP = 200;

export const attribute = (element: Element, name: string): string | undefined =>
  element.attributes.find((a) => a.name.toLowerCase() === name)?.value;

/** `{#if open}`, `{:else}` and `{/each}`: Svelte's blocks hold elements the way elements do. */
const BLOCK =
  /\{\s*([#:/])(if|else(?:\s+if)?|each|await|then|catch|key|snippet)\b([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;

export function readElements(text: string, hasBlocks = false): { root: Element; open?: number } {
  const make = (tag: string, start: number, parent?: Element): Element => ({
    tag,
    start,
    end: text.length,
    opened: start,
    attributes: [],
    children: [],
    words: '',
    parent,
  });
  const root = make('', 0);
  let into = root;
  let deep = 0;
  let open: number | undefined;
  let at = 0;
  const say = (words: string) => {
    if (into.words.length < 160) into.words += words;
  };
  const leave = (end: number) => {
    into.end = end;
    into = into.parent ?? root;
    deep = Math.max(0, deep - 1);
  };
  const words = (from: number, to: number) => {
    if (!hasBlocks) return say(text.slice(from, Math.min(to, from + 200)));
    let last = from;
    for (const match of text.slice(from, to).matchAll(BLOCK)) {
      const place = from + match.index;
      say(text.slice(last, place));
      last = place + match[0].length;
      const [whole, sign, name = '', rest = ''] = match;
      // Whatever stands open in here ends with the block.
      let block: Element | undefined = into;
      while (sign !== '#' && block && !block.tag.startsWith('#')) block = block.parent;
      if (sign !== '#' && block) {
        while (into !== block) leave(place);
        leave(sign === '/' ? last : place);
      }
      if (sign === '/' || deep >= MOST_DEEP) continue;
      const element = make(`#${name.replace(/\s+/g, ' ')}`, place, into);
      const code = rest.trim();
      const start = place + whole.indexOf(rest) + (rest.length - rest.trimStart().length);
      element.attributes.push({ name: 'code', value: code, start, end: start + code.length, at: start });
      element.opened = last;
      into.children.push(element);
      into = element;
      deep++;
    }
    say(text.slice(last, Math.min(to, last + 200)));
  };
  while (at < text.length) {
    const next = text.indexOf('<', at);
    if (next === -1) {
      words(at, text.length);
      break;
    }
    if (next > at) words(at, next);
    if (text.startsWith('<!--', next)) {
      const end = text.indexOf('-->', next + 4);
      at = end === -1 ? text.length : end + 3;
      continue;
    }
    const closing = /^<\/([a-zA-Z][-\w:.]*)\s*>?/.exec(text.slice(next, next + 80));
    if (closing?.[1]) {
      at = next + closing[0].length;
      const tag = closing[1].toLowerCase();
      let known: Element | undefined = into;
      while (known && known.tag.toLowerCase() !== tag) known = known.parent;
      if (known && known !== root) {
        while (into !== known) leave(next);
        leave(at);
      }
      continue;
    }
    const opening = /^<([a-zA-Z][-\w:.]*)/.exec(text.slice(next, next + 80));
    if (!opening?.[1]) {
      const isOther = /^<[!?]/.test(text.slice(next, next + 2));
      const end = isOther ? text.indexOf('>', next) : -1;
      if (!isOther) say('<');
      at = end === -1 ? next + 1 : end + 1;
      continue;
    }
    const tag = opening[1];
    const name = tag.toLowerCase();
    if (BLOCKS.test(name) && into.tag === 'p') leave(next);
    for (const closed of CLOSES[name] ?? []) if (into.tag.toLowerCase() === closed) leave(next);
    const element = make(tag, next, into);
    at = attributesAt(text, next + opening[0].length, element);
    if (at === -1) {
      open ??= next;
      at = next + opening[0].length;
      continue;
    }
    element.opened = at;
    into.children.push(element);
    if (text[at - 2] === '/' || VOID.has(name)) {
      element.end = at;
      continue;
    }
    if (RAW.has(name)) {
      const end = new RegExp(`</${name}\\s*>`, 'i').exec(text.slice(at));
      const inner = end ? at + end.index : text.length;
      element.words = text.slice(at, Math.min(inner, at + 160));
      element.end = end ? inner + end[0].length : text.length;
      at = element.end;
      continue;
    }
    if (deep >= MOST_DEEP) {
      element.end = at;
      continue;
    }
    into = element;
    deep++;
  }
  while (into !== root) leave(text.length);
  return { root, open };
}

/** Reads `class="a" :class={b}` up to the `>`, and gives the place after it. -1 when there is none. */
function attributesAt(text: string, from: number, element: Element): number {
  let at = from;
  while (at < text.length) {
    const c = text[at] ?? '';
    if (c === '>') return at + 1;
    if (/[\s/]/.test(c)) {
      at++;
      continue;
    }
    if (c === '<' && !/^<[%?]/.test(text.slice(at, at + 2))) return -1;
    const start = at;
    // `{% if open %}`, `{{ rest }}` and `{...rest}` between two attributes.
    if (c === '{') {
      at = braces(text, at);
      if (at === -1) return -1;
      const inside = text.slice(start + 1, at - 1);
      if (/^[a-zA-Z]\w*$/.test(inside))
        element.attributes.push({ name: inside, value: inside, start, end: at, at: start + 1 });
      continue;
    }
    while (at < text.length && !/[\s=>/]/.test(text[at] ?? '')) at++;
    if (at === start) {
      at++;
      continue;
    }
    const name = text.slice(start, at);
    let value = '';
    let place = at;
    const equals = /^\s*=\s*/.exec(text.slice(at, at + 40));
    if (equals) {
      at += equals[0].length;
      const quote = text[at];
      if (quote === '"' || quote === "'") {
        place = at + 1;
        const end = text.indexOf(quote, place);
        if (end === -1) return -1;
        value = text.slice(place, end);
        at = end + 1;
      } else if (quote === '{') {
        place = at;
        at = braces(text, at);
        if (at === -1) return -1;
        value = text.slice(place, at);
      } else {
        place = at;
        while (at < text.length && !/[\s>]/.test(text[at] ?? '')) at++;
        value = text.slice(place, at);
      }
    }
    element.attributes.push({ name, value, start, end: at, at: place });
  }
  return -1;
}
function braces(text: string, from: number): number {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const c = text[at];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return at + 1;
    else if (c === '"' || c === "'" || c === '`') {
      const end = text.indexOf(c, at + 1);
      if (end === -1) return -1;
      at = end;
    }
  }
  return -1;
}

export function* everyElement(root: Element): Generator<Element> {
  for (const child of root.children) {
    yield child;
    yield* everyElement(child);
  }
}

/** Names of classes in `card {% if open %}open{% endif %}`, without what a template puts in. */
export function classesIn(value: string, at: number): ClassUse[] {
  const bare = value
    .replace(/\{%[\s\S]*?%\}|<%(?![=-])[\s\S]*?%>|<\?php[\s\S]*?\?>/g, (m) => ' '.repeat(m.length))
    .replace(/\{\{[\s\S]*?\}\}|<%[\s\S]*?%>|<\?[\s\S]*?\?>|\$\{[^}]*\}/g, (m) => '\u0000'.repeat(m.length));
  // Half a name, as in `card-{{ size }}`, is no name.
  return [...bare.matchAll(/[^\s]+/g)].flatMap((match) =>
    match[0].includes('\u0000')
      ? []
      : [{ name: match[0], start: at + match.index, end: at + match.index + match[0].length }],
  );
}

export function readPage(path: string, text: string): Page {
  const { root, open } = readElements(text);
  const page: Page = { root, loads: [], classes: [], byName: new Map(), styles: [] };
  const load = (what: Load['what'], { value, at }: Attribute) => {
    if (value.trim()) page.loads.push({ what, value: value.trim(), start: at, end: at + value.length });
  };
  for (const element of everyElement(root)) {
    const tag = element.tag.toLowerCase();
    const named = new Map(element.attributes.map((a) => [a.name.toLowerCase(), a]));
    const id = named.get('id');
    const src = named.get('src');
    const href = named.get('href');
    if (id && /^[\w-]+$/.test(id.value) && !page.byName.has(`#${id.value}`))
      page.byName.set(`#${id.value}`, element);
    const classes = named.get('class');
    if (classes) {
      const found = classesIn(classes.value, classes.at);
      page.classes.push(...found);
      for (const { name } of found) if (!page.byName.has(`.${name}`)) page.byName.set(`.${name}`, element);
    }
    if (tag === 'title') page.title ??= oneLine(element.words);
    else if (tag === 'meta' && named.get('name')?.value === 'description')
      page.about ??= oneLine(named.get('content')?.value ?? '');
    else if (tag === 'script' && src) load('script', src);
    else if (tag === 'link' && href) {
      const rel = named.get('rel')?.value ?? '';
      if (/\bstylesheet\b/.test(rel)) load('style', href);
      else if (/\bmodulepreload\b/.test(rel)) load('script', href);
    } else if (tag === 'a' && href) load('page', href);
    else if (tag === 'form') {
      const action = named.get('action');
      if (action) load('form', action);
    } else if ((tag === 'iframe' || tag === 'frame') && src) load('page', src);
    else if (tag === 'img' && src) load('picture', src);
    else if (tag === 'style') {
      const close = Math.max(element.opened, text.lastIndexOf('</', element.end - 1));
      page.styles.push(readInside(path, text, element.opened, close, styleKind(element)));
    }
  }
  // `{% extends "base.html" %}` in Jinja, Django, Twig and Nunjucks, `{{> card}}` in Handlebars.
  for (const match of text.matchAll(/\{%-?\s*(extends|include)\s+["']([^"']+)["']/g)) {
    const at = match.index + match[0].length - 1 - (match[2]?.length ?? 0);
    const what = match[1] === 'extends' ? 'layout' : 'template';
    page.loads.push({ what, value: match[2] ?? '', start: at, end: at + (match[2]?.length ?? 0) });
  }
  if (open !== undefined)
    page.problem = `Line ${new Lines(text).at(open).line}: this tag has no ">" at its end.`;
  else page.problem = page.styles.find((sheet) => sheet.problem)?.problem;
  return page;
}
export function styleKind(style: Element): SheetKind {
  const lang = attribute(style, 'lang') ?? '';
  return /^(scss|less)$/.test(lang) ? (lang as SheetKind) : 'css';
}

/** An element as the parts of a component are told, so both sound the same. */
export function tagOf(element: Element, range: (start: number, end: number) => Range, most = 400): Tag {
  let left = most;
  const make = (one: Element): Tag => {
    left--;
    const tag = one.tag.toLowerCase();
    const words = oneLine(tag === 'script' || tag === 'style' ? '' : one.words);
    const label =
      attribute(one, 'aria-label') ?? attribute(one, 'alt') ?? attribute(one, 'placeholder') ?? titleIn(one);
    return {
      name: tag,
      isOwn: false,
      range: range(one.start, one.end),
      text: words && !/[{<]/.test(words) ? words : undefined,
      label: label && !/[{}<>]/.test(label) ? label : undefined,
      type: attribute(one, 'type'),
      children:
        left > 0 ? one.children.filter((child) => !HIDDEN.has(child.tag.toLowerCase())).map(make) : [],
    };
  };
  return make(element);
}
const HIDDEN = new Set([
  'script',
  'style',
  'link',
  'meta',
  'title',
  'head',
  'template',
  'base',
  'noscript',
  'br',
]);
/** A section is called what its heading says. */
export function titleIn(element: Element): string | undefined {
  if (!/^(section|article|form|dialog|aside|nav|fieldset|template)$/i.test(element.tag)) return undefined;
  const look = (one: Element, deep: number): string | undefined => {
    for (const child of one.children) {
      if (/^(h[1-6]|legend)$/i.test(child.tag)) return wordsOf(child) || undefined;
      const inner = deep < 3 && !/^(section|article|form|dialog)$/i.test(child.tag) && look(child, deep + 1);
      if (inner) return inner;
    }
    return undefined;
  };
  return look(element, 0);
}
/** All words in an element, in short. */
export function wordsOf(element: Element): string {
  const all = [element.words, ...element.children.map(wordsOf)].join(' ');
  const said = oneLine(all);
  return /[{}<>]/.test(said) ? '' : said;
}
export const oneLine = (text: string) =>
  text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&(lt|gt|quot|#39|apos);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"' })[name] ?? "'")
    .replace(/\s+/g, ' ')
    .trim();

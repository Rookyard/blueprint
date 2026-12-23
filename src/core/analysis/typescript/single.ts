/**
 * Vue and Svelte files: script, markup and styles in one. For the compiler, everything but the
 * script is turned into spaces, so every place keeps its line and column. What the markup uses is
 * written behind the end as plain code, with a note of where each piece really is.
 */
import ts from 'typescript-api';
import { syntaxProblems } from './syntax';

export interface SingleFile {
  /** What the compiler reads. */
  code: string;
  /** Length of the real file. Whatever comes after was added here. */
  length: number;
  /** Pieces behind the end, and where they really are. */
  pieces: Array<{ from: number; to: number; at: number }>;
  language: 'typescript' | 'javascript';
  text: string;
  /** Where the markup starts and ends. */
  markup?: [number, number];
  /** Own tags in the markup, with the place of their name. */
  tags: Array<{ tag: string; at: number }>;
  /** A page in HTML, whose functions are its own and not those of a component. */
  isPage?: boolean;
}
/** Stands around a tag's name, so the wire says "shows" and not "uses". */
export const SHOWS = '__shows__';

export const isSingleFile = (path: string) => /\.(vue|svelte|html?)$/i.test(path);
const isPage = (path: string) => /\.html?$/i.test(path);

const infos = new WeakMap<ts.SourceFile, SingleFile>();
export const singleOf = (source: ts.SourceFile): SingleFile | undefined => infos.get(source);
export const rememberSingle = (source: ts.SourceFile, single: SingleFile) => infos.set(source, single);

const SCRIPT = /<script\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/script\s*>/gi;
const STYLE = /<style\b[\s\S]*?<\/style\s*>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const blank = (text: string) => text.replace(/[^\r\n]/g, ' ');

export function splitSingle(path: string, text: string): SingleFile {
  if (isPage(path)) return splitPage(text);
  const isVue = /\.vue$/i.test(path);
  let code = '';
  let at = 0;
  let language: SingleFile['language'] = 'javascript';
  let markup = text;
  let isSetup = !isVue;
  for (const match of text.matchAll(SCRIPT)) {
    const attributes = match[1] ?? '';
    const body = match[2] ?? '';
    const start = match.index + match[0].indexOf('>', attributes.length + 7) + 1;
    code += blank(text.slice(at, start)) + body;
    at = start + body.length;
    // A line end after the script keeps two scripts in one file apart.
    if (/\blang\s*=\s*["']?tsx?\b/.test(attributes)) language = 'typescript';
    if (/\bsetup\b/.test(attributes)) isSetup = true;
    markup = markup.slice(0, match.index) + blank(match[0]) + markup.slice(match.index + match[0].length);
  }
  code += blank(text.slice(at));
  markup = markup.replace(STYLE, blank).replace(COMMENT, blank);

  const pieces: SingleFile['pieces'] = [];
  const add = (before: string, piece: string, place: number, after: string) => {
    code += before;
    pieces.push({ from: code.length, to: code.length + piece.length, at: place });
    code += piece + after;
  };
  code += '\n;';
  const tags = tagsIn(markup);
  for (const { tag, at: place } of tags) add(`${SHOWS}(`, tag, place, ');');
  for (const { expression, at: place } of isVue ? vueExpressions(markup) : svelteExpressions(markup)) {
    const frame = around(expression);
    if (frame) add(frame[0], expression, place, frame[1]);
  }
  // So that `import Shelf from './Shelf.vue'` leads somewhere.
  if (isSetup || !/\bexport\s+default\b/.test(code)) code += '\nexport default {};';
  const start = markup.search(/\S/);
  const end = markup.trimEnd().length;
  return {
    code,
    length: text.length,
    pieces,
    language,
    text,
    tags,
    markup: start === -1 ? undefined : [start, end],
  };
}

/**
 * The scripts in a page, and what its elements do: `onclick="save()"`. Data in a script, and scripts for
 * templates, aren't code.
 */
function splitPage(text: string): SingleFile {
  let code = '';
  let at = 0;
  let markup = text;
  for (const match of text.matchAll(SCRIPT)) {
    const attributes = match[1] ?? '';
    const body = match[2] ?? '';
    markup = markup.slice(0, match.index) + blank(match[0]) + markup.slice(match.index + match[0].length);
    const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1] ?? '';
    if (
      /\bsrc\s*=/i.test(attributes) ||
      (type && !/^(module|(text|application)\/(javascript|ecmascript|babel))$/i.test(type))
    )
      continue;
    // What a template language puts in isn't JavaScript yet.
    const start = match.index + match[0].indexOf('>', attributes.length + 7) + 1;
    code +=
      blank(text.slice(at, start)) +
      body
        .replace(/\{\{[^{}\n]*\}\}/g, (m) => `0${' '.repeat(m.length - 1)}`)
        .replace(/\{%[\s\S]*?%\}/g, blank);
    at = start + body.length;
  }
  code += blank(text.slice(at));
  markup = markup.replace(STYLE, blank).replace(COMMENT, blank);
  const pieces: SingleFile['pieces'] = [];
  code += '\n;';
  for (const match of markup.matchAll(/\son[a-z]+\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const value = match[2] ?? match[3] ?? '';
    // `return check()` is allowed here, and only here.
    const head = /^\s*(return\b\s*)?/.exec(value)?.[0].length ?? 0;
    const expression = value.slice(head);
    const frame = around(expression);
    if (!frame) continue;
    code += frame[0];
    const place = match.index + match[0].length - 1 - value.length + head;
    pieces.push({ from: code.length, to: code.length + expression.length, at: place });
    code += expression + frame[1];
  }
  return { code, length: text.length, pieces, language: 'javascript', text, tags: [], isPage: true };
}
export const hasScript = (path: string, text: string) => {
  const { code, pieces, length } = splitSingle(path, text);
  return pieces.length > 0 || code.slice(0, length).trim() !== '';
};

/** `<TeaTin`, and `<tea-tin` as Vue allows it. */
function tagsIn(markup: string) {
  return [...markup.matchAll(/<([A-Z][\w.]*|[a-z][a-z\d]*(?:-[a-z\d]+)+)(?=[\s/>])/g)].map((match) => {
    const name = match[1] ?? '';
    const tag = name.includes('-')
      ? name.replace(/(^|-)([a-z\d])/g, (_, _dash, letter: string) => letter.toUpperCase())
      : name;
    return { tag, at: match.index + 1 };
  });
}

function vueExpressions(markup: string) {
  const found: Array<{ expression: string; at: number }> = [];
  const attribute = /\s(?:[@:#]|v-)[\w:.[\]-]*\s*=\s*("([^"]*)"|'([^']*)')/g;
  for (const match of markup.matchAll(attribute)) {
    const value = match[2] ?? match[3] ?? '';
    const at = match.index + match[0].length - 1 - value.length;
    // `v-for="tea in teas"` uses only what comes after `in`.
    const loop = /^\s*v-for\b/.test(match[0]) ? /^[\s\S]*?\s(?:in|of)\s/.exec(value)?.[0].length : 0;
    if (/^\s*(?:v-slot|#)/.test(match[0])) continue;
    found.push({ expression: value.slice(loop ?? 0), at: at + (loop ?? 0) });
  }
  for (const match of markup.matchAll(/\{\{([\s\S]*?)\}\}/g))
    found.push({ expression: match[1] ?? '', at: match.index + 2 });
  return found;
}

function svelteExpressions(markup: string) {
  const found: Array<{ expression: string; at: number }> = [];
  for (let i = markup.indexOf('{'); i !== -1; i = markup.indexOf('{', i + 1)) {
    let depth = 0;
    let end = i;
    for (; end < markup.length; end++) {
      if (markup[end] === '{') depth++;
      else if (markup[end] === '}' && --depth === 0) break;
    }
    if (depth !== 0) break;
    const inside = markup.slice(i + 1, end);
    // `{#each teas as tea}`, `{:else if open}`, `{@render row(tea)}`, `{...rest}`
    const head = /^\s*(?:[#:@/][a-z]+(?:\s+if\b)?|\.\.\.)?\s*/.exec(inside)?.[0].length ?? 0;
    const tail = inside.slice(head).search(/\s(?:as|then|catch)\s/);
    const expression =
      tail === -1 || !/^\s*[#]/.test(inside) ? inside.slice(head) : inside.slice(head, head + tail);
    if (!/^\s*[/]/.test(inside) && !/^\s*[#](snippet|key$)/.test(inside)) {
      found.push({ expression, at: i + 1 + head });
    }
    i = end;
  }
  return found;
}

/** What has to stand around a piece of markup code to make it a statement. Nothing, when it isn't code yet. */
function around(expression: string): [string, string] | null {
  if (!/[\w$]/.test(expression)) return null;
  const reads = (code: string) =>
    syntaxProblems(ts.createSourceFile('piece.ts', code, ts.ScriptTarget.ESNext)).length === 0;
  // A line end, in case it closes with a comment.
  if (reads(`(${expression}\n);`)) return ['(', '\n);'];
  // Several statements, as in `@click="pour(); close()"`.
  return reads(`{${expression}\n}`) ? ['{', '\n}'] : null;
}

/** Where a place behind the end really is. */
export function realPlace(single: SingleFile, offset: number): number {
  if (offset <= single.length) return offset;
  for (const { from, to, at } of single.pieces)
    if (offset >= from && offset <= to) return Math.min(at + offset - from, single.length);
  return single.length;
}

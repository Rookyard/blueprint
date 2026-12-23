/**
 * Reads CSS, SCSS and Less. It needs no grammar: a stylesheet is blocks in blocks, and what's written
 * in front of a block says what it is. Rules that are about one thing (`.card`, `.card:hover`,
 * `.card__title`) are one box together.
 */
import type { Param, SymbolId, SymbolNode } from '../../../shared';
import { firstSentence, hashText, Lines, Names, shorten } from '../text';

export type SheetKind = 'css' | 'scss' | 'less';
export interface Span {
  start: number;
  end: number;
}
export interface Declaration extends Span {
  name: string;
  value: string;
  /** Where the value starts. */
  at: number;
}
/** A block, or a statement without one: `@import 'a.css';`. */
export interface Rule extends Span {
  /** What stands in front of the block, without comments. */
  head: string;
  headEnd: number;
  declarations: Declaration[];
  children: Rule[];
  parent?: Rule;
  hasBlock: boolean;
}
export interface Defined extends Span {
  name: string;
  box: SymbolId;
  rule: Rule;
  /** Only written together with something else, like `.open` in `.menu.open`. */
  isExtra?: boolean;
  /** Several things here have one of these, so the name alone doesn't say which. */
  isShared?: boolean;
}
export type SheetUse = Span & { name: string; box: SymbolId } & (
    | { t: 'variable' | 'mixin' | 'function' | 'class' | 'animation' }
    | { t: 'composes'; from?: string }
  );
export interface Sheet {
  kind: SheetKind;
  root: Rule;
  /** The text without comments. Every letter stays where it is. */
  text: string;
  boxes: SymbolNode[];
  /** The rules each box is made of. */
  rules: Map<SymbolId, Rule[]>;
  classes: Map<string, Defined>;
  ids: Map<string, Defined>;
  /** `--ink`, `$ink` and `@ink`. */
  variables: Map<string, Defined>;
  mixins: Map<string, Defined>;
  animations: Map<string, Defined>;
  uses: SheetUse[];
  imports: Array<Span & { path: string }>;
  problem?: string;
}

const MOST_DEEP = 60;

/** Comments become spaces, so nothing after this has to think about them. */
function withoutComments(text: string, kind: SheetKind) {
  const comments: Span[] = [];
  let out = '';
  let from = 0;
  let open: number | undefined;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== c && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1;
      if (text[end] !== c) open ??= i;
      i = Math.min(end, text.length);
      continue;
    }
    if (c === 'u' && /^url\(\s*[^"'\s)]/i.test(text.slice(i, i + 12))) {
      const end = text.indexOf(')', i);
      if (end !== -1) i = end;
      continue;
    }
    if (c !== '/') continue;
    const isBlock = text[i + 1] === '*';
    if (!isBlock && (kind === 'css' || text[i + 1] !== '/')) continue;
    let end = isBlock ? text.indexOf('*/', i + 2) : text.indexOf('\n', i);
    if (end === -1) {
      if (isBlock) open ??= i;
      end = text.length;
    } else if (isBlock) end += 2;
    comments.push({ start: i, end });
    out += text.slice(from, i) + text.slice(i, end).replace(/[^\r\n]/g, ' ');
    from = end;
    i = end - 1;
  }
  return { text: out + text.slice(from), comments, open };
}

/** Blocks in blocks. Nothing here knows what they mean. */
function blocks(text: string, kind: SheetKind, lines: Lines) {
  let problem: string | undefined;
  const wrong = (at: number, says: string) => {
    problem ??= `Line ${lines.at(at).line}: ${says}`;
  };
  const root: Rule = {
    head: '',
    start: 0,
    headEnd: 0,
    end: text.length,
    declarations: [],
    children: [],
    hasBlock: true,
  };
  let into = root;
  let deep = 0;
  let at = 0;
  while (at < text.length) {
    const c = text[at] ?? '';
    if (/\s|;/.test(c) || c === '\uFEFF') {
      at++;
      continue;
    }
    if (c === '}') {
      at++;
      if (!into.parent) {
        wrong(at - 1, 'there is one "}" too many here.');
        continue;
      }
      into.end = at;
      into = into.parent;
      deep--;
      continue;
    }
    const start = at;
    let round = 0;
    let stop = '';
    for (; at < text.length; at++) {
      const c = text[at] ?? '';
      if (c === '"' || c === "'") {
        const line = at;
        do at += text[at] === '\\' ? 2 : 1;
        while (at < text.length && text[at] !== c && text[at] !== '\n');
        if (text[at] !== c) wrong(line, 'this text has no end.');
      } else if (c === '\\') at++;
      else if ((c === '#' || c === '@') && text[at + 1] === '{') {
        // `#{$name}` and `@{name}` are a piece of what's written, not a block.
        const end = text.indexOf('}', at);
        if (end === -1) wrong(at, 'this has no "}" at its end.');
        at = end === -1 ? text.length : end;
      } else if (c === 'u' && /^url\(/i.test(text.slice(at, at + 4))) {
        const end = text.indexOf(')', at);
        at = end === -1 ? at : end;
      } else if (c === '(') round++;
      else if (c === ')') round = Math.max(0, round - 1);
      else if (c === ';' && round > 0 && kind === 'less') continue;
      else if (c === ';' || c === '{' || c === '}') {
        // `--look: {}` holds anything at all.
        if (c === '{' && /^--[\w-]+\s*:/.test(text.slice(start, start + 80))) {
          const end = text.indexOf('}', at);
          if (end !== -1) {
            at = end;
            continue;
          }
        }
        stop = c;
        break;
      }
    }
    if (round > 0) wrong(start, 'a ")" is missing here.');
    const head = text.slice(start, at).trimEnd();
    const headEnd = start + head.length;
    if (stop === '{') {
      if (head === '') wrong(start, "there is nothing in front of this block to say what it's for.");
      const rule: Rule = {
        head,
        start,
        headEnd,
        end: text.length,
        declarations: [],
        children: [],
        parent: into,
        hasBlock: true,
      };
      into.children.push(rule);
      at++;
      if (deep >= MOST_DEEP) {
        wrong(start, 'there are too many blocks in each other.');
        break;
      }
      into = rule;
      deep++;
      continue;
    }
    if (stop === ';') at++;
    const parts = /^(\*?[-\w$@#{}]+)\s*:\s*/.exec(head);
    const isStatement = head.startsWith('@') && !(kind === 'less' && parts);
    if (parts?.[1] && !isStatement) {
      const [whole, name] = parts;
      if (into === root && !/^[$@]|^--/.test(name)) wrong(start, "this isn't inside of a rule.");
      into.declarations.push({
        name,
        value: head.slice(whole.length),
        at: start + whole.length,
        start,
        end: headEnd,
      });
    } else {
      const isMixin = kind === 'less' && /^[.#]/.test(head);
      if (!isStatement && !isMixin) wrong(start, "this isn't finished, or a sign is missing.");
      into.children.push({
        head,
        start,
        headEnd,
        end: headEnd,
        declarations: [],
        children: [],
        parent: into,
        hasBlock: false,
      });
    }
  }
  if (into !== root) {
    const open = into;
    wrong(open.start, 'this block has no "}" at its end.');
    for (let rule: Rule | undefined = into; rule; rule = rule.parent) rule.end = text.trimEnd().length;
  }
  return { root, problem };
}

/** Splits at commas that aren't inside brackets or text. */
export function commas(text: string): Array<{ text: string; at: number }> {
  const parts: Array<{ text: string; at: number }> = [];
  let depth = 0;
  let from = 0;
  const put = (end: number) => {
    const part = text.slice(from, end);
    const lead = part.length - part.trimStart().length;
    if (part.trim()) parts.push({ text: part.trim(), at: from + lead });
    from = end + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      if (end === -1) break;
      i = end;
    } else if (c === ',' && depth <= 0) put(i);
  }
  put(text.length);
  return parts;
}

interface Named extends Span {
  sign: '.' | '#' | '%';
  name: string;
  /** It's what the rule is about, and not only something around it. */
  isSubject: boolean;
  /** Written together with another name, in one piece. */
  isExtra: boolean;
}
const NAME = /([.#%])((?:\\.|[-\w\u0080-\uFFFF])+)|&((?:\\.|[-\w\u0080-\uFFFF])+)/g;
/** `.card:hover .title`: what a selector names, with `&__title` put together from what's around it. */
function namesIn(rule: Rule, around: readonly string[]): Named[] {
  return commas(rule.head).flatMap(({ text, at }) => {
    const bare = text.replace(/\[[^\]]*\]|"[^"]*"|'[^']*'|#\{[^}]*\}[-\w]*|@\{[^}]*\}[-\w]*/g, (m) =>
      ' '.repeat(m.length),
    );
    const last = Math.max(0, bare.replace(/\([^)]*\)/g, (m) => 'x'.repeat(m.length)).search(/[^\s>+~]+$/));
    return [...bare.matchAll(NAME)].flatMap((match): Named[] => {
      const start = rule.start + at + match.index;
      const before = /[^\s>+~]*$/.exec(bare.slice(0, match.index))?.[0] ?? '';
      const after = /^[^\s>+~]*/.exec(bare.slice(match.index + match[0].length))?.[0] ?? '';
      const isExtra =
        (match[3] === undefined && /[.&#]/.test(before)) || (after.includes('.') && isState(match[2] ?? ''));
      const place = { start, end: start + match[0].length, isSubject: match.index >= last, isExtra };
      const [, sign, name, rest] = match;
      if (rest !== undefined) return around.map((outer) => ({ ...place, sign: '.', name: outer + rest }));
      // `.5` isn't a class, and `#fff` never stands in a selector.
      if (!name || /^\d/.test(name) || match.index + match[0].length < 1) return [];
      if (text[match.index + match[0].length] === '#' && text[match.index + match[0].length + 1] === '{')
        return [];
      return [{ ...place, sign: sign as Named['sign'], name: name.replace(/\\(.)/g, '$1') }];
    });
  });
}

const WRAPS = /^@(layer|scope|starting-style)\b/;
const CONDITION = /^@(media|supports|container)\b/;
const isStyle = (rule: Rule) => rule.hasBlock && !rule.head.startsWith('@');
const isLessMixin = (rule: Rule, kind: SheetKind) =>
  kind === 'less' && rule.hasBlock && /^[.#][-\w]+\s*\([^)]*\)(\s+when\b.*)?$/s.test(rule.head);
const onlyVariables = (rule: Rule) =>
  rule.declarations.length > 0 &&
  rule.children.length === 0 &&
  rule.declarations.every(({ name }) => /^--|^color-scheme$/.test(name));

export function readSheet(path: string, source: string, kind: SheetKind): Sheet {
  const lines = new Lines(source);
  const { text, comments, open } = withoutComments(source, kind);
  const { root, problem } = blocks(text, kind, lines);
  const sheet: Sheet = {
    kind,
    root,
    text,
    boxes: [],
    rules: new Map(),
    classes: new Map(),
    ids: new Map(),
    variables: new Map(),
    mixins: new Map(),
    animations: new Map(),
    uses: [],
    imports: [],
    problem:
      problem ??
      (open === undefined ? undefined : `Line ${lines.at(open).line}: this has a start and no end.`),
  };
  new SheetReader(path, sheet, comments, lines, source).read();
  return sheet;
}

/** The styles in a page. Everything around them becomes spaces, so every place stays where it is. */
export const readInside = (path: string, text: string, from: number, to: number, kind: SheetKind): Sheet =>
  readSheet(path, text.slice(0, from).replace(/[^\r\n]/g, ' ') + text.slice(from, to), kind);

class SheetReader {
  private names = new Names();
  /** Classes that some rule is about. `.dark` in `.dark .card` is only around it. */
  private subjects = new Set<string>();
  private run: { key: string; id: SymbolId; rules: Rule[] } | undefined;

  constructor(
    private path: string,
    private sheet: Sheet,
    private comments: Span[],
    private lines: Lines,
    private source: string,
  ) {}

  read() {
    this.collect(this.sheet.root, []);
    this.level(this.sheet.root);
    this.close();
    for (const [id, rules] of this.sheet.rules) for (const rule of rules) this.inside(rule, id, []);
  }

  private collect(rule: Rule, around: readonly string[]) {
    for (const child of rule.children) {
      if (/^@(-\w+-)?keyframes\b/.test(child.head)) continue;
      const named = isStyle(child) ? namesIn(child, around) : [];
      for (const one of named) if (one.isSubject && one.sign === '.') this.subjects.add(one.name);
      this.collect(child, isStyle(child) ? this.subjectsOf(named, around) : around);
    }
  }
  private subjectsOf(named: Named[], around: readonly string[]): string[] {
    const own = [...new Set(named.filter((n) => n.isSubject && n.sign === '.').map((n) => n.name))];
    return own.length > 0 ? own.slice(0, 6) : [...around];
  }

  // Boxes

  private level(rule: Rule) {
    const variables = this.sheet.kind === 'css' ? [] : rule.declarations;
    const items: Array<{ at: number; rule?: Rule; variable?: Declaration }> = [
      ...rule.children.map((child) => ({ at: child.start, rule: child })),
      ...variables.map((variable) => ({ at: variable.start, variable })),
    ].sort((a, b) => a.at - b.at);
    let row: Declaration[] = [];
    const endRow = () => {
      const [first] = row;
      const last = row[row.length - 1];
      if (first && last) this.variables(first, last, row);
      row = [];
    };
    for (const { rule: child, variable } of items) {
      if (variable) {
        this.close();
        const before = row[row.length - 1];
        if (before && this.gapHasComment(before.end, variable.start)) endRow();
        row.push(variable);
        continue;
      }
      endRow();
      if (child) this.top(child);
    }
    endRow();
  }
  /** Three kinds of variables under three headings are three things. */
  private gapHasComment(from: number, to: number) {
    return (
      /\n\s*\n/.test(this.sheet.text.slice(from, to)) &&
      this.comments.some((c) => c.start >= from && c.end <= to)
    );
  }
  private variables(first: Declaration, last: Declaration, all: Declaration[]) {
    const id = this.box('$', 'Variables', 'value', { start: first.start, end: last.end }, [first.start, 0]);
    const holder: Rule = {
      head: '',
      start: first.start,
      headEnd: first.start,
      end: last.end,
      declarations: all,
      children: [],
      hasBlock: true,
    };
    this.sheet.rules.set(id, [holder]);
  }

  private top(rule: Rule) {
    const { head } = rule;
    if (!rule.hasBlock) return this.statement(rule);
    if (WRAPS.test(head)) {
      this.close();
      this.level(rule);
      this.close();
      return;
    }
    const made = /^@(mixin|function)\s+([-\w]+)/.exec(head);
    if (made?.[2] || isLessMixin(rule, this.sheet.kind)) {
      this.close();
      const name = made?.[2] ?? /^[.#][-\w]+/.exec(head)?.[0] ?? head;
      const at = rule.start + head.indexOf(name);
      const id = this.box(name, name, 'function', rule, [at, name.length], paramsOf(head), oneLine(head));
      this.sheet.rules.set(id, [rule]);
      put(this.sheet.mixins, { name, box: id, rule, start: at, end: at + name.length });
      return;
    }
    const moving = /^@(?:-\w+-)?keyframes\s+["']?([-\w]+)/.exec(head)?.[1];
    if (moving) {
      this.close();
      const at = rule.start + head.indexOf(moving, 9);
      const id = this.box(`@${moving}`, `@keyframes ${moving}`, 'style', rule, [at, moving.length]);
      this.sheet.rules.set(id, [rule]);
      put(this.sheet.animations, { name: moving, box: id, rule, start: at, end: at + moving.length });
      return;
    }
    const key = this.keyOf(rule);
    if (this.run && this.run.key === key.key) {
      this.run.rules.push(rule);
      return;
    }
    this.close();
    // The box is made when the row of rules is over, because only then it's known where it ends.
    this.run = { key: key.key, id: key.name, rules: [rule] };
  }

  private statement(rule: Rule) {
    const found = /^@(import|use|forward|reference|config|plugin)\b/.exec(rule.head);
    if (!found || /^(config|plugin)$/.test(found[1] ?? '')) return;
    const written = /url\(\s*([^\s"')]+)\s*\)|"([^"]+)"|'([^']+)'/g;
    for (const match of rule.head.matchAll(written)) {
      const path = match[1] ?? match[2] ?? match[3] ?? '';
      if (match.index > 0 && /\bwith\s*\(|\bas\s/.test(rule.head.slice(0, match.index))) break;
      const start = rule.start + match.index + match[0].indexOf(path);
      if (path) this.sheet.imports.push({ path, start, end: start + path.length });
    }
  }

  /** What a rule is about. Rules with the same answer in a row are one box. */
  private keyOf(rule: Rule): { key: string; name: string } {
    const { head } = rule;
    if (CONDITION.test(head)) {
      const inside = new Set(rule.children.filter(isStyle).map((child) => this.keyOf(child).key));
      const [only] = inside;
      // Everything in here is about the card that was just described.
      if (inside.size === 1 && only && this.run?.key === only) return { key: only, name: only };
      return { key: `${oneLine(head)}@${rule.start}`, name: head };
    }
    if (head.startsWith('@')) {
      const word = /^@[-\w]+/.exec(head)?.[0] ?? head;
      return word === '@font-face' ? { key: word, name: word } : { key: `${head}@${rule.start}`, name: head };
    }
    if (onlyVariables(rule)) return { key: `vars@${rule.start}`, name: head };
    const [first] = commas(head);
    const named = namesIn({ ...rule, head: first?.text ?? head }, []);
    const about =
      named.find((n) => n.sign === '.' && this.subjects.has(n.name) && !isState(n.name)) ??
      named.find((n) => n.sign !== '.') ??
      named[0];
    if (!about) return { key: 'elements', name: first?.text ?? head };
    const name = about.sign === '.' ? `.${this.stem(about.name)}` : `${about.sign}${about.name}`;
    return { key: name, name };
  }
  /** `card__title`, `card--big`, and `card-title` when there's a `card` too, are all about the card. */
  private stem(name: string): string {
    const block = /^(.+?)(?:__|--)/.exec(name)?.[1] ?? name;
    for (let i = 1; i < block.length; i++) {
      const isCut = block[i] === '-' || (/[A-Z]/.test(block[i] ?? '') && /[a-z\d]/.test(block[i - 1] ?? ''));
      if (isCut && this.subjects.has(block.slice(0, i))) return block.slice(0, i);
    }
    return block;
  }

  private close() {
    const { run } = this;
    this.run = undefined;
    const [first] = run?.rules ?? [];
    const last = run?.rules[run.rules.length - 1];
    if (!run || !first || !last) return;
    const { key } = run;
    let own = key;
    let kind: SymbolNode['kind'] = 'style';
    let name: string;
    let place: [number, number];
    if (/^[.#%]/.test(key)) {
      name = key;
      const holder = run.rules.find((r) => r.head.includes(key)) ?? first;
      const at = holder.head.indexOf(key);
      place = at === -1 ? [first.start, 0] : [holder.start + at, key.length];
    } else {
      const isElements = key === 'elements';
      const best = isElements ? (run.rules.find((r) => /^(body|html)\b/.test(r.head)) ?? first) : first;
      const [said] = commas(best.head.split('\n')[0] ?? best.head);
      name = (said && !best.head.startsWith('@') ? said.text : oneLine(best.head)).trim();
      const written = best.head.split('\n')[0]?.trimEnd() ?? '';
      const at = written.indexOf(name);
      place = at === -1 ? [best.start, 0] : [best.start + at, name.length];
      own = isElements ? name : key.startsWith('vars@') ? name : key.replace(/@\d+$/, '');
      if (onlyVariables(best) || /^@(theme|property)\b/.test(best.head)) kind = 'value';
    }
    const id = this.box(own.replace(/\s+/g, ' '), name, kind, { start: first.start, end: last.end }, place);
    this.sheet.rules.set(id, run.rules);
  }

  private box(
    own: string,
    name: string,
    kind: SymbolNode['kind'],
    { start, end }: Span,
    [nameStart, nameLength]: [number, number],
    params: Param[] = [],
    signature = name,
  ): SymbolId {
    const id = `${this.path}#${this.names.take(shorten(own, 80))}`;
    const at = (place: number) => this.lines.at(place);
    const range = { start: at(start), end: at(end) };
    this.sheet.boxes.push({
      id,
      name: shorten(name, 80),
      kind,
      path: this.path,
      range,
      nameRange: { start: at(nameStart), end: at(nameStart + (name.length > 80 ? 0 : nameLength)) },
      params,
      signature: shorten(signature, 120),
      doc: this.docAbove(start),
      // What's in a sheet is there for everyone who loads it.
      exported: true,
      async: false,
      lines: range.end.line - range.start.line + 1,
      bodyHash: hashText(this.sheet.text.slice(start, end).replace(/\s+/g, '')),
    });
    return id;
  }
  private docAbove(start: number): string | undefined {
    const comment = this.comments.findLast((c) => c.end <= start);
    if (!comment) return undefined;
    const between = this.sheet.text.slice(comment.end, start);
    if (/\S/.test(between) || (between.match(/\n/g)?.length ?? 0) > 1) return undefined;
    let first = this.comments.indexOf(comment);
    const raw = (c: Span) => this.source.slice(c.start, c.end);
    // Lines that start with `//` right under each other are one comment.
    while (first > 0 && raw(comment).startsWith('//')) {
      const above = this.comments[first - 1];
      const next = this.comments[first];
      if (!above || !next || !raw(above).startsWith('//')) break;
      if (!/^\s*\n?\s*$/.test(this.sheet.text.slice(above.end, next.start))) break;
      first--;
    }
    const said = this.comments
      .slice(first, this.comments.indexOf(comment) + 1)
      .map(raw)
      .join('\n')
      .replace(/^\s*(\/\*+|\/\/+|\*+(?!\/))|\*+\/\s*$/gm, '')
      .replace(/[-=*_#~]{3,}/g, ' ')
      .replace(/^[\s*]+|[\s*]+$/g, '');
    return /[{};]\s*$/.test(said) || !/\p{L}/u.test(said) ? undefined : firstSentence(said);
  }

  // What's inside

  private inside(rule: Rule, box: SymbolId, around: readonly string[]) {
    const { sheet } = this;
    const isMoving = /^@(-\w+-)?keyframes\b/.test(rule.head);
    let subjects = around;
    if (isStyle(rule) && !isMoving) {
      const named = namesIn(rule, around);
      for (const { sign, name, start, end, isSubject, isExtra } of named) {
        const one: Defined = { name: sign === '%' ? `%${name}` : name, start, end, box, rule, isExtra };
        if (sign === '#') put(sheet.ids, one);
        else if (isSubject || !this.subjects.has(name)) put(sheet.classes, one);
      }
      subjects = this.subjectsOf(named, around);
    }
    for (const declaration of rule.declarations) this.declaration(declaration, box, rule);
    if (/^@(media|include|if|else|each|return|container|mixin|function|while|for)\b/.test(rule.head))
      this.values(rule.head, rule.start, box);
    for (const child of rule.children) {
      if (!child.hasBlock) this.asks(child, box);
      if (/^@include\b/.test(child.head) && child.hasBlock) this.asks(child, box);
      this.inside(child, box, isMoving ? [] : subjects);
    }
    if (rule.head.startsWith('@include') && !rule.parent?.parent) this.asks(rule, box);
  }
  private declaration({ name, value, at, start }: Declaration, box: SymbolId, rule: Rule) {
    const { sheet } = this;
    if (/^(--|\$|@)[-\w]/.test(name)) {
      const defined = { name, start, end: start + name.length, box, rule };
      const known = sheet.variables.get(name);
      // Set for the whole page beats set for one card.
      const isWide = /:root|^html\b|^@theme/.test(rule.head);
      if (!known || (isWide && !/:root|^html\b|^@theme/.test(known.rule.head)))
        sheet.variables.set(name, defined);
    }
    if (/^(-\w+-)?animation(-name)?$/.test(name)) {
      for (const match of value.matchAll(/(?<![-\w$@(.#])[a-zA-Z_][-\w]*(?![-\w(])/g)) {
        if (!NOT_ANIMATIONS.has(match[0]))
          sheet.uses.push({ t: 'animation', name: match[0], box, ...span(at + match.index, match[0]) });
      }
    }
    if (name === 'composes') {
      const from = /\bfrom\s+(?:["']([^"']+)["']|global)/.exec(value);
      for (const match of value.slice(0, from?.index).matchAll(/[-\w]+/g))
        sheet.uses.push({
          t: 'composes',
          name: match[0],
          from: from?.[1],
          box,
          ...span(at + match.index, match[0]),
        });
      return;
    }
    this.values(value, at, box);
  }
  /** `var(--ink)`, `$ink`, `@ink` and `rem(4)`. */
  private values(text: string, at: number, box: SymbolId) {
    const { kind, uses } = this.sheet;
    for (const match of text.matchAll(/var\(\s*(--[-\w]+)/g))
      uses.push({
        t: 'variable',
        name: match[1]!,
        box,
        ...span(at + match.index + match[0].indexOf('--'), match[1]!),
      });
    if (kind === 'css') return;
    const own = kind === 'scss' ? /\$[-\w]+/g : /@\{?([-\w]+)\}?/g;
    for (const match of text.matchAll(own)) {
      if (kind === 'less' && /^@(media|import|plugin|arguments|rest)$/.test(match[0])) continue;
      const name = kind === 'less' ? `@${match[1]}` : match[0];
      uses.push({ t: 'variable', name, box, ...span(at + match.index, match[0]) });
    }
    for (const match of text.matchAll(/(?<![-\w$@])(?:[a-z][-\w]*\.)?([a-zA-Z_][-\w]*)\(/g)) {
      const name = match[1] ?? '';
      if (!/^(var|url|calc|min|max|clamp|rgba?|hsla?)$/.test(name))
        uses.push({ t: 'function', name, box, ...span(at + match.index, match[0].slice(0, -1)) });
    }
  }
  /** `@include look(4px);`, `@extend .card;`, and `.rounded();` in Less. */
  private asks(rule: Rule, box: SymbolId) {
    const { uses, kind } = this.sheet;
    const { head, start } = rule;
    const include = /^@include\s+(?:[-\w]+\.)?([-\w]+)/.exec(head);
    if (include?.[1]) {
      const at = start + include[0].length - include[1].length;
      uses.push({ t: 'mixin', name: include[1], box, ...span(at, include[1]) });
      if (!rule.hasBlock) this.values(head.slice(include[0].length), start + include[0].length, box);
      return;
    }
    const extend = /^(@extend|&:extend\()\s*/.exec(head);
    if (extend) {
      for (const match of head.matchAll(/([.%])([-\w]+)/g)) {
        const name = match[1] === '%' ? match[0] : match[2]!;
        uses.push({ t: 'class', name, box, ...span(start + match.index, match[0]) });
      }
      return;
    }
    const mixin = kind === 'less' ? /^([.#][-\w]+)\s*(\(|$|!)/.exec(head) : null;
    if (mixin?.[1]) {
      uses.push({ t: 'mixin', name: mixin[1], box, ...span(start, mixin[1]) });
      this.values(head.slice(mixin[1].length), start + mixin[1].length, box);
      return;
    }
    if (/^@(return|if|else|debug|warn|error)\b/.test(head)) this.values(head, start, box);
  }
}

const span = (start: number, text: string): Span => ({ start, end: start + text.length });
/** The first one stays: that's where a class is described, what comes later changes it. */
function put(into: Map<string, Defined>, one: Defined) {
  const known = into.get(one.name);
  if (known?.isExtra && one.isExtra && known.box !== one.box) known.isShared = true;
  const isBetter =
    known?.isExtra !== one.isExtra
      ? known?.isExtra === true
      : known && isConditional(known.rule) && !isConditional(one.rule);
  if (!known || isBetter) into.set(one.name, one);
}
function isConditional(rule: Rule): boolean {
  for (let at = rule.parent; at; at = at.parent) if (CONDITION.test(at.head)) return true;
  return false;
}
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
/** Words that say how something is right now, and not what it is. */
export const isState = (name: string) =>
  /^(is|has|js|no)-|^(active|open|closed|dark|light|disabled|hidden|visible|selected|show|loading|collapsed|expanded)$/.test(
    name,
  );
const NOT_ANIMATIONS = new Set(
  'none initial inherit unset revert ease linear ease-in ease-out ease-in-out step-start step-end infinite normal reverse alternate alternate-reverse forwards backwards both running paused auto important s ms'.split(
    ' ',
  ),
);
function paramsOf(head: string): Param[] {
  const open = head.indexOf('(');
  const close = head.lastIndexOf(')');
  if (open === -1 || close < open) return [];
  const inside = head.slice(open + 1, close).replaceAll(';', ',');
  return commas(inside).map(({ text }) => {
    const [name = text] = text.split(':');
    return { name: name.trim(), optional: text.includes(':') || undefined };
  });
}

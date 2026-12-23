/** Takes pages, stylesheets and rules apart, in the same words as everything else. */
import type { Part, PartKind, Range, SymbolId } from '../../../shared';
import { baseName } from '../../../shared';
import { buildParts, number } from '../parts/build';
import { type Around, connections } from '../parts/members';
import { capital, listed, words } from '../parts/words';
import type { Lines } from '../text';
import { attribute, type Element, everyElement, type Page, tagOf, titleIn, wordsOf } from './page';
import { condition, ruleInWords, smallColumns, subject, tokens } from './say';
import { commas, type Rule, type Sheet } from './sheet';

interface Draft {
  kind: PartKind;
  label: string;
  range: Range;
  children: Draft[];
}
const finish = (id: SymbolId, drafts: Draft[], around: Around) =>
  // `number` is what the other languages' parts go through too.
  number(drafts as Parameters<typeof number>[0], id, connections(around, id));

export function sheetParts(id: SymbolId, sheet: Sheet, lines: Lines, around: Around): Part[] {
  const range = (from: { start: number; end: number }) => lines.range(from.start, from.end);
  const own = around.symbols.find((box) => box.id === id);
  if (id.includes('#')) {
    const rules = sheet.rules.get(id) ?? [];
    return finish(
      id,
      rules.length === 1 && rules[0] ? opened(rules[0]) : rules.flatMap((rule) => said(rule)),
      around,
    );
  }
  const drafts = sheet.boxes.map((box): Draft => {
    const rules = sheet.rules.get(box.id) ?? [];
    const [first] = rules;
    const inside =
      rules.length === 1 && first ? opened(first, box.name) : rules.flatMap((rule) => said(rule, box.name));
    return {
      kind: kindOf(box.kind),
      label: titleOf(box.name, box.kind, rules, box.doc),
      range: box.range,
      children: inside,
    };
  });
  const loads = sheet.imports.map(({ path }) => baseName(path));
  const [from, to] = [sheet.imports[0], sheet.imports[sheet.imports.length - 1]];
  if (from && to)
    drafts.unshift({
      kind: 'input',
      label: `Load ${listed(loads)}`,
      range: range({ start: from.start, end: to.end }),
      children: [],
    });
  return finish(id, drafts, around);

  function titleOf(name: string, kind: string, rules: Rule[], doc: string | undefined): string {
    const [first] = rules;
    if (!first) return capital(words(name));
    if (doc && doc.length <= 80) return capital(doc.replace(/\.$/, ''));
    if (kind === 'function') return capital(words(name.replace(/^[.#]/, '')));
    if (kind === 'value') {
      const theme = /\[data-theme=["']?([-\w]+)|\.(dark|light)\b/.exec(first.head);
      return `${capital(tokens(first.declarations))} for ${theme ? `the ${words(theme[1] ?? theme[2] ?? '')} theme` : 'everything'}`;
    }
    if (/^@(-\w+-)?keyframes/.test(first.head))
      return `The motion "${words(name.replace(/^@keyframes\s+/, ''))}"`;
    if (first.head.startsWith('@font-face')) return 'The fonts';
    if (first.head.startsWith('@')) return condition(first.head);
    if (/^[.#%]/.test(name)) return capital(words(name.replace(/^[.#%]/, '')));
    return 'Elements everywhere';
  }

  /** What's in a rule that stands alone: what it does, then what's in it. */
  function opened(rule: Rule, name = own?.name ?? ''): Draft[] {
    if (/^@(-\w+-)?keyframes/.test(rule.head)) {
      return rule.children.map((step) => ({
        kind: 'step',
        label: `${moment(step.head)}: ${ruleInWords(step)}`,
        range: range(step),
        children: [],
      }));
    }
    if (rule.head.startsWith('@') && !/^@(mixin|function|include)/.test(rule.head))
      return rule.children.flatMap((child) => said(child, name));
    if (rule.head === '' || rule.declarations.every(({ name }) => /^(--|[$@])/.test(name))) {
      const all = rule.declarations.map(
        (one): Draft => ({
          kind: 'state',
          label: `${capital(words(one.name.replace(/^[-$@]+/, '')))} is ${one.value.replace(/\s+/g, ' ')}`,
          range: range(one),
          children: [],
        }),
      );
      return [...all, ...rule.children.flatMap((child) => said(child, name))];
    }
    const first = rule.declarations[0];
    const end = rule.declarations[rule.declarations.length - 1];
    const does: Draft[] =
      first && end
        ? [
            {
              kind: 'markup',
              label: capital(ruleInWords(rule, smallColumns(sheet, rule))),
              range: range({ start: first.start, end: end.end }),
              children: [],
            },
          ]
        : [];
    return [...does, ...rule.children.flatMap((child) => said(child, name))];
  }
  function said(rule: Rule, name = own?.name ?? ''): Draft[] {
    if (!rule.hasBlock) {
      const asked = /^@include\s+(?:[-\w]+\.)?([-\w]+)|^([.#][-\w]+)|^@extend\s+[.%]?([-\w]+)/.exec(
        rule.head,
      );
      const what = asked?.slice(1).find(Boolean);
      return what
        ? [
            {
              kind: 'step',
              label: `Look like ${words(what.replace(/^[.#]/, ''))}`,
              range: range(rule),
              children: [],
            },
          ]
        : [];
    }
    const children = rule.children.flatMap((child) => said(child, name));
    if (rule.head.startsWith('@')) {
      const direct = rule.declarations.length > 0 ? ruleInWords(rule) : '';
      const label = `${condition(rule.head)}${direct ? `: ${direct}` : ''}`;
      return [{ kind: 'choice', label, range: range(rule), children }];
    }
    const about = subject(rule, name);
    const does = ruleInWords(rule, smallColumns(sheet, rule));
    const [only] = children;
    if (!does && only && children.length === 1 && about) {
      const label = `${capital(about)}: ${only.label.charAt(0).toLowerCase()}${only.label.slice(1)}`;
      return [{ ...only, kind: 'markup', label, range: range(rule) }];
    }
    if (!does && children.length > 0) return children;
    const label = about
      ? `${capital(about)}${does ? `: ${does}` : ''}`
      : capital(does || (commas(rule.head)[0]?.text ?? rule.head));
    return [{ kind: 'markup', label, range: range(rule), children }];
  }
}
const kindOf = (kind: string): PartKind =>
  kind === 'value' ? 'state' : kind === 'function' ? 'member' : 'markup';
const moment = (head: string) =>
  /^(from|0%)$/.test(head)
    ? 'At the start'
    : /^(to|100%)$/.test(head)
      ? 'At the end'
      : `At ${head.replace(/\s+/g, ' ')}`;

/** What a page loads, what's on it, and what its own scripts do. */
export function pageParts(id: SymbolId, page: Page, lines: Lines, around: Around, find?: Element): Part[] {
  const usesIn = connections(around, id);
  if (find) return shown(id, find, lines, usesIn);
  const drafts: Draft[] = [];
  const loads = page.loads.filter(({ what }) => what === 'style' || what === 'script' || what === 'layout');
  const [first] = loads;
  if (first) {
    const names = [...new Set(loads.map(({ value }) => baseName(value.replace(/[?#].*$/, ''))))];
    // Scripts often stand at the very end, and a part around the whole page would say nothing.
    let near = first.end;
    for (const { end } of loads) if (lines.at(end).line - lines.at(near).line < 6) near = Math.max(near, end);
    drafts.push({
      kind: 'input',
      label: `Load ${listed(names, 4)}`,
      range: lines.range(first.start, near),
      children: [],
    });
  }
  const body = [...everyElement(page.root)].find(({ tag }) => tag.toLowerCase() === 'body') ?? page.root;
  const parts = shown(id, body, lines, usesIn);
  const start = drafts.length;
  const uses = [...new Set(loads.flatMap(({ start, end }) => usesIn(lines.range(start, end))))];
  const loaded = number(drafts as Parameters<typeof number>[0], id, () => uses);
  const moved = parts.map((part, index) => renamed(part, `${id}/part${start + index + 1}`));
  const boxes = around.symbols
    .filter((box) => !box.parentId && box.kind !== 'component')
    .map(
      (box, index): Part => ({
        id: `${id}/part${start + moved.length + index + 1}`,
        kind: 'member',
        label: box.doc && box.doc.length <= 80 ? box.doc.replace(/\.$/, '') : capital(words(box.name)),
        range: box.range,
        children: [],
        uses: [box.id, ...usesIn(box.range).filter((use) => use !== box.id)],
      }),
    );
  return [...loaded, ...moved, ...boxes];
}
const renamed = (part: Part, id: string): Part => ({
  ...part,
  id,
  children: part.children.map((child, index) => renamed(child, `${id}.${index + 1}`)),
});
const BIG = /^(header|nav|main|section|article|aside|footer|form|dialog|template)$/;
/** The big pieces by their names, and what's in each one the way a component is told. */
function shown(id: SymbolId, element: Element, lines: Lines, usesIn: (range: Range) => SymbolId[]): Part[] {
  const told = (one: Element) =>
    buildParts(
      id,
      {
        kind: 'component',
        name: '',
        params: null,
        body: [
          {
            s: 'return',
            what: {
              t: 'markup',
              root: {
                ...tagOf(one, (from, to) => lines.range(from, to)),
                name: '',
                text: undefined,
                label: undefined,
              },
            },
            range: lines.range(one.start, one.end),
            gap: true,
          },
        ],
      },
      usesIn,
    );
  const pieces = (at: Element): Element[] =>
    at.children.flatMap((child) => {
      const tag = child.tag.toLowerCase();
      if (/^(script|style|link|meta|title|head)$/.test(tag)) return [];
      if (tag === 'main' || (!BIG.test(tag) && holdsBig(child))) return pieces(child);
      return [child];
    });
  const all = pieces(element);
  if (!all.some(({ tag }) => BIG.test(tag.toLowerCase()))) {
    const parts = told(element);
    // One part that only says "Show the page" is no more than its children.
    return parts.length === 1 && parts[0]?.children.length
      ? parts[0].children.map((part, i) => renamed(part, `${id}/part${i + 1}`))
      : parts;
  }
  return all
    .filter((one) => BIG.test(one.tag.toLowerCase()) || wordsOf(one) || one.children.length > 0)
    .map((one, index): Part => {
      const own = `${id}/part${index + 1}`;
      const range = lines.range(one.start, one.end);
      const inner = told(one);
      const children = inner.length === 1 && inner[0]?.children.length ? inner[0].children : [];
      return {
        id: own,
        kind: 'markup',
        label: `Show ${nameFor(one)}`,
        range,
        children: children.map((part, i) => renamed(part, `${own}.${i + 1}`)),
        uses: usesIn(range),
      };
    });
}
const holdsBig = (element: Element): boolean =>
  element.children.some((child) => BIG.test(child.tag.toLowerCase()) || holdsBig(child));
const WORDS: Record<string, string> = {
  header: 'the header',
  nav: 'the navigation',
  footer: 'the footer',
  aside: 'a side panel',
  section: 'a section',
  article: 'an article',
  form: 'a form',
  dialog: 'a dialog',
  template: 'a template',
};
/** `the section "Our teas"`, from its heading, its label or its id. */
export function nameFor(element: Element): string {
  const tag = element.tag.toLowerCase();
  const said = attribute(element, 'aria-label') ?? titleIn(element);
  const id = attribute(element, 'id');
  const word = WORDS[tag] ?? (tag === 'div' ? 'a block' : tag);
  const the = word.replace(/^an? /, 'the ');
  if (said && !/[{}<>]/.test(said))
    return `${the} "${said.length > 40 ? `${said.slice(0, 37).trimEnd()}...` : said}"`;
  if (id && /^[\w-]+$/.test(id))
    return tag === 'div' || !WORDS[tag] ? `the ${words(id)}` : `${the} "${words(id)}"`;
  const text = !WORDS[tag] ? wordsOf(element) : '';
  return text ? `"${text.length > 40 ? `${text.slice(0, 37).trimEnd()}...` : text}"` : word;
}

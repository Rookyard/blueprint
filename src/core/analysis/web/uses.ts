/** What a script says about styles and about the page it runs in: classes it gives out, elements it takes hold of. */
import ts from 'typescript-api';
import type { SymbolId } from '../../../shared';
import type { Outline } from '../typescript/outline';
import { type SingleFile, singleOf } from '../typescript/single';
import { type ClassUse, classesIn, everyElement, readElements, styleKind } from './page';
import { readInside, type Sheet, type Span } from './sheet';

export type ScriptUse = Span & { from: SymbolId; name: string } & (
    | { t: 'class' }
    /** `css.card`, where `css` comes from this file. */
    | { t: 'own'; sheet: string }
    /** `#cart` or `.card`. */
    | { t: 'element' }
  );
export interface ScriptUses {
  uses: ScriptUse[];
  /** Stylesheets it imports, as written. */
  sheets: Array<Span & { path: string; from: SymbolId }>;
  /** What a Vue or Svelte file styles itself. */
  styles: Sheet[];
}

const STYLE = /\.(css|scss|sass|less|pcss|postcss)(\?[\w&=]+)?$/i;
const WORTH = /class|\.(css|scss|sass|less)\b|getElementById|querySelector|\$\(|closest\(|<style/i;
const CLASS_LIST = new Set(['add', 'remove', 'toggle', 'contains', 'replace']);
const JQUERY = new Set(['addClass', 'removeClass', 'toggleClass', 'hasClass']);
const FINDS = new Set(['querySelector', 'querySelectorAll', 'closest', 'matches', '$', 'jQuery']);
const CLASS_ATTRIBUTE = /^(class|className|classNames?|\w+ClassName)$/;
const PLAIN = /^-?[_a-zA-Z][-\w]*$/;

export function readUses(path: string, source: ts.SourceFile, outline: Outline): ScriptUses {
  const found: ScriptUses = { uses: [], sheets: [], styles: [] };
  const single = singleOf(source);
  const text = single?.text ?? source.text;
  if (!WORTH.test(text)) return found;
  const { boxes } = outline;
  const top = boxes.get(source)?.id ?? path;
  /** Names of imported stylesheets. */
  const sheets = new Map<string, string>();
  const isReal = (node: ts.Node) => !single || node.getStart(source) < single.length;

  const classes = (from: SymbolId, value: string, at: number) => {
    for (const { name, start, end } of classesIn(value, at)) {
      if (/^[^\s"'<>{}()]+$/.test(name)) found.uses.push({ t: 'class', name, start, end, from });
    }
  };
  /** Text in quotes. What's glued to a value, as in `card-${size}`, is only half a name. */
  const literal = (from: SymbolId, node: ts.Node, into: typeof classes) => {
    const start = node.getStart(source);
    if (ts.isStringLiteralLike(node))
      return into(from, source.text.slice(start + 1, node.end - 1), start + 1);
    if (!ts.isTemplateExpression(node)) return;
    into(from, source.text.slice(start + 1, node.end - 1), start + 1);
  };
  /** `clsx('card', open && 'open', { wide: isWide })`, and any other way to put names together. */
  const given = (from: SymbolId, node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      literal(from, node, classes);
      if (ts.isTemplateExpression(node)) for (const part of node.templateSpans) given(from, part.expression);
      return;
    }
    if (ts.isBinaryExpression(node)) {
      // `size === 'big' && 'card'` compares with the first one and gives the second.
      const { kind } = node.operatorToken;
      if (
        kind !== ts.SyntaxKind.AmpersandAmpersandToken &&
        kind !== ts.SyntaxKind.BarBarToken &&
        kind !== ts.SyntaxKind.QuestionQuestionToken &&
        kind !== ts.SyntaxKind.PlusToken
      )
        return;
      if (kind !== ts.SyntaxKind.AmpersandAmpersandToken) given(from, node.left);
      given(from, node.right);
      return;
    }
    if (ts.isConditionalExpression(node)) {
      given(from, node.whenTrue);
      given(from, node.whenFalse);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const { name } of node.properties) {
        if (name && (ts.isStringLiteralLike(name) || ts.isIdentifier(name))) {
          const start = name.getStart(source) + (ts.isIdentifier(name) ? 0 : 1);
          classes(from, name.text, start);
        }
      }
      return;
    }
    if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) return;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return;
    if (ts.isCallExpression(node)) {
      for (const argument of node.arguments) given(from, argument);
      if (ts.isPropertyAccessExpression(node.expression)) given(from, node.expression.expression);
      return;
    }
    ts.forEachChild(node, (child) => given(from, child));
  };
  const element = (from: SymbolId, node: ts.Expression | undefined, isId: boolean) => {
    if (!node || !ts.isStringLiteralLike(node)) return;
    const start = node.getStart(source) + 1;
    if (isId) {
      if (PLAIN.test(node.text))
        found.uses.push({ t: 'element', name: `#${node.text}`, start, end: node.end - 1, from });
      return;
    }
    const id = /#(-?[_a-zA-Z][-\w]*)/.exec(node.text);
    const last = /(?:^|[\s>+~])[a-z\d]*\.(-?[_a-zA-Z][-\w]*)[^\s>+~]*$/i.exec(node.text);
    const name = id ? id[0] : last ? `.${last[1]}` : undefined;
    if (!name) return;
    const at = start + node.text.lastIndexOf(name);
    found.uses.push({ t: 'element', name, start: at, end: at + name.length, from });
  };

  const walk = (node: ts.Node, owner: SymbolId): void => {
    const from = boxes.get(node)?.id ?? owner;
    if (ts.isImportDeclaration(node)) {
      const { moduleSpecifier: spec, importClause } = node;
      if (!ts.isStringLiteral(spec) || !STYLE.test(spec.text)) return;
      const names = [importClause?.name, importClause?.namedBindings].flatMap((name) =>
        name && ts.isNamespaceImport(name) ? [name.name] : name && ts.isIdentifier(name) ? [name] : [],
      );
      const start = spec.getStart(source) + 1;
      for (const name of names) sheets.set(name.text, spec.text);
      found.sheets.push({ path: spec.text, start, end: spec.end - 1, from: top });
      return;
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && CLASS_ATTRIBUTE.test(node.name.text)) {
      if (node.initializer) given(from, node.initializer);
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const sheet = sheets.get(node.expression.text);
      if (sheet)
        found.uses.push({
          t: 'own',
          sheet,
          name: node.name.text,
          start: node.name.getStart(source),
          end: node.name.end,
          from,
        });
    } else if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const sheet = sheets.get(node.expression.text);
      const { argumentExpression: name } = node;
      if (sheet && ts.isStringLiteralLike(name))
        found.uses.push({
          t: 'own',
          sheet,
          name: name.text,
          start: name.getStart(source) + 1,
          end: name.end - 1,
          from,
        });
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isIdentifier(callee)
          ? callee.text
          : '';
      const [first, second] = node.arguments;
      const of = ts.isPropertyAccessExpression(callee) ? callee.expression : undefined;
      if (name === 'getElementById') element(from, first, true);
      else if (FINDS.has(name)) element(from, first, false);
      else if (
        CLASS_LIST.has(name) &&
        of &&
        ts.isPropertyAccessExpression(of) &&
        of.name.text === 'classList'
      ) {
        for (const argument of node.arguments) given(from, argument);
      } else if (JQUERY.has(name) && first) given(from, first);
      else if (
        name === 'setAttribute' &&
        first &&
        second &&
        ts.isStringLiteralLike(first) &&
        first.text === 'class'
      )
        given(from, second);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === 'className'
    ) {
      given(from, node.right);
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      // `<li class="tea">` in text that becomes part of the page.
      const start = node.getStart(source);
      const written = source.text.slice(start, node.end);
      for (const match of written.matchAll(/<[a-z][^<>]*?\sclass=(["'])([^"']*)\1/g))
        classes(from, match[2] ?? '', start + match.index + match[0].length - 1 - (match[2]?.length ?? 0));
    }
    ts.forEachChild(node, (child) => walk(child, from));
  };
  ts.forEachChild(source, (node) => {
    if (isReal(node)) walk(node, top);
  });
  if (single && !single.isPage) markup(path, single, top, found);
  return found;
}

/** The markup and the styles of a Vue or Svelte file. */
function markup(path: string, { text }: SingleFile, from: SymbolId, found: ScriptUses) {
  const put = ({ name, start, end }: ClassUse) => {
    if (name) found.uses.push({ t: 'class', name, start, end, from });
  };
  for (const element of everyElement(readElements(text).root)) {
    if (element.tag === 'style') {
      const close = text.lastIndexOf('</', element.end - 1);
      const src = element.attributes.find((a) => a.name === 'src');
      if (src) found.sheets.push({ path: src.value, start: src.at, end: src.at + src.value.length, from });
      found.styles.push(
        readInside(path, text, element.opened, Math.max(close, element.opened), styleKind(element)),
      );
      continue;
    }
    if (element.tag === 'script') continue;
    for (const { name, value, at, start } of element.attributes) {
      if (/^class:[-\w]+$/.test(name))
        put({ name: name.slice(6), start: start + 6, end: start + name.length });
      if (name === 'class' && !value.startsWith('{')) {
        // `card {open ? 'open' : ''}` in Svelte holds code between the names.
        const plain = value.replace(/\{[^}]*\}/g, (m) => '{'.repeat(m.length));
        for (const match of plain.matchAll(/(?<![^\s])[^\s{]+(?![^\s])/g))
          put({ name: match[0], start: at + match.index, end: at + match.index + match[0].length });
        for (const match of value.matchAll(/\{[^}]*\}/g)) quoted(match[0], at + match.index).forEach(put);
      } else if (name === 'class' || /^(:|v-bind:)class$/.test(name)) quoted(value, at).forEach(put);
    }
  }
}
/** Names in `['card', { open: isOpen }, wide ? 'wide' : '']`. */
function quoted(code: string, at: number): ClassUse[] {
  const names = [...code.matchAll(/(?<![=!]\s?)(["'`])([^"'`$]*)\1(?!\s*[=!]==?)/g)].flatMap((match) =>
    classesIn(match[2] ?? '', at + match.index + 1),
  );
  const keys = [...code.matchAll(/[{,]\s*([a-zA-Z_][-\w]*)\s*:(?!:)/g)].map((match) => {
    const start = at + match.index + match[0].indexOf(match[1]!);
    return { name: match[1]!, start, end: start + match[1]!.length };
  });
  return [...names, ...keys];
}

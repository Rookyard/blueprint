/**
 * v0: reads one TypeScript or JavaScript file by its syntax alone.
 * Owned by the `analysis` area, which replaces this with a type-aware reader.
 */
import ts from 'typescript-api';
import type { Param, Position, Range, SymbolKind, SymbolNode, WireKind } from '../../shared';
import { symbolId } from '../../shared';

export interface RawUse {
  from: string;
  name: string;
  kind: WireKind;
  site: Range;
}
export interface ParsedFile {
  symbols: SymbolNode[];
  uses: RawUse[];
  imports: Array<{ local: string; imported: string; source: string }>;
  lines: number;
  problem?: string;
}

const hash = (text: string) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

export function parseTypeScript(path: string, text: string): ParsedFile {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    /\.(tsx|jsx)$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const symbols: SymbolNode[] = [];
  const uses: RawUse[] = [];
  const imports: ParsedFile['imports'] = [];
  const at = (pos: number): Position => {
    const p = source.getLineAndCharacterOfPosition(pos);
    return { line: p.line + 1, column: p.character };
  };
  const rangeOf = (node: ts.Node): Range => ({ start: at(node.getStart(source)), end: at(node.end) });
  const seen = new Map<string, number>();

  const add = (
    node: ts.Node,
    nameNode: ts.Node,
    name: string,
    kind: SymbolKind,
    parent: SymbolNode | undefined,
    fn?: ts.SignatureDeclaration,
    exported = false,
  ): SymbolNode => {
    const qualified = parent ? `${parent.id.split('#')[1]}.${name}` : name;
    const count = (seen.get(qualified) ?? 0) + 1;
    seen.set(qualified, count);
    const params: Param[] = (fn?.parameters ?? []).map((p) => ({
      name: p.name.getText(source),
      type: p.type?.getText(source),
      optional: Boolean(p.questionToken || p.initializer),
    }));
    const returns = fn?.type?.getText(source);
    const range = rangeOf(node);
    const docs = ts.getJSDocCommentsAndTags(node);
    const comment = docs.find(ts.isJSDoc)?.comment;
    const doc = typeof comment === 'string' ? comment.split('\n')[0] : undefined;
    const symbol: SymbolNode = {
      id: symbolId(path, count > 1 ? `${qualified}~${count}` : qualified),
      name,
      kind,
      path,
      range,
      nameRange: rangeOf(nameNode),
      params,
      returns,
      signature: fn
        ? `${name}(${params.map((p) => (p.type ? `${p.name}: ${p.type}` : p.name)).join(', ')})${returns ? `: ${returns}` : ''}`
        : name,
      doc,
      exported,
      async: Boolean(
        fn &&
          ts.canHaveModifiers(fn) &&
          ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
      ),
      lines: range.end.line - range.start.line + 1,
      parentId: parent?.id,
      bodyHash: hash(node.getText(source).replace(/\s+/g, ' ')),
    };
    symbols.push(symbol);
    return symbol;
  };

  const kindFor = (name: string, node: ts.Node): SymbolKind => {
    if (/^use[A-Z]/.test(name)) return 'hook';
    if (/^[A-Z]/.test(name) && containsJsx(node)) return 'component';
    return 'function';
  };
  const containsJsx = (node: ts.Node): boolean => {
    let found = false;
    const look = (n: ts.Node) => {
      if (found) return;
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) found = true;
      else ts.forEachChild(n, look);
    };
    look(node);
    return found;
  };
  const isExported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    Boolean(ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

  const visit = (node: ts.Node, owner: SymbolNode | undefined): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (clause?.name) imports.push({ local: clause.name.text, imported: 'default', source: from });
      const named = clause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const e of named.elements) {
          imports.push({ local: e.name.text, imported: (e.propertyName ?? e.name).text, source: from });
        }
      } else if (named) {
        imports.push({ local: named.name.text, imported: '*', source: from });
      }
      if (!clause) imports.push({ local: '', imported: '', source: from });
      return;
    }
    let next = owner;
    if (ts.isFunctionDeclaration(node) && node.name) {
      next = add(
        node,
        node.name,
        node.name.text,
        kindFor(node.name.text, node),
        owner,
        node,
        isExported(node),
      );
    } else if (ts.isClassDeclaration(node) && node.name) {
      next = add(node, node.name, node.name.text, 'class', owner, undefined, isExported(node));
    } else if (ts.isMethodDeclaration(node) && owner?.kind === 'class') {
      next = add(node, node.name, node.name.getText(source), 'method', owner, node);
    } else if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const init = d.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          const symbol = add(
            node,
            d.name,
            d.name.text,
            kindFor(d.name.text, init),
            owner,
            init,
            isExported(node),
          );
          ts.forEachChild(init, (child) => visit(child, symbol));
        } else {
          if (!owner) add(node, d.name, d.name.text, 'value', owner, undefined, isExported(node));
          if (init) visit(init, owner);
        }
      }
      return;
    } else if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && !owner) {
      add(node, node.name, node.name.text, 'type', owner, undefined, isExported(node));
      return;
    }
    const from = owner?.id ?? path;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      uses.push({ from, name: node.expression.text, kind: 'calls', site: rangeOf(node) });
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      uses.push({ from, name: node.expression.text, kind: 'creates', site: rangeOf(node) });
    } else if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      /^[A-Z]/.test(node.tagName.getText(source))
    ) {
      uses.push({ from, name: node.tagName.getText(source), kind: 'renders', site: rangeOf(node) });
    } else if (ts.isIdentifier(node) && node.parent && !ts.isDeclarationStatement(node.parent)) {
      const p = node.parent;
      const isPassed =
        (ts.isCallExpression(p) && p.arguments.includes(node)) ||
        (ts.isJsxExpression(p) && p.expression === node);
      if (isPassed) uses.push({ from, name: node.text, kind: 'uses', site: rangeOf(node) });
    }
    ts.forEachChild(node, (child) => visit(child, next));
  };
  ts.forEachChild(source, (child) => visit(child, undefined));
  return { symbols, uses, imports, lines: source.getLineStarts().length };
}

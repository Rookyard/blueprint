/** Follows every call, tag, `new` and mention in a file to the box it leads to. */
import ts from 'typescript-api';
import type { ProjectPath, Range, SymbolId, SymbolNode, WireKind } from '../../../shared';
import type { FileLinks } from '../links';
import type { Outline } from './outline';
import type { ScriptProject } from './project';
import { realPlace, SHOWS, type SingleFile, singleOf } from './single';
import { bare, isModuleExports, requiredFile, staticName } from './syntax';

interface Found {
  boxes: SymbolNode[];
  /** Members of interfaces and object types: who makes them real is looked up across the project. */
  members: string[];
  /** Declared somewhere in this project, so it's worth asking the types about it. */
  inProject: boolean;
}
const nothing = (): Found => ({ boxes: [], members: [], inProject: false });
/** All of these, in an order that doesn't depend on what was looked at first. */
function joined(all: Found[]): Found {
  const boxes = new Map(all.flatMap((found) => found.boxes.map((box) => [box.id, box])));
  return {
    boxes: [...boxes.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, 4),
    members: [...new Set(all.flatMap((found) => found.members))].sort(),
    inProject: all.some((found) => found.inProject),
  };
}

export function readLinks(project: ScriptProject, path: ProjectPath): FileLinks {
  const file = project.files.get(path);
  if (!file) return { wires: [], through: [], gives: [] };
  return new Linker(project, project.checker(), path, file.source, file.outline).read();
}

class Linker {
  private links: FileLinks = { wires: [], through: [], gives: [] };
  private single: SingleFile | undefined;

  constructor(
    private project: ScriptProject,
    private checker: ts.TypeChecker,
    private path: ProjectPath,
    private source: ts.SourceFile,
    private outline: Outline,
  ) {
    this.single = singleOf(source);
  }

  read(): FileLinks {
    const start = this.outline.boxes.get(this.source)?.id ?? this.path;
    ts.forEachChild(this.source, (node) => this.walk(node, start));
    const { twins } = this.outline;
    if (twins.size > 0) {
      for (const wire of [...this.links.wires]) {
        for (const twin of twins.get(wire.from) ?? []) {
          if (twin !== wire.to) this.links.wires.push({ ...wire, from: twin });
        }
      }
    }
    return this.links;
  }

  private range(node: ts.Node, end: ts.Node = node): Range {
    const at = (offset: number) => {
      const p = this.source.getLineAndCharacterOfPosition(
        this.single ? realPlace(this.single, offset) : offset,
      );
      return { line: p.line + 1, column: p.character };
    };
    return { start: at(node.getStart(this.source)), end: at(end.end) };
  }

  private add(from: SymbolId, found: Found, kind: WireKind, site: Range): boolean {
    let any = false;
    for (const box of found.boxes) {
      if (box.kind === 'type' && kind !== 'extends' && !this.isEnum(box)) continue;
      any = true;
      if (box.id === from) continue;
      this.links.wires.push({ from, to: box.id, kind, site, sure: true });
    }
    if (!any && (kind === 'calls' || kind === 'uses')) {
      for (const member of found.members) this.links.through.push({ from, member, kind, site });
    }
    return any;
  }
  private isEnum(box: SymbolNode) {
    return box.signature.startsWith('enum ');
  }

  // Walking

  private walk(node: ts.Node, owner: SymbolId): unknown {
    const box = this.outline.boxes.get(node);
    const from = box ? box.id : owner;
    switch (node.kind) {
      case ts.SyntaxKind.ImportDeclaration:
      case ts.SyntaxKind.ImportEqualsDeclaration:
      case ts.SyntaxKind.ExportDeclaration:
      case ts.SyntaxKind.TypeAliasDeclaration:
      case ts.SyntaxKind.TypeParameter:
      case ts.SyntaxKind.JsxClosingElement:
        return;
      default:
    }
    if (ts.isHeritageClause(node)) return this.heritage(node, from);
    if (ts.isInterfaceDeclaration(node)) {
      for (const clause of node.heritageClauses ?? []) this.heritage(clause, from);
      return;
    }
    if (ts.isTypeNode(node)) return;
    if (ts.isClassLike(node)) this.implemented(node);
    if (ts.isExportAssignment(node) && !box) return this.handedOut(node.expression, from);

    if (ts.isCallExpression(node)) return this.call(node, from);
    if (ts.isNewExpression(node)) {
      const callee = bare(node.expression);
      const linked = this.add(from, this.follow(callee), 'creates', this.range(node, node.expression));
      if (!linked || !ts.isIdentifier(callee)) this.around(callee, from, linked);
      for (const argument of node.arguments ?? []) this.walk(argument, from);
      return;
    }
    if (ts.isTaggedTemplateExpression(node)) {
      const tag = bare(node.tag);
      const linked = this.add(from, this.follow(tag), 'calls', this.range(node.tag));
      this.around(tag, from, linked);
      this.walk(node.template, from);
      return;
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const { tagName } = node;
      const isOwn = !ts.isIdentifier(tagName) || /^[^a-z]/.test(tagName.text);
      if (isOwn && !ts.isJsxNamespacedName(tagName)) {
        this.add(from, this.follow(tagName as ts.Expression), 'renders', this.range(tagName));
      }
      for (const attribute of node.attributes.properties) this.walk(attribute, from);
      return;
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const linked = this.add(from, this.follow(node), 'uses', this.range(node));
      this.around(node, from, linked);
      return;
    }
    if (ts.isShorthandPropertyAssignment(node)) {
      const symbol = this.checker.getShorthandAssignmentValueSymbol(node);
      const found = symbol ? this.fromSymbol(symbol) : this.givenTo(node.name.text);
      this.add(from, found, 'uses', this.range(node.name));
      return;
    }
    if (ts.isObjectLiteralExpression(node)) this.fulfills(node);
    if (ts.isIdentifier(node)) {
      if (this.isMention(node)) this.add(from, this.follow(node), 'uses', this.range(node));
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (box || this.outline.boxes.has(node.parent) || this.isExportTarget(node.left))
    ) {
      // `Tea.prototype.pour = function () {}` makes something, it doesn't use it.
      if (box || this.outline.boxes.has(node.parent)) this.walk(node.right, from);
      else this.handedOut(node.right, from);
      return;
    }
    ts.forEachChild(node, (child) => this.walk(child, from));
  }
  /** `export default { a, b }` and `module.exports = a`: handing something out isn't using it. */
  private handedOut(expression: ts.Expression, from: SymbolId): unknown {
    const node = bare(expression);
    if (ts.isIdentifier(node)) return;
    if (!ts.isObjectLiteralExpression(node)) return this.walk(node, from);
    for (const property of node.properties) {
      if (ts.isShorthandPropertyAssignment(property)) continue;
      if (ts.isPropertyAssignment(property)) this.handedOut(property.initializer, from);
      else if (!ts.isSpreadAssignment(property)) this.walk(property, from);
    }
  }
  private isExportTarget(node: ts.Expression): boolean {
    return isModuleExports(node) || (ts.isPropertyAccessExpression(node) && isModuleExports(node.expression));
  }

  private call(node: ts.CallExpression, from: SymbolId) {
    const callee = bare(node.expression);
    const [first] = node.arguments;
    if (callee.kind === ts.SyntaxKind.ImportKeyword && first) {
      this.wholeModule(first, from);
      return;
    }
    if (ts.isIdentifier(callee) && callee.text === 'require' && first && ts.isStringLiteralLike(first)) {
      // `app.use('/cart', require('./cart'))` uses the cart. `const cart = require('./cart')` only names it.
      const { parent } = node;
      const isNamed = ts.isVariableDeclaration(parent) || ts.isPropertyAccessExpression(parent);
      const isUsed = ts.isCallExpression(parent) && parent.expression !== node;
      if (!isNamed && isUsed) this.add(from, this.mainOf(first), 'uses', this.range(node));
      return;
    }
    if (this.single && first && ts.isIdentifier(callee) && callee.text === SHOWS) {
      this.add(from, this.follow(first), 'renders', this.range(first));
      return;
    }
    const site = this.range(node.expression);
    if (callee.kind === ts.SyntaxKind.SuperKeyword) {
      const { extended, base } = this.superOf(callee);
      this.add(from, base ?? extended, 'calls', site);
    } else {
      const found = this.follow(callee);
      let linked = this.add(from, found, 'calls', site);
      if (!linked && found.members.length === 0 && this.worthAsking(callee, found)) {
        linked = this.add(from, this.bySignature(node, from), 'calls', site);
      }
      this.around(callee, from, linked);
    }
    for (const argument of node.arguments) this.walk(argument, from);
  }

  /** The part before the last name: `shop.cart` in `shop.cart.add()`. */
  private around(callee: ts.Expression, from: SymbolId, linked: boolean) {
    if (ts.isIdentifier(callee)) return;
    if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
      if (ts.isElementAccessExpression(callee)) this.walk(callee.argumentExpression, from);
      const object = bare(callee.expression);
      // `api.get()` already says it uses `api`.
      if (linked && ts.isIdentifier(object)) return;
      if (linked && ts.isPropertyAccessExpression(object) && object.name.text === 'prototype') return;
      this.walk(object, from);
      return;
    }
    if (callee.kind === ts.SyntaxKind.SuperKeyword || callee.kind === ts.SyntaxKind.ThisKeyword) return;
    this.walk(callee, from);
  }

  /** Is this name used as a value here, and not being declared or used as a label? */
  private isMention(node: ts.Identifier): boolean {
    const { parent } = node;
    if (!parent) return false;
    if ((parent as { name?: ts.Node }).name === node) {
      return ts.isPropertyAccessExpression(parent) ? false : ts.isExportAssignment(parent);
    }
    if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
    if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
    return !(ts.isMetaProperty(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent));
  }

  // Following names

  private boxOf(declaration: ts.Node): SymbolNode | undefined {
    const source = declaration.getSourceFile();
    const path = source === this.source ? this.path : this.project.toProject(source.fileName);
    if (path === undefined) return undefined;
    const outline = path === this.path ? this.outline : this.project.files.get(path)?.outline;
    const { parent } = declaration;
    return (
      outline?.boxes.get(declaration) ??
      // `module.exports = class {}` is the box, whichever part of it the types name.
      (parent &&
      ts.isBinaryExpression(parent) &&
      (parent.left === declaration || ts.isClassExpression(declaration))
        ? outline?.boxes.get(parent)
        : undefined)
    );
  }

  private follow(node: ts.Expression | ts.JsxTagNameExpression, depth = 0): Found {
    if (ts.isIdentifier(node)) {
      const symbol = this.checker.getSymbolAtLocation(node);
      if (symbol) return this.fromSymbol(symbol, depth);
      const own = this.inComponent(node.text);
      return own.inProject ? own : this.givenTo(node.text);
    }
    if (ts.isPropertyAccessExpression(node)) {
      const symbol = this.checker.getSymbolAtLocation(node.name);
      const isOwn = node.expression.kind === ts.SyntaxKind.ThisKeyword;
      return !symbol && isOwn ? this.inComponent(node.name.text) : this.fromSymbol(symbol, depth);
    }
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      return this.fromSymbol(this.checker.getSymbolAtLocation(node.argumentExpression), depth);
    }
    return nothing();
  }

  /** In a Vue file, `choose` in the markup and `this.choose` mean the component's own method. */
  private inComponent(name: string): Found {
    if (!this.single) return nothing();
    // Not `watch`, whose functions are called after the value they look at.
    const boxes = this.outline.symbols.filter((s) =>
      [`${s.parentId}.methods.${name}`, `${s.parentId}.computed.${name}`].includes(s.id),
    );
    return boxes.length === 1 ? { boxes, members: [], inProject: true } : nothing();
  }

  /** A name nobody declared or imported, in a project whose framework does that by itself. */
  private givenTo(name: string): Found {
    const boxes = this.project.given.find(this.path, name);
    return boxes.length > 0 ? { boxes, members: [], inProject: true } : nothing();
  }

  private fromSymbol(input: ts.Symbol | undefined, depth = 0): Found {
    const found = nothing();
    if (!input || depth > 8) return found;
    const symbol = input.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(input) : input;
    const include = (more: Found) => {
      for (const box of more.boxes) if (!found.boxes.includes(box)) found.boxes.push(box);
      for (const member of more.members) if (!found.members.includes(member)) found.members.push(member);
      found.inProject ||= more.inProject;
    };
    for (const declaration of (symbol.declarations ?? []).slice(0, 8)) {
      if (this.project.toProject(declaration.getSourceFile().fileName) !== undefined) found.inProject = true;
      const box = this.boxOf(declaration);
      if (box) {
        if (!found.boxes.includes(box)) found.boxes.push(box);
        continue;
      }
      if (ts.isShorthandPropertyAssignment(declaration)) {
        include(this.fromSymbol(this.checker.getShorthandAssignmentValueSymbol(declaration), depth + 1));
      } else if (ts.isPropertyAssignment(declaration)) {
        include(this.followValue(declaration.initializer, depth + 1));
      } else if (ts.isExportAssignment(declaration)) {
        include(this.followValue(declaration.expression, depth + 1));
      } else if (ts.isBindingElement(declaration)) {
        include(this.fromSymbol(this.boundProperty(declaration), depth + 1));
      } else if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
        include(this.followValue(declaration.initializer, depth + 1));
      } else if (ts.isPropertyDeclaration(declaration) && declaration.initializer) {
        include(this.followValue(declaration.initializer, depth + 1));
      } else if (ts.isMethodSignature(declaration) || ts.isPropertySignature(declaration)) {
        const key = this.memberKey(declaration);
        if (key && !found.members.includes(key)) found.members.push(key);
      } else if (ts.isBinaryExpression(declaration)) {
        include(this.followValue(declaration.right, depth + 1));
      } else if (ts.isPropertyAccessExpression(declaration) && ts.isBinaryExpression(declaration.parent)) {
        if (declaration.parent.left === declaration) {
          include(this.followValue(declaration.parent.right, depth + 1));
        }
      }
    }
    return this.sort(found);
  }
  /** `const add = cart.add` leads on to `cart.add`. Anything that has to run first doesn't. */
  private followValue(input: ts.Expression, depth: number): Found {
    const node = bare(input);
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) return this.follow(node, depth);
    const file = requiredFile(node);
    return file ? this.mainOf(file, depth) : nothing();
  }
  /** What a file hands out as a whole: its default export, or what `module.exports` was set to. */
  private mainOf(spec: ts.StringLiteralLike, depth = 0): Found {
    const resolved = this.project.resolver.resolve(this.path, spec.text);
    const file = resolved.kind === 'project' ? this.project.files.get(resolved.path) : undefined;
    // The checker only answers for files with `import` in them. The others have a symbol all the same.
    const module =
      file &&
      (this.checker.getSymbolAtLocation(file.source) ?? (file.source as { symbol?: ts.Symbol }).symbol);
    if (!module) return nothing();
    const main =
      module.exports?.get('export=' as ts.__String) ??
      this.checker.getExportsOfModule(module).find((s) => s.escapedName === 'default');
    return this.fromSymbol(main, depth);
  }
  /** The property that `{ add }` picks out of what it takes apart. */
  private boundProperty(element: ts.BindingElement): ts.Symbol | undefined {
    if (!ts.isObjectBindingPattern(element.parent) || element.dotDotDotToken) return undefined;
    const name = staticName(element.propertyName ?? element.name);
    if (name === undefined) return undefined;
    return this.checker.getTypeAtLocation(element.parent).getProperty(name);
  }

  /** One name can have several declarations: keep the ones that mean something here. */
  private sort(found: Found): Found {
    if (found.boxes.length > 1) {
      const real = found.boxes.filter((box) => box.kind !== 'type');
      if (real.length > 0) found.boxes = real;
      // Old scripts without imports may each have their own `init`.
      const here = found.boxes.filter((box) => box.path === this.path);
      if (here.length > 0) found.boxes = here;
      found.boxes = found.boxes.slice(0, 4);
    }
    return found;
  }

  /** `src/timer.ts#Countdown.start` for a member of a named type in this project. */
  private memberKey(declaration: ts.Declaration): string | undefined {
    const names: string[] = [];
    let at: ts.Node = declaration;
    while (at && !ts.isSourceFile(at)) {
      if (
        ts.isMethodSignature(at) ||
        ts.isPropertySignature(at) ||
        ts.isInterfaceDeclaration(at) ||
        ts.isTypeAliasDeclaration(at) ||
        ts.isModuleDeclaration(at)
      ) {
        const name = staticName(at.name);
        if (name === undefined) return undefined;
        names.unshift(name);
        if (ts.isInterfaceDeclaration(at) || ts.isTypeAliasDeclaration(at)) {
          const path = this.project.toProject(at.getSourceFile().fileName);
          return path === undefined ? undefined : `${path}#${names.join('.')}`;
        }
      } else if (ts.isParameter(at) || ts.isFunctionLike(at)) return undefined;
      at = at.parent;
    }
    return undefined;
  }

  private worthAsking(callee: ts.Expression, found: Found): boolean {
    if (found.inProject) return true;
    return !ts.isIdentifier(callee) && !ts.isPropertyAccessExpression(callee);
  }
  /** What the types say is behind a call that no name leads to: `const { reset } = useTimer()`. */
  private bySignature(node: ts.CallExpression, from: SymbolId): Found {
    const choices = this.choices(node.expression);
    if (choices.length > 1) return joined(choices.map((choice) => this.follow(choice)));
    const type = this.checker.getTypeAtLocation(node.expression);
    if (!type.isUnion()) {
      return this.byDeclaration(this.checker.getResolvedSignature(node)?.declaration, from);
    }
    // `readers[language](text)` can be any of them, and the compiler would only name one.
    const all = type.types.map((one) => one.getCallSignatures()[0]?.declaration);
    return joined(all.map((declaration) => this.byDeclaration(declaration, from)));
  }
  /** `a` and `b` in `(isOld ? a : b)()`, also when that was given a name first. */
  private choices(input: ts.Expression, depth = 0): ts.Expression[] {
    const node = bare(input);
    if (depth > 4) return [node];
    const go = (inner: ts.Expression) => this.choices(inner, depth + 1);
    if (ts.isConditionalExpression(node)) return [...go(node.whenTrue), ...go(node.whenFalse)];
    if (ts.isBinaryExpression(node) && /^(\|\||\?\?)$/.test(node.operatorToken.getText())) {
      return [...go(node.left), ...go(node.right)];
    }
    if (ts.isIdentifier(node)) {
      const declaration = this.checker.getSymbolAtLocation(node)?.valueDeclaration;
      const isLocal = declaration && ts.isVariableDeclaration(declaration) && !this.boxOf(declaration);
      if (isLocal && declaration.initializer) return go(declaration.initializer);
    }
    return [node];
  }
  private byDeclaration(declaration: ts.Signature['declaration'], from: SymbolId): Found {
    if (!declaration || ts.isJSDocSignature(declaration)) return nothing();
    if (this.project.toProject(declaration.getSourceFile().fileName) === undefined) return nothing();
    const direct = this.boxOf(declaration);
    if (direct) return { boxes: [direct], members: [], inProject: true };
    if (ts.isMethodSignature(declaration)) {
      const key = this.memberKey(declaration);
      return { boxes: [], members: key ? [key] : [], inProject: true };
    }
    if (ts.isFunctionTypeNode(declaration)) {
      const holder = declaration.parent;
      const key = holder && ts.isPropertySignature(holder) ? this.memberKey(holder) : undefined;
      return { boxes: [], members: key ? [key] : [], inProject: true };
    }
    if (!ts.isArrowFunction(declaration) && !ts.isFunctionExpression(declaration)) return nothing();
    // A function made inside another: `const save = makeSaver(); save()` runs code of makeSaver.
    for (let at: ts.Node = declaration; at && !ts.isSourceFile(at); at = at.parent) {
      const box = this.boxOf(at);
      if (box) return box.id === from ? nothing() : { boxes: [box], members: [], inProject: true };
    }
    return nothing();
  }

  /** `import('./Page')`: the thing it's for is the default export, or all there is. */
  private wholeModule(spec: ts.Expression, from: SymbolId): unknown {
    if (!ts.isStringLiteralLike(spec)) return this.walk(spec, from);
    this.add(from, this.mainOf(spec), 'uses', this.range(spec));
  }

  // Classes and types

  private heritage(clause: ts.HeritageClause, from: SymbolId) {
    for (const type of clause.types) {
      const base = bare(type.expression);
      if (ts.isIdentifier(base) || ts.isPropertyAccessExpression(base)) {
        this.add(from, this.follow(base), 'extends', this.range(base));
      } else this.walk(base, from);
    }
  }
  private superOf(node: ts.Node): { extended: Found; base?: Found } {
    let at: ts.Node = node;
    while (at && !ts.isClassLike(at)) at = at.parent;
    const clause = at?.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword);
    const expression = clause?.types[0]?.expression;
    if (!expression) return { extended: nothing() };
    const extended = this.follow(expression);
    const parent = extended.boxes[0];
    const outline = parent && this.project.files.get(parent.path)?.outline;
    const made = outline?.symbols.find((s) => s.parentId === parent?.id && s.name === 'constructor');
    return { extended, base: made ? { boxes: [made], members: [], inProject: true } : undefined };
  }
  /** `class Kettle implements Timer`: Kettle's methods are what Timer's members really do. */
  private implemented(node: ts.ClassLikeDeclaration) {
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
      for (const written of clause.types) {
        const type = this.checker.getTypeAtLocation(written);
        for (const member of node.members) {
          const box = this.outline.boxes.get(member);
          const name = staticName(member.name);
          if (box && name !== undefined) this.give(type.getProperty(name), [box]);
        }
      }
    }
  }
  /** An object made to fit a named type: its functions are what the type's members really do. */
  private fulfills(node: ts.ObjectLiteralExpression) {
    let type: ts.Type | undefined;
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) continue;
      const name = staticName(property.name);
      if (name === undefined) continue;
      const own = this.outline.boxes.get(property);
      let boxes = own ? [own] : [];
      if (!own && ts.isShorthandPropertyAssignment(property)) {
        boxes = this.fromSymbol(this.checker.getShorthandAssignmentValueSymbol(property)).boxes;
      } else if (!own && ts.isPropertyAssignment(property)) {
        boxes = this.followValue(property.initializer, 0).boxes;
      }
      boxes = boxes.filter((box) => box.kind !== 'type' && box.kind !== 'value');
      if (boxes.length === 0) continue;
      type ??= this.checker.getContextualType(node);
      if (!type) return;
      this.give(type.getProperty(name), boxes);
    }
  }
  private give(member: ts.Symbol | undefined, boxes: SymbolNode[]) {
    for (const declaration of member?.declarations ?? []) {
      if (!ts.isMethodSignature(declaration) && !ts.isPropertySignature(declaration)) continue;
      const key = this.memberKey(declaration);
      if (key) for (const box of boxes) this.links.gives.push({ member: key, box: box.id });
    }
  }
}

/**
 * Finds the boxes in one TypeScript or JavaScript file by its syntax alone: functions, components,
 * hooks, classes and their members, functions kept in objects, types and top-level values.
 */
import ts from 'typescript-api';
import type { Param, Position, Range, SymbolId, SymbolKind, SymbolNode } from '../../../shared';
import { baseName, folderOf, symbolId } from '../../../shared';
import { countLines, firstSentence, hashText, Names } from '../text';
import { Compact } from './compact';
import { isSingleFile, rememberSingle, type SingleFile, singleOf, splitSingle } from './single';
import {
  bare,
  calleeName,
  containsJsx,
  type Fn,
  functionIn,
  isDefault,
  isExported,
  isInlineFunction,
  isModuleExports,
  isRequire,
  namesIn,
  requiredFile,
  staticName,
  syntaxProblems,
  wrapsComponent,
} from './syntax';

export interface BoxSyntax {
  whole: ts.Node;
  /** The function itself, when the box is one. */
  fn?: Fn;
  /** What a value or a class is made of. */
  body?: ts.Node;
}
export interface Outline {
  symbols: SymbolNode[];
  /** Declarations in the syntax tree, and the box each one is. */
  boxes: Map<ts.Node, SymbolNode>;
  syntax: Map<SymbolId, BoxSyntax>;
  /** `const { a, b } = make()`: b shares everything a connects to. */
  twins: Map<SymbolId, SymbolId[]>;
  lines: number;
  /** Changes when something other files could notice changes. */
  shape: string;
  /** The same for each box that can be seen from outside, without the boxes inside it. */
  visible: Map<SymbolId, string>;
  /** `export { a as b }` and everything else at the top that isn't a box or an import. */
  handsOut: string;
  /** The first syntax problem, in words. */
  problem?: string;
}

interface Place {
  owner?: SymbolNode;
  /** Right in the owner's own body, not in a callback inside it. */
  direct: boolean;
  /** At the top of the file, or in a value that is. */
  top: boolean;
}
interface NewBox {
  whole: ts.Node;
  declaration: ts.Node;
  name: string;
  nameRange: [number, number];
  kind: SymbolKind;
  parent?: SymbolNode;
  /** Path of names inside the parent, when it's more than the name: `handlers.save`. */
  inner?: string;
  fn?: Fn;
  body?: ts.Node;
  exported?: boolean;
  /** Overloads written before the real one. */
  before?: ts.Node[];
  prefix?: string;
}

const LIMIT_SIGNATURE = 240;

export function readOutline(path: string, source: ts.SourceFile): Outline {
  return new Reader(path, source).read();
}

export function parseSource(name: string, text: string): ts.SourceFile {
  // The compiler knows `Shelf.vue` as `Shelf.vue.ts`.
  const real = name.replace(/(\.(?:vue|svelte|html?))\.ts$/i, '$1');
  if (!isSingleFile(real)) return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const single = splitSingle(real, text);
  const source = ts.createSourceFile(`${real}.ts`, single.code, ts.ScriptTarget.Latest, true);
  rememberSingle(source, single);
  return source;
}

class Reader {
  private symbols: SymbolNode[] = [];
  private boxes = new Map<ts.Node, SymbolNode>();
  private syntax = new Map<SymbolId, BoxSyntax>();
  private twins = new Map<SymbolId, SymbolId[]>();
  private names = new Names();
  private compact: Compact;
  private text: string;
  private single: SingleFile | undefined;
  /** Local names that `export { a }` or `module.exports = { a }` hand out. */
  private handedOut = new Set<string>();
  /** Bodies other files can't see into, because the type is written down. */
  private hidden: Array<[number, number]> = [];

  constructor(
    private path: string,
    private source: ts.SourceFile,
  ) {
    this.text = source.text;
    this.compact = new Compact(source);
    this.single = singleOf(source);
  }

  read(): Outline {
    if (this.single && !this.single.isPage) this.component(this.single);
    else this.list(this.source.statements, { direct: true, top: true });
    for (const symbol of this.symbols) {
      if (!symbol.parentId && this.handedOut.has(symbol.name)) symbol.exported = true;
    }
    const [problem] = syntaxProblems(this.source);
    // `foo(` without an end is only noticed behind the script.
    const line = problem && this.at(Math.min(problem.start, this.lastPlace())).line;
    return {
      symbols: this.symbols,
      boxes: this.boxes,
      syntax: this.syntax,
      twins: this.twins,
      lines: this.single ? countLines(this.single.text) : this.source.getLineStarts().length,
      ...this.shapes(),
      problem: problem
        ? `Line ${line}: ${ts.flattenDiagnosticMessageText(problem.messageText, ' ')}`
        : undefined,
    };
  }

  /** The end of what's really written in the script. */
  private lastPlace(): number {
    return this.single ? this.text.slice(0, this.single.length).trimEnd().length : this.text.length;
  }

  /** A Vue or Svelte file is one component, and its functions are inside it. */
  private component(single: SingleFile) {
    const name = this.fileName();
    const id = symbolId(this.path, this.names.take(name));
    const props = this.props();
    const start = { line: 1, column: 0 };
    const lines = countLines(single.text);
    const end = { line: lines, column: single.text.length - (single.text.lastIndexOf('\n') + 1) };
    const box: SymbolNode = {
      id,
      name,
      kind: 'component',
      path: this.path,
      range: { start, end },
      nameRange: { start, end: start },
      params: props,
      signature: props.length > 0 ? `${name}({ ${props.map((p) => p.name).join(', ')} })` : name,
      exported: true,
      async: false,
      lines,
      bodyHash: hashText(single.text.replace(/\s+/g, '')),
    };
    this.symbols.push(box);
    this.boxes.set(this.source, box);
    this.syntax.set(id, { whole: this.source });
    const place: Place = { owner: box, direct: true, top: false };
    const statements = this.source.statements.filter((node) => {
      if (!ts.isExportAssignment(node)) return true;
      this.boxes.set(node, box);
      this.value(node.expression, { ...place, top: true }, '');
      return false;
    });
    this.list(statements, place);
  }
  /** `defineProps<{ tea: Tea }>()`, `props: ['tea']`, `export let tea`, `let { tea } = $props()` */
  private props(): Param[] {
    const found: Param[] = [];
    const fromMembers = (members: readonly ts.TypeElement[] | undefined) => {
      for (const member of members ?? []) {
        const name = staticName(member.name);
        if (name === undefined) continue;
        const type = ts.isPropertySignature(member) && member.type ? this.flat(member.type) : undefined;
        found.push({ name, type, optional: Boolean(member.questionToken) });
      }
    };
    // `['tea', 'size']` or `{ tea: String }`
    const fromValue = (given: ts.Expression | undefined) => {
      if (given && ts.isObjectLiteralExpression(given)) {
        for (const p of given.properties) {
          const name = staticName(p.name);
          if (name !== undefined) found.push({ name, optional: false });
        }
      } else if (given && ts.isArrayLiteralExpression(given)) {
        for (const e of given.elements)
          if (ts.isStringLiteralLike(e)) found.push({ name: e.text, optional: false });
      }
    };
    const options = vueOptions(this.source);
    for (const p of options?.properties ?? [])
      if (ts.isPropertyAssignment(p) && staticName(p.name) === 'props') fromValue(bare(p.initializer));
    const look = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'defineProps'
      ) {
        fromMembers(this.membersOf(node.typeArguments?.[0]));
        fromValue(node.arguments[0]);
      } else if (ts.isVariableDeclaration(node) && node.initializer) {
        const init = bare(node.initializer);
        const isProps = ts.isCallExpression(init) && calleeName(init.expression) === '$props';
        if (isProps && ts.isObjectBindingPattern(node.name)) {
          for (const e of node.name.elements) {
            const name = staticName(e.propertyName ?? e.name);
            if (name !== undefined && !e.dotDotDotToken)
              found.push({ name, optional: Boolean(e.initializer) });
          }
        } else look(node.initializer);
      } else if (!ts.isFunctionLike(node)) ts.forEachChild(node, look);
    };
    for (const node of this.source.statements) {
      if (ts.isVariableStatement(node) && isExported(node) && /\.svelte$/i.test(this.path)) {
        for (const d of node.declarationList.declarations) {
          if (!ts.isIdentifier(d.name)) continue;
          found.push({
            name: d.name.text,
            type: d.type && this.flat(d.type),
            optional: Boolean(d.initializer),
          });
        }
      } else look(node);
    }
    return found;
  }

  private shapes(): Pick<Outline, 'shape' | 'visible' | 'handsOut'> {
    this.hidden.sort((a, b) => a[0] - b[0]);
    const cut = (start: number, end: number, holes: Array<[number, number]>) => {
      const pieces: string[] = [];
      let from = start;
      for (const [open, close] of holes) {
        if (open < from || open >= end) continue;
        pieces.push(this.compact.slice(from, open));
        from = close;
      }
      pieces.push(this.compact.slice(from, end));
      // Nothing between two holes is nothing: a new function next to others changes only itself.
      return hashText(pieces.filter(Boolean).join('\u0000'));
    };
    const spanOf = (symbol: SymbolNode): [number, number] => {
      const { whole } = this.syntax.get(symbol.id)!;
      if (ts.isSourceFile(whole)) return [0, whole.end];
      return [whole.getStart(this.source), whole.end];
    };
    const visible = new Map<SymbolId, string>();
    const inside = new Map<SymbolId | undefined, SymbolNode[]>();
    for (const symbol of this.symbols) {
      const list = inside.get(symbol.parentId);
      if (list) list.push(symbol);
      else inside.set(symbol.parentId, [symbol]);
    }
    const look = (symbol: SymbolNode) => {
      const isHolder = symbol.kind === 'class' || symbol.kind === 'value' || !this.syntax.get(symbol.id)?.fn;
      const members = isHolder ? (inside.get(symbol.id) ?? []) : [];
      const [start, end] = spanOf(symbol);
      const holes = [...members.map(spanOf), ...this.hidden.filter(([open]) => open >= start && open < end)];
      holes.sort((a, b) => a[0] - b[0]);
      visible.set(symbol.id, cut(start, end, holes));
      for (const member of members) look(member);
    };
    const top = inside.get(undefined) ?? [];
    for (const symbol of top) look(symbol);
    const others = this.source.statements.flatMap(
      (node): Array<[number, number]> =>
        ts.isImportDeclaration(node) || ts.isExpressionStatement(node)
          ? [[node.getStart(this.source), node.end]]
          : [],
    );
    return {
      shape: cut(0, this.text.length, this.hidden),
      visible,
      handsOut: cut(
        0,
        this.text.length,
        [...top.map(spanOf), ...others].sort((a, b) => a[0] - b[0]),
      ),
    };
  }

  // Places

  private at(offset: number): Position {
    const p = this.source.getLineAndCharacterOfPosition(offset);
    return { line: p.line + 1, column: p.character };
  }
  private range(start: number, end: number): Range {
    return { start: this.at(start), end: this.at(end) };
  }
  private spot(node: ts.Node): [number, number] {
    return [node.getStart(this.source), node.end];
  }

  // Making a box

  private box(input: NewBox): SymbolNode {
    const { whole, name, kind, parent, fn } = input;
    // `#` parts the file from the name in an id, so a private member leaves its own out.
    const own = (input.inner ?? name).replaceAll('#', '');
    const parentName = parent ? parent.id.slice(parent.id.indexOf('#') + 1) : '';
    const id = symbolId(this.path, this.names.take(parentName ? `${parentName}.${own}` : own));
    const first = input.before?.[0];
    const start = (first ?? whole).getStart(this.source);
    const range = this.range(start, whole.end);
    const params = fn ? this.params(fn, kind) : [];
    const returns = fn?.type ? this.flat(fn.type) : undefined;
    const isAsync = Boolean(
      fn &&
        ts.canHaveModifiers(fn) &&
        ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
    );
    const symbol: SymbolNode = {
      id,
      name,
      kind,
      path: this.path,
      range,
      nameRange: this.range(...input.nameRange),
      params,
      returns,
      signature: this.signature(input, returns),
      doc: this.doc(first ?? whole) ?? (first ? this.doc(whole) : undefined),
      exported: input.exported ?? false,
      async: isAsync,
      lines: range.end.line - range.start.line + 1,
      parentId: parent?.id,
      bodyHash: this.compact.hash(this.codeStart(first ?? whole), whole.end, name),
    };
    this.symbols.push(symbol);
    this.syntax.set(id, { whole, fn, body: input.body });
    this.boxes.set(input.declaration, symbol);
    for (const node of input.before ?? []) this.boxes.set(node, symbol);
    if (fn?.body && (fn.type || ts.isConstructorDeclaration(fn) || ts.isSetAccessor(fn))) {
      this.hidden.push([fn.body.getStart(this.source), fn.body.end]);
    }
    return symbol;
  }

  /** Behind `export default`, so moving a function to its own file doesn't change its hash. */
  private codeStart(node: ts.Node): number {
    if (ts.canHaveModifiers(node)) {
      let start = node.getStart(this.source);
      for (const modifier of ts.getModifiers(node) ?? []) {
        if (modifier.kind !== ts.SyntaxKind.ExportKeyword && modifier.kind !== ts.SyntaxKind.DefaultKeyword) {
          break;
        }
        start = modifier.end;
      }
      return start;
    }
    return node.getStart(this.source);
  }

  private flat(node: ts.Node): string {
    return node.getText(this.source).replace(/\s+/g, ' ').replace(/^\| /, '').trim();
  }

  private params(fn: Fn, kind: SymbolKind): Param[] {
    const list = fn.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this'));
    const only = list[0];
    // A component takes one object apart: its props are what it really takes in.
    if (kind === 'component' && only && ts.isObjectBindingPattern(only.name)) {
      const members = this.membersOf(only.type ?? this.propsFromWrapper(fn));
      return only.name.elements.map((element) => {
        const name = staticName(element.propertyName ?? element.name) ?? this.flat(element.name);
        const member = members?.find((m) => staticName(m.name) === name);
        const type =
          member && ts.isPropertySignature(member) && member.type
            ? this.flat(member.type)
            : member && ts.isMethodSignature(member)
              ? this.flat(member).replace(/^[^(<]*/, '')
              : undefined;
        return {
          name: element.dotDotDotToken ? `...${name}` : name,
          type,
          optional: Boolean(element.initializer || member?.questionToken),
        };
      });
    }
    return list.map((p) => ({
      name: `${p.dotDotDotToken ? '...' : ''}${this.flat(p.name)}`,
      type: p.type ? this.flat(p.type) : undefined,
      optional: Boolean(p.questionToken || p.initializer || p.dotDotDotToken),
    }));
  }
  /** `forwardRef<Ref, Props>(({ a }, ref) => ...)` and `const A: FC<Props> = ({ a }) => ...` */
  private propsFromWrapper(fn: Fn): ts.TypeNode | undefined {
    let at: ts.Node = fn.parent;
    while (ts.isParenthesizedExpression(at) || ts.isCallExpression(at)) {
      if (ts.isCallExpression(at) && at.typeArguments) return at.typeArguments[at.typeArguments.length - 1];
      at = at.parent;
    }
    if (ts.isVariableDeclaration(at) && at.type && ts.isTypeReferenceNode(at.type)) {
      return at.type.typeArguments?.[0];
    }
    return undefined;
  }
  /** Members of a type that is written in this file. */
  private membersOf(type: ts.TypeNode | undefined): readonly ts.TypeElement[] | undefined {
    if (!type) return undefined;
    if (ts.isTypeLiteralNode(type)) return type.members;
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap((t) => this.membersOf(t) ?? []);
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return undefined;
    if (['PropsWithChildren', 'Readonly'].includes(type.typeName.text)) {
      return this.membersOf(type.typeArguments?.[0]);
    }
    for (const statement of this.source.statements) {
      if (ts.isInterfaceDeclaration(statement) && statement.name.text === type.typeName.text) {
        return statement.members;
      }
      if (ts.isTypeAliasDeclaration(statement) && statement.name.text === type.typeName.text) {
        return statement.type === type ? undefined : this.membersOf(statement.type);
      }
    }
    return undefined;
  }

  private signature(input: NewBox, returns: string | undefined): string {
    const { fn, name, kind, body } = input;
    let text = name;
    if (fn) {
      const params = fn.parameters.map((p) => {
        const type = p.type ? `${p.questionToken ? '?' : ''}: ${this.flat(p.type)}` : '';
        // A default says the type better than nothing does.
        const value = p.initializer ? ` = ${this.flat(p.initializer)}` : '';
        return `${p.dotDotDotToken ? '...' : ''}${this.flat(p.name)}${type}${value}`;
      });
      const mark = ts.isGetAccessor(fn) ? 'get ' : ts.isSetAccessor(fn) ? 'set ' : '';
      const generics = fn.typeParameters?.length
        ? `<${fn.typeParameters.map((t) => this.flat(t)).join(', ')}>`
        : '';
      text = `${mark}${name}${generics}(${params.join(', ')})${returns ? `: ${returns}` : ''}`;
    } else if (kind === 'class' && body && ts.isClassLike(body)) {
      const base = body.heritageClauses?.map((clause) => this.flat(clause)).join(' ');
      text = `class ${name}${base ? ` ${base}` : ''}`;
    } else if (ts.isVariableDeclaration(input.declaration) && input.declaration.type) {
      text = `${name}: ${this.flat(input.declaration.type)}`;
    } else if (ts.isTypeAliasDeclaration(input.declaration)) {
      text = `type ${name} = ${this.flat(input.declaration.type)}`;
    } else if (ts.isInterfaceDeclaration(input.declaration)) {
      text = `interface ${name}`;
    } else if (ts.isEnumDeclaration(input.declaration)) {
      text = `enum ${name}`;
    }
    return text.length > LIMIT_SIGNATURE ? `${text.slice(0, LIMIT_SIGNATURE - 3).trimEnd()}...` : text;
  }

  /** The first sentence of the comment above, `/** ... *\/` first and plain `//` lines otherwise. */
  private doc(node: ts.Node): string | undefined {
    const ranges = ts.getLeadingCommentRanges(this.text, node.getFullStart()) ?? [];
    const last = ranges[ranges.length - 1];
    if (!last) return undefined;
    for (let i = ranges.length - 1; i >= 0; i--) {
      const range = ranges[i]!;
      const raw = this.text.slice(range.pos, range.end);
      if (!raw.startsWith('/**') || raw.length < 6) continue;
      const lines = raw
        .slice(3, -2)
        .split('\n')
        .map((line) => line.replace(/^\s*\* ?/, ''));
      let body = lines.join('\n').trim();
      const described = /^@(?:description|summary|desc)\s+([\s\S]*)/.exec(body);
      if (described) body = described[1] ?? '';
      const tag = body.search(/(^|\n)\s*@\w/);
      if (tag !== -1) body = body.slice(0, tag);
      return firstSentence(body.replace(/\{@link(?:code|plain)?\s+([^}|\s]+)[^}]*\}/g, '$1'));
    }
    // A run of // lines that touches the code.
    const start = node.getStart(this.source);
    if (this.text.slice(last.end, start).split('\n').length > 2) return undefined;
    const lines: string[] = [];
    let edge = start;
    for (let i = ranges.length - 1; i >= 0; i--) {
      const range = ranges[i]!;
      if (range.kind !== ts.SyntaxKind.SingleLineCommentTrivia) break;
      if (this.text.slice(range.end, edge).split('\n').length > 2) break;
      lines.unshift(this.text.slice(range.pos, range.end).replace(/^\/\/+\s?/, ''));
      edge = range.pos;
    }
    const said = lines.join('\n').trim();
    if (!/^["'`(]?[A-Za-z0-9À-ÿ]/.test(said) || !said.includes(' ')) return undefined;
    if (
      /^(eslint|biome|prettier|ts-|@|tslint|istanbul|c8|v8|webpack|region|noinspection|spell)/i.test(said)
    ) {
      return undefined;
    }
    // Code that was commented out isn't a description.
    if (/[;{}]\s*$|^(const|let|var|return|import|export|if)\b.*[(=]/m.test(said)) return undefined;
    return firstSentence(said);
  }

  private kindOf(name: string, node: ts.Node, type?: ts.TypeNode): SymbolKind {
    if (/^use[A-Z0-9]/.test(name)) return 'hook';
    if (/^[A-Z]/.test(name)) {
      if (
        type &&
        /\b(FC|FunctionComponent|VFC|ComponentType|ForwardRefExoticComponent)\b/.test(this.flat(type))
      ) {
        return 'component';
      }
      if (containsJsx(node)) return 'component';
    }
    return 'function';
  }
  /** A name for `export default`, taken from the file: `pages/about.tsx` gives `about`. */
  private fileName(): string {
    const stem = baseName(this.path)
      .replace(/\.[^.]*$/, '')
      .replace(/\.(d|test|spec|stories)$/, '');
    if (!/^(index|page|layout|route|mod)$/.test(stem)) return stem;
    return baseName(folderOf(this.path)) || stem;
  }
  private defaultSpot(node: ts.Node): [number, number] {
    const at = this.text.indexOf('default', node.getStart(this.source));
    return at === -1 || at > node.end
      ? [node.getStart(this.source), node.getStart(this.source) + 1]
      : [at, at + 7];
  }

  // Walking

  /** Statements or class members in order, putting overloads together with the real function. */
  private list(nodes: readonly ts.Node[], place: Place) {
    let waiting: ts.Node[] = [];
    const flush = () => {
      const [first, ...rest] = waiting;
      waiting = [];
      if (!first) return;
      this.visit(first, place);
      const box = this.boxes.get(first);
      for (const node of rest) {
        if (box) this.boxes.set(node, box);
      }
    };
    for (const node of nodes) {
      const name = this.overloadName(node);
      if (name === undefined || (waiting[0] && this.overloadName(waiting[0]) !== name)) flush();
      if (name === undefined) {
        this.visit(node, place);
      } else if (!(node as ts.FunctionDeclaration).body) {
        waiting.push(node);
      } else {
        this.callable(node as Fn, place, waiting);
        waiting = [];
      }
    }
    flush();
  }
  private overloadName(node: ts.Node): string | undefined {
    if (ts.isConstructorDeclaration(node)) return 'constructor';
    if (ts.isFunctionDeclaration(node)) return node.name?.text ?? (isDefault(node) ? 'default' : undefined);
    if (ts.isMethodDeclaration(node)) {
      const mark = ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
        ? 'static '
        : '';
      const name = staticName(node.name);
      return name === undefined ? undefined : `${mark}${name}`;
    }
    return undefined;
  }

  /** Function declarations, methods, getters, setters and constructors. */
  private callable(node: Fn, place: Place, before: ts.Node[] = []) {
    const isMember = !ts.isFunctionDeclaration(node);
    const nameNode = ts.isConstructorDeclaration(node) ? undefined : node.name;
    let name = ts.isConstructorDeclaration(node) ? 'constructor' : staticName(nameNode);
    let inner: string | undefined;
    let nameRange: [number, number];
    if (nameNode && name !== undefined) nameRange = this.spot(nameNode);
    else if (name === 'constructor') {
      const at = this.text.indexOf('constructor', node.getStart(this.source));
      nameRange = [at, at + 11];
    } else if (ts.isFunctionDeclaration(node) && isDefault(node)) {
      name = this.fileName();
      inner = 'default';
      nameRange = this.defaultSpot(node);
    } else {
      return ts.forEachChild(node, (child) => this.visit(child, { ...place, direct: false }));
    }
    const box = this.box({
      whole: node,
      declaration: node,
      name: name ?? 'function',
      inner,
      nameRange,
      kind: isMember ? 'method' : this.kindOf(name ?? '', node),
      parent: place.owner,
      fn: node,
      exported: !isMember && isExported(node),
      before,
    });
    this.inside(node, box);
  }

  /** What a function's own code declares. */
  private inside(fn: Fn, owner: SymbolNode) {
    const place: Place = { owner, direct: true, top: false };
    for (const parameter of fn.parameters) this.visit(parameter, { ...place, direct: false });
    if (!fn.body) return;
    if (ts.isBlock(fn.body)) this.list(fn.body.statements, place);
    else this.value(fn.body, place, '');
  }

  private classLike(
    node: ts.ClassLikeDeclaration,
    place: Place,
    named: Pick<NewBox, 'whole' | 'declaration' | 'name' | 'nameRange' | 'inner' | 'exported'>,
  ) {
    const base = node.heritageClauses
      ?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)
      ?.types[0]?.expression.getText(this.source);
    const isComponent = Boolean(base && /^(React\.|Preact\.)?(Pure)?Component$/.test(base));
    const box = this.box({
      ...named,
      kind: isComponent ? 'component' : 'class',
      parent: place.owner,
      body: node,
    });
    this.boxes.set(node, box);
    for (const clause of node.heritageClauses ?? [])
      this.visit(clause, { owner: box, direct: false, top: false });
    this.list(node.members, { owner: box, direct: false, top: false });
  }

  private variable(node: ts.VariableDeclaration, whole: ts.Node, place: Place, exported: boolean) {
    if (isRequire(node.initializer)) return;
    const init = node.initializer ? bare(node.initializer) : undefined;
    if (!ts.isIdentifier(node.name)) {
      const elements = place.top && place.owner?.kind !== 'function' ? namesIn(node.name) : [];
      let first: SymbolNode | undefined;
      for (const element of elements) {
        const name = (element.name as ts.Identifier).text;
        const box = this.box({
          whole: elements.length === 1 ? whole : element,
          declaration: element,
          name,
          nameRange: this.spot(element.name),
          kind: /^use[A-Z]/.test(name) ? 'hook' : 'value',
          parent: place.owner,
          exported,
        });
        if (first) this.twins.set(first.id, [...(this.twins.get(first.id) ?? []), box.id]);
        else {
          first = box;
          this.boxes.set(node, box);
        }
      }
      if (init) this.visit(init, { ...place, owner: first ?? place.owner });
      return;
    }
    const name = node.name.text;
    const named = { whole, declaration: node, name, nameRange: this.spot(node.name), exported };
    const fn = functionIn(node.initializer);
    if (fn && init) {
      const wrapped = init !== fn && ts.isCallExpression(init);
      const outer = wrapped ? calleeName(init.expression) : '';
      const kind =
        wrapped && /^[A-Z]/.test(name) && wrapsComponent(outer)
          ? 'component'
          : this.kindOf(name, fn, node.type);
      const box = this.box({ ...named, kind, parent: place.owner, fn });
      this.inside(fn, box);
      if (wrapped) this.aroundWrapped(init, fn, box);
      return;
    }
    if (init && ts.isClassExpression(init)) {
      this.classLike(init, place, named);
      return;
    }
    const isStructure = init && (ts.isObjectLiteralExpression(init) || ts.isCallExpression(init));
    if (!place.top) {
      if (init && ts.isObjectLiteralExpression(init) && place.owner && place.direct) {
        this.value(init, place, `${name}.`);
      } else if (init) this.visit(init, place);
      return;
    }
    const box = this.box({
      ...named,
      kind: this.valueKind(name, init, node.type),
      parent: place.owner,
      body: init,
    });
    const next: Place = { owner: box, direct: true, top: true };
    if (init && isStructure) this.value(init, next, '');
    else if (init) this.visit(init, next);
  }
  private valueKind(name: string, init: ts.Expression | undefined, type?: ts.TypeNode): SymbolKind {
    if (/^use[A-Z]/.test(name) && init && ts.isCallExpression(init)) return 'hook';
    if (!/^[A-Z]/.test(name) || !init) return 'value';
    if (type && this.kindOf(name, init, type) === 'component') return 'component';
    if (ts.isCallExpression(init)) {
      const outer = calleeName(init.expression);
      if (wrapsComponent(outer) || (outer === 'dynamic' && containsImport(init))) return 'component';
      if (/^(styled|css)\b/.test(init.expression.getText(this.source)) && name !== name.toUpperCase()) {
        return 'component';
      }
    }
    if (ts.isTaggedTemplateExpression(init) && /^styled\b/.test(init.tag.getText(this.source)))
      return 'component';
    return 'value';
  }
  /** Whatever else is in `debounce(() => ..., wait(3))` besides the function. */
  private aroundWrapped(call: ts.Expression, fn: ts.Node, owner: SymbolNode) {
    const look = (node: ts.Node) => {
      if (node === fn) return;
      if (contains(node, fn)) ts.forEachChild(node, look);
      else this.visit(node, { owner, direct: false, top: false });
    };
    look(call);
  }

  /** An expression whose functions have names of their own: an object, or a call that takes one. */
  private value(input: ts.Expression, place: Place, prefix: string) {
    const node = bare(input);
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) this.property(property, place, prefix);
    } else if (ts.isClassExpression(node) && place.owner) {
      this.boxes.set(node, place.owner);
      this.list(node.members, { ...place, direct: false, top: false });
    } else if (place.top && ts.isCallExpression(node)) {
      if (ts.isCallExpression(bare(node.expression))) this.value(node.expression, place, prefix);
      else this.visit(node.expression, { ...place, direct: false });
      for (const argument of node.arguments) this.value(argument, place, prefix);
    } else if (place.top && isInlineFunction(node)) {
      // `create((set) => ({ add() {} }))`: the store's functions, though a callback makes them.
      if (ts.isBlock(node.body)) this.list(node.body.statements, { ...place, top: false });
      else this.value(node.body, place, prefix);
    } else {
      this.visit(node, place);
    }
  }
  private property(node: ts.ObjectLiteralElementLike, place: Place, prefix: string) {
    if (ts.isShorthandPropertyAssignment(node)) return;
    if (ts.isSpreadAssignment(node)) return this.visit(node.expression, { ...place, direct: false });
    const name = staticName(node.name);
    if (name === undefined || !place.owner) {
      return ts.forEachChild(node, (child) => this.visit(child, { ...place, direct: false }));
    }
    const fn = ts.isPropertyAssignment(node) ? functionIn(node.initializer) : node;
    if (fn) {
      const box = this.box({
        whole: node,
        declaration: node,
        name,
        inner: `${prefix}${name}`,
        nameRange: this.spot(node.name),
        kind: 'method',
        parent: place.owner,
        fn,
      });
      this.inside(fn, box);
      const init = ts.isPropertyAssignment(node) ? bare(node.initializer) : fn;
      if (init !== fn) this.aroundWrapped(init as ts.Expression, fn, box);
      return;
    }
    const init = bare((node as ts.PropertyAssignment).initializer);
    if (ts.isObjectLiteralExpression(init) || (place.top && ts.isCallExpression(init))) {
      this.value(init, place, `${prefix}${name}.`);
    } else this.visit(init, { ...place, direct: false });
  }

  private visit(node: ts.Node, place: Place): unknown {
    switch (node.kind) {
      case ts.SyntaxKind.ImportDeclaration:
      case ts.SyntaxKind.ImportEqualsDeclaration:
      case ts.SyntaxKind.Identifier:
        return;
      case ts.SyntaxKind.FunctionDeclaration:
      case ts.SyntaxKind.MethodDeclaration:
      case ts.SyntaxKind.Constructor:
      case ts.SyntaxKind.GetAccessor:
      case ts.SyntaxKind.SetAccessor:
        if (ts.isObjectLiteralExpression(node.parent)) break;
        return this.callable(node as Fn, place);
      case ts.SyntaxKind.Block:
      case ts.SyntaxKind.ModuleBlock:
        return this.list((node as ts.Block).statements, place);
      case ts.SyntaxKind.CaseClause:
      case ts.SyntaxKind.DefaultClause:
        return this.list((node as ts.CaseOrDefaultClause).statements, place);
      default:
    }
    if (ts.isClassDeclaration(node)) {
      const name = node.name?.text ?? this.fileName();
      return this.classLike(node, place, {
        whole: node,
        declaration: node,
        name,
        inner: node.name ? undefined : 'default',
        nameRange: node.name ? this.spot(node.name) : this.defaultSpot(node),
        exported: isExported(node),
      });
    }
    if (ts.isClassExpression(node) && place.owner) {
      return this.list(node.members, { ...place, direct: false, top: false });
    }
    if (ts.isPropertyDeclaration(node)) {
      const name = staticName(node.name);
      const fn = functionIn(node.initializer);
      if (name !== undefined && fn) {
        const box = this.box({
          whole: node,
          declaration: node,
          name,
          nameRange: this.spot(node.name),
          kind: 'method',
          parent: place.owner,
          fn,
        });
        this.inside(fn, box);
        const init = bare(node.initializer!);
        if (init !== fn) this.aroundWrapped(init, fn, box);
        return;
      }
    }
    if (ts.isVariableStatement(node) || ts.isVariableDeclarationList(node)) {
      const list = ts.isVariableStatement(node) ? node.declarationList : node;
      const inLoop = !ts.isVariableStatement(node);
      for (const declaration of list.declarations) {
        this.variable(
          declaration,
          list.declarations.length === 1 && !inLoop ? node : declaration,
          inLoop ? { ...place, top: false } : place,
          isExported(node),
        );
      }
      return;
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) {
      if (!place.top) return;
      this.box({
        whole: node,
        declaration: node,
        name: node.name.text,
        nameRange: this.spot(node.name),
        kind: 'type',
        parent: place.owner,
        exported: isExported(node),
      });
      return;
    }
    if (ts.isModuleDeclaration(node)) {
      if (!ts.isIdentifier(node.name) || node.name.text === 'global') return;
      const box = this.box({
        whole: node,
        declaration: node,
        name: node.name.text,
        nameRange: this.spot(node.name),
        kind: 'value',
        parent: place.owner,
        exported: isExported(node),
      });
      if (node.body) this.visit(node.body, { owner: box, direct: true, top: true });
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (!node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) {
          this.handedOut.add((element.propertyName ?? element.name).text);
        }
      }
      return;
    }
    if (ts.isExportAssignment(node))
      return this.exported(node, node.expression, place, this.defaultSpot(node));
    if (ts.isExpressionStatement(node) && this.assignment(node, place)) return;
    if (ts.isReturnStatement(node) && node.expression && place.owner && place.direct) {
      return this.value(node.expression, place, '');
    }
    const next = isInlineFunction(node) ? { ...place, direct: false, top: false } : place;
    ts.forEachChild(node, (child) => this.visit(child, next));
  }

  /** `export default something` and `module.exports = something`. */
  private exported(whole: ts.Node, expression: ts.Expression, place: Place, nameRange: [number, number]) {
    const init = bare(expression);
    if (ts.isIdentifier(init)) {
      this.handedOut.add(init.text);
      return;
    }
    // Only passes on what another file made.
    if (requiredFile(init)) return;
    const named = { whole, declaration: whole, inner: 'default', nameRange, exported: true };
    if (ts.isClassExpression(init)) {
      return this.classLike(init, place, { ...named, name: init.name?.text ?? this.fileName() });
    }
    const fn = functionIn(init);
    if (fn) {
      const name = fn.name?.text ?? this.fileName();
      const wrapped = init !== fn;
      const kind =
        wrapped && ts.isCallExpression(init) && wrapsComponent(calleeName(init.expression)) && containsJsx(fn)
          ? 'component'
          : this.kindOf(name, fn);
      const box = this.box({
        ...named,
        name,
        kind: kind === 'function' && containsJsx(fn) ? 'component' : kind,
        parent: place.owner,
        fn,
      });
      this.boxes.set(fn, box);
      this.inside(fn, box);
      if (wrapped) this.aroundWrapped(init, fn, box);
      return;
    }
    if (ts.isObjectLiteralExpression(init)) {
      const plain = init.properties.every(
        (p) =>
          ts.isShorthandPropertyAssignment(p) ||
          ts.isSpreadAssignment(p) ||
          (ts.isPropertyAssignment(p) &&
            (ts.isIdentifier(bare(p.initializer)) || requiredFile(p.initializer) !== undefined)),
      );
      for (const p of init.properties) {
        if (ts.isShorthandPropertyAssignment(p)) this.handedOut.add(p.name.text);
        else if (ts.isPropertyAssignment(p)) {
          const inner = bare(p.initializer);
          if (ts.isIdentifier(inner)) this.handedOut.add(inner.text);
        }
      }
      if (plain) return;
    }
    const name = this.fileName();
    const box = this.box({
      ...named,
      name,
      kind:
        ts.isCallExpression(init) &&
        (wrapsComponent(calleeName(init.expression)) || calleeName(bare(init.expression)) === 'connect')
          ? 'component'
          : 'value',
      parent: place.owner,
      body: init,
    });
    this.value(init, { owner: box, direct: true, top: true }, '');
  }

  /** Functions made by assigning: `exports.a =`, `Tea.prototype.pour =`, `this.pour =`. */
  private assignment(statement: ts.ExpressionStatement, place: Place): boolean {
    const node = statement.expression;
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
    const target = node.left;
    if (isModuleExports(target)) {
      // `module.exports = exports = ...`
      const right = bare(node.right);
      if (
        ts.isBinaryExpression(right) &&
        right.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        isModuleExports(right.left)
      ) {
        this.exported(statement, right.right, place, this.spot(target));
      } else this.exported(statement, node.right, place, this.spot(target));
      const box = this.symbols.length > 0 ? this.boxes.get(statement) : undefined;
      if (box) this.boxes.set(node, box);
      return true;
    }
    if (!ts.isPropertyAccessExpression(target)) return false;
    const name = target.name.text;
    const from = target.expression;
    const fn = functionIn(node.right);
    const named = { whole: statement, declaration: node as ts.Node, name, nameRange: this.spot(target.name) };

    if (isModuleExports(from)) {
      const right = bare(node.right);
      if (ts.isIdentifier(right)) {
        this.handedOut.add(right.text);
        return true;
      }
      if (ts.isVoidExpression(right) || requiredFile(right)) return true;
      const box = this.box({
        ...named,
        kind: fn ? this.kindOf(name, fn) : this.valueKind(name, right),
        fn,
        body: right,
        exported: true,
      });
      if (fn) this.inside(fn, box);
      else this.value(right, { owner: box, direct: true, top: true }, '');
      return true;
    }
    if (!fn) return false;
    // Tea.prototype.pour = function () {}, and Tea.brew = function () {}
    const isPrototype =
      ts.isPropertyAccessExpression(from) &&
      from.name.text === 'prototype' &&
      ts.isIdentifier(from.expression);
    const ownerName = isPrototype
      ? (from.expression as ts.Identifier).text
      : ts.isIdentifier(from)
        ? from.text
        : '';
    let parent = ownerName
      ? this.symbols.find((s) => s.name === ownerName && s.parentId === place.owner?.id && s.kind !== 'type')
      : undefined;
    if (!parent && from.kind === ts.SyntaxKind.ThisKeyword && place.owner) {
      const owner = place.owner;
      parent =
        owner.kind === 'method' && owner.parentId
          ? this.symbols.find((s) => s.id === owner.parentId)
          : owner.kind === 'function'
            ? owner
            : undefined;
    }
    if (!parent) return false;
    const box = this.box({ ...named, kind: 'method', parent, fn });
    this.inside(fn, box);
    const init = bare(node.right);
    if (init !== fn) this.aroundWrapped(init, fn, box);
    return true;
  }
}

const contains = (outer: ts.Node, inner: ts.Node) => outer.pos <= inner.pos && outer.end >= inner.end;
const containsImport = (node: ts.Node): boolean =>
  (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
  Boolean(ts.forEachChild(node, containsImport));

/** What a Vue component without `setup` hands out: `export default { props, methods }`, also inside `defineComponent()`. */
export function vueOptions(source: ts.SourceFile): ts.ObjectLiteralExpression | undefined {
  for (const node of source.statements) {
    if (!ts.isExportAssignment(node)) continue;
    let value = bare(node.expression);
    if (ts.isCallExpression(value) && value.arguments[0]) value = bare(value.arguments[0]);
    if (ts.isObjectLiteralExpression(value) && value.properties.length > 0) return value;
  }
  return undefined;
}

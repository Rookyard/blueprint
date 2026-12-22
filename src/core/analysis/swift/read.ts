/**
 * Boxes in one Swift file, and everything needed later to follow its calls. Names made inside a
 * function are followed here, while going through it. Everything else is looked up in `links.ts`.
 */
import type { Param, ProjectPath, Range, SymbolId, SymbolKind, SymbolNode, WireKind } from '../../../shared';
import { symbolId } from '../../../shared';
import { firstSentence, hashText, Names } from '../text';
import { type CodeNode, type CodeTree, field, fields } from '../tree';

/** `Tea?` is the same as `Tea` here: what it can do doesn't change. */
export type Ty =
  | { k: 'named'; name: string; args?: Ty[] }
  | { k: 'list'; of: Ty }
  | { k: 'map'; key: Ty; value: Ty }
  | { k: 'fn'; takes: Ty[]; gives: Ty }
  | { k: 'unknown' };

export interface Arg {
  label?: string;
  ex: Ex;
  /** Written behind the brackets: `List(teas) { tea in }`. */
  isTrailing?: true;
}
/** An expression, reduced to what can be followed. */
export type Ex =
  | { k: 'name'; name: string }
  | { k: 'self' }
  | { k: 'super' }
  | { k: 'select'; of: Ex; name: string }
  /** `pour(into: cup)`, `Tea(name: "x")`, `cup.fill()` */
  | { k: 'call'; fn: Ex; args: Arg[] }
  | { k: 'typed'; type: Ty }
  | { k: 'list'; of: Ex }
  | { k: 'index'; of: Ex }
  /** What `for tea in teas` hands out. */
  | { k: 'each'; of: Ex }
  | { k: 'either'; a: Ex; b: Ex }
  | { k: 'lambda'; gives?: Ex }
  /** What a function between braces is given: `tea` in `teas.forEach { tea in }`. */
  | { k: 'given'; call: Extract<Ex, { k: 'call' }>; arg: number; at: number }
  /** `tea` in `case .brewed(let tea)`. */
  | { k: 'held'; of: Ex; name: string; at: number }
  | { k: 'unknown' };
const UNKNOWN: Ex = { k: 'unknown' };
const NO_TYPE: Ty = { k: 'unknown' };

export interface SwiftTaken {
  /** What a call has to say: `into` in `pour(into cup: Cup)`. */
  label?: string;
  type: Ty;
  isOptional: boolean;
  isRest: boolean;
}
export interface SwiftFunction {
  /** Missing when a protocol only describes it. */
  id?: SymbolId;
  name: string;
  /** `T: Tea` */
  params: Record<string, Ty>;
  takes: SwiftTaken[];
  gives: Ty;
}
export interface SwiftValue {
  id?: SymbolId;
  type?: Ty;
  from?: Ex;
}
/** A struct, class, enum, actor or protocol, or an extension of one. */
export interface SwiftType {
  /** `Shelf.Size` */
  name: string;
  id: SymbolId;
  /** Place in `types` of the one around it. */
  outer?: number;
  kind: 'struct' | 'class' | 'enum' | 'actor' | 'protocol' | 'extension';
  isScreen: boolean;
  params: Record<string, Ty>;
  supers: Ty[];
  values: Record<string, SwiftValue>;
  functions: SwiftFunction[];
  /** What the cases of an enum hold. */
  cases: Record<string, Ty[]>;
  aliases: Record<string, Ty>;
}
export interface SwiftUse {
  from: SymbolId;
  ex: Ex;
  kind: Extract<WireKind, 'calls' | 'uses' | 'extends'>;
  site: Range;
  /** The type around it. */
  type?: number;
  /** `Tea` in `Tea.make()`: only counts when the use right before it led nowhere. */
  isHead?: true;
}
export interface SwiftModule {
  path: ProjectPath;
  symbols: SymbolNode[];
  types: SwiftType[];
  functions: SwiftFunction[];
  values: Record<string, SwiftValue>;
  aliases: Record<string, Ty>;
  imports: string[];
  uses: SwiftUse[];
  lines: number;
  shape: string;
  problem?: string;
}

export const readSwift = (path: ProjectPath, tree: CodeTree): SwiftModule => new Reader(path, tree).read();

/** What makes a type something to look at, as long as it has a `body`. */
export const SCREENS =
  /^(SwiftUI\.)?(View|App|Scene|Widget|WidgetBundle|Commands|ToolbarContent|CustomizableToolbarContent|ViewModifier)$/;
const IS_TYPE = /^(class|protocol)_declaration$/;
const TYPES = /_type$/;

export const isExtension = (node: CodeNode) =>
  node.type === 'class_declaration' && TYPES.test(field(node, 'name')?.type ?? '');
/** `body`, when the type is a screen: its code is the screen's own code. */
export function bodyOf(node: CodeNode, say: (node: CodeNode | undefined) => string): CodeNode | undefined {
  if (isExtension(node) || node.type !== 'class_declaration') return undefined;
  const supers = node.children.filter((child) => child.type === 'inheritance_specifier');
  if (!supers.some((one) => SCREENS.test(say(one).trim()))) return undefined;
  return field(node, 'body')?.children.find((member) =>
    member.type === 'property_declaration'
      ? say(field(member, 'name')) === 'body' && field(member, 'computed_value')
      : member.type === 'function_declaration' && say(field(member, 'name')) === 'body',
  );
}

class Reader {
  private module: SwiftModule;
  private names = new Names();
  private text: string;
  private locals: Array<Map<string, Ex>> = [];
  private from: SymbolId;
  private owner: number | undefined;
  /** Types written in this file, so an extension of one doesn't get a box of its own. */
  private declared = new Set<string>();
  private boxes = new Map<string, SymbolId>();

  constructor(
    private path: ProjectPath,
    private tree: CodeTree,
  ) {
    this.text = tree.text;
    this.from = path;
    this.module = {
      path,
      symbols: [],
      types: [],
      functions: [],
      values: {},
      aliases: {},
      imports: [],
      uses: [],
      lines: tree.lines.count,
      shape: '',
      problem: tree.problem,
    };
  }

  read(): SwiftModule {
    const { module } = this;
    this.find(this.tree.root, '');
    this.locals.push(new Map());
    for (const node of this.tree.root.children) this.top(node);
    const { types, functions, values, aliases } = module;
    // A call can be found again inside of what it's given, so it's left out there.
    module.shape = hashText(
      JSON.stringify([types, functions, values, aliases, module.imports], (key, value) =>
        key === 'call' ? undefined : value,
      ),
    );
    return module;
  }
  private find(node: CodeNode, outer: string) {
    for (const child of node.children) {
      if (!IS_TYPE.test(child.type)) continue;
      const own = this.typeName(field(child, 'name'));
      const name = outer && !isExtension(child) ? `${outer}.${own}` : own;
      if (!isExtension(child)) this.declared.add(name);
      const body = field(child, 'body');
      if (body) this.find(body, name);
    }
  }

  private say = (node: CodeNode | undefined): string => (node ? this.text.slice(node.start, node.end) : '');
  /** Names that are also words of the language stand between backticks: `default`. */
  private bare(node: CodeNode | undefined) {
    return this.say(node).replace(/`/g, '');
  }
  private flat(node: CodeNode | undefined) {
    return this.say(node).replace(/\s+/g, ' ').trim();
  }
  private range(node: CodeNode): Range {
    return this.tree.lines.range(node.start, node.end);
  }
  /** `private`, `static`... Words in brackets, like in `@Entry("private")`, don't count. */
  private has(node: CodeNode, word: string) {
    const modifiers = node.children.find((child) => child.type === 'modifiers');
    return Boolean(
      modifiers?.children.some((c) => c.type !== 'attribute' && this.say(c).split(/\W/)[0] === word),
    );
  }

  private top(node: CodeNode) {
    switch (node.type) {
      case 'comment':
        return;
      case 'import_declaration': {
        const name = this.say(node.children.find((c) => c.type === 'identifier')).split('.')[0] ?? '';
        if (name && !this.module.imports.includes(name)) this.module.imports.push(name);
        return;
      }
      case 'class_declaration':
      case 'protocol_declaration':
        this.typed(node, undefined);
        return;
      case 'function_declaration':
        this.function(node, undefined);
        return;
      case 'typealias_declaration':
        this.alias(node, this.module.aliases);
        return;
      case 'property_declaration':
        this.values(node);
        return;
      default:
        // Code at the top of `main.swift`, and what a `#Preview` shows.
        this.walk(node);
    }
  }
  private alias(node: CodeNode, into: Record<string, Ty>) {
    const [name, type] = fields(node, 'name');
    if (name) into[this.say(name)] = this.type(type);
  }
  /** Values at the top of a file have boxes, like in the other languages. */
  private values(node: CodeNode) {
    const made = this.pieces(node);
    for (const { name, nameNode, type, value, computed } of made) {
      if (!nameNode) continue;
      const box = this.add({
        whole: node,
        name: nameNode,
        own: name,
        kind: 'value',
        signature: `${name}${type ? `: ${this.flat(type)}` : ''}`,
        returns: type && this.flat(type),
      });
      const before = this.from;
      this.from = box.id;
      const from = value && this.ex(value);
      if (computed) this.within(new Map(), () => this.walkAll(computed));
      this.from = before;
      this.module.values[name] = { id: box.id, type: type && this.type(type), from };
    }
  }

  // Types

  private typed(node: CodeNode, outer: number | undefined) {
    const nameNode = field(node, 'name');
    const body = field(node, 'body');
    if (!nameNode) return;
    const around = outer === undefined ? undefined : this.module.types[outer];
    const isMore = isExtension(node);
    const short = this.typeName(nameNode);
    const name = around && !isMore ? `${around.name}.${short}` : short;
    const kind = isMore ? 'extension' : this.kindOf(node);
    const heads = node.children.filter((child) => child.type === 'inheritance_specifier');
    const main = bodyOf(node, this.say);
    const isKnown = isMore && (this.declared.has(name) || this.boxes.has(name));
    let id: SymbolId;
    let box: SymbolNode | undefined;
    // It may only be written further down.
    if (isKnown) id = this.boxes.get(name) ?? symbolId(this.path, name);
    else {
      const supers = heads.map((head) => this.flat(head));
      box = this.add({
        whole: node,
        name: nameNode,
        called: short,
        own: name,
        kind: kind === 'protocol' ? 'type' : main ? 'component' : 'class',
        parentId: around?.id,
        signature: `${kind} ${short}${this.flat(node.children.find((c) => c.type === 'type_parameters'))}${
          supers.length > 0 ? `: ${supers.join(', ')}` : ''
        }`,
        params: kind === 'struct' && main ? this.wanted(body) : [],
      });
      id = box.id;
      if (!this.boxes.has(name)) this.boxes.set(name, id);
    }
    const type: SwiftType = {
      name,
      id,
      outer,
      kind,
      isScreen: Boolean(main),
      params: this.typeParams(node),
      supers: heads.map((head) => this.type(field(head, 'inherits_from'))),
      values: {},
      functions: [],
      cases: {},
      aliases: {},
    };
    const index = this.module.types.push(type) - 1;
    const [before, beforeOwner] = [this.from, this.owner];
    this.from = id;
    this.owner = outer;
    for (const head of heads) {
      const at = field(head, 'inherits_from');
      if (at) this.use({ k: 'typed', type: this.type(at) }, 'extends', at);
    }
    // An extension in another file leads to what it extends.
    if (box && isMore) this.use({ k: 'typed', type: { k: 'named', name } }, 'extends', nameNode);
    this.owner = index;
    for (const member of body?.children ?? []) this.member(member, type, index, main);
    this.from = before;
    this.owner = beforeOwner;
  }
  private kindOf(node: CodeNode): SwiftType['kind'] {
    if (node.type === 'protocol_declaration') return 'protocol';
    const name = field(node, 'name');
    const modifiers = node.children.find((child) => child.type === 'modifiers');
    const word = /\b(struct|class|enum|actor)\b/.exec(
      this.text.slice(modifiers?.end ?? node.start, name?.start ?? node.end),
    );
    return (word?.[1] as SwiftType['kind']) ?? 'class';
  }
  /** What a view has to be given: `tea` in `struct TeaRow: View { let tea: Tea }`. */
  private wanted(body: CodeNode | undefined): Param[] {
    return (body?.children ?? []).flatMap((member) => {
      if (member.type !== 'property_declaration' || this.has(member, 'static') || this.has(member, 'private'))
        return [];
      const notes = this.notesOn(member);
      if (notes.length > 0 && !notes.some((note) => /^(Binding|Bindable|ObservedObject)$/.test(note.name)))
        return [];
      return this.pieces(member)
        .filter((one) => !one.value && !one.computed)
        .map((one) => ({ name: one.name, type: one.type && this.flat(one.type) }));
    });
  }
  /** `@State`, `@Environment(Store.self)` */
  private notesOn(node: CodeNode) {
    const modifiers = node.children.find((child) => child.type === 'modifiers');
    return (modifiers?.children ?? [])
      .filter((child) => child.type === 'attribute')
      .map((note) => ({ name: this.typeName(note.children[0]), given: note.children[1] }));
  }

  private member(node: CodeNode, type: SwiftType, index: number, main: CodeNode | undefined) {
    switch (node.type) {
      case 'class_declaration':
      case 'protocol_declaration':
        this.typed(node, index);
        return;
      case 'typealias_declaration':
        this.alias(node, type.aliases);
        return;
      case 'enum_entry':
        for (const name of fields(node, 'name')) type.cases[this.bare(name)] = this.heldBy(node, name);
        for (const value of fields(node, 'raw_value')) this.within(new Map(), () => void this.ex(value));
        return;
      case 'property_declaration':
      case 'protocol_property_declaration':
        this.property(node, type, node === main);
        return;
      case 'function_declaration':
      case 'protocol_function_declaration':
      case 'init_declaration':
      case 'deinit_declaration':
      case 'subscript_declaration':
        this.function(node, type, node === main);
        return;
      default:
    }
  }
  /** `Tea` in `case brewed(Tea)`. One entry can list several cases. */
  private heldBy(node: CodeNode, name: CodeNode): Ty[] {
    const next = node.children[node.children.indexOf(name) + 1];
    return next?.type === 'enum_type_parameters' ? fields(next, 'name').map((at) => this.type(at)) : [];
  }

  /** `let a: Int = 1, b = 2`: one after the other. */
  private pieces(node: CodeNode) {
    const found: Array<{
      name: string;
      nameNode?: CodeNode;
      pattern: CodeNode;
      type?: CodeNode;
      value?: CodeNode;
      computed?: CodeNode;
    }> = [];
    for (const child of node.children) {
      if (child.field === 'name' && child.type === 'pattern') {
        const nameNode = child.children.find((c) => c.field === 'bound_identifier');
        found.push({ name: this.bare(nameNode), nameNode, pattern: child });
        continue;
      }
      const last = found[found.length - 1];
      if (!last) continue;
      if (child.type === 'type_annotation') last.type = child.children.find((c) => TYPES.test(c.type));
      else if (child.field === 'computed_value') last.computed = child;
      else if (child.field === 'value') last.value = child;
    }
    return found;
  }
  private property(node: CodeNode, type: SwiftType, isMain: boolean) {
    const wrapped = this.notesOn(node).find((note) => /\.self$/.test(this.say(note.given)))?.given;
    for (const { name, nameNode, type: written, value, computed } of this.pieces(node)) {
      if (!nameNode) continue;
      const known: SwiftValue = {
        type: written
          ? this.type(written)
          : wrapped && { k: 'named', name: this.say(wrapped).replace(/\.self$/, '') },
      };
      type.values[name] = known;
      const observed = node.children.find((child) => child.type === 'willset_didset_block');
      const before = this.from;
      if (computed && !isMain) {
        const box = this.add({
          whole: node,
          name: nameNode,
          own: `${type.name}.${name}`,
          kind: 'method',
          parentId: type.id,
          signature: `${name}${written ? `: ${this.flat(written)}` : ''}`,
          returns: written && this.flat(written),
        });
        known.id = box.id;
        this.from = box.id;
      }
      this.within(new Map(), () => {
        if (value) known.from = this.ex(value);
        if (computed) this.walkAll(computed);
        if (observed) this.walkAll(observed);
      });
      this.from = before;
    }
  }

  private function(node: CodeNode, type?: SwiftType, isMain = false) {
    const isPlain = /function_declaration$/.test(node.type);
    const nameNode = isPlain ? field(node, 'name') : undefined;
    const list = this.taken(node);
    const body =
      node.type === 'subscript_declaration'
        ? node.children.find((child) => child.type === 'computed_property')
        : field(node, 'body');
    const start = this.nameStart(node, nameNode);
    const name = isPlain
      ? this.text.slice(start.start, start.end).replace(/`/g, '')
      : node.type.replace('_declaration', '');
    if (!name) return;
    const isMaker = node.type === 'init_declaration';
    // Its own name and the names of what it takes come before what it gives.
    const returned = fields(node, 'name').filter((child) => child !== nameNode && TYPES.test(child.type));
    const gives = returned[returned.length - 1];
    const known: SwiftFunction = {
      name,
      params: this.typeParams(node),
      takes: list.takes,
      gives: isMaker && type ? { k: 'named', name: type.name } : this.type(gives),
    };
    (type?.functions ?? this.module.functions).push(known);
    if (type?.kind === 'protocol' && !body) return;
    const before = this.from;
    if (!isMain) {
      const box = this.add({
        whole: node,
        name: start,
        called: name,
        own: type ? `${type.name}.${name}` : name,
        kind: type ? 'method' : 'function',
        parentId: type?.id,
        params: list.params,
        returns: gives && this.flat(gives),
        signature: `${name}${
          node.type === 'deinit_declaration' ? '' : `(${list.said.join(', ')})`
        }${gives ? ` -> ${this.flat(gives)}` : ''}`,
        isAsync: this.isAsync(node, body),
      });
      known.id = box.id;
      this.from = box.id;
    }
    this.within(new Map(list.names), () => {
      for (const value of fields(node, 'default_value')) this.ex(value);
      if (body) this.walkAll(body);
    });
    this.from = before;
  }
  /** `init` and `==` have no name in the tree. */
  private nameStart(node: CodeNode, name: CodeNode | undefined): CodeNode {
    if (name?.type === 'simple_identifier') return name;
    const modifiers = node.children.find((child) => child.type === 'modifiers');
    const from = modifiers?.end ?? node.start;
    const rest = this.text.slice(from, node.end);
    const found =
      /^function|^protocol_function/.test(node.type) && /\bfunc\s+([^\s(<]+|[<>]=?|<<|<[^\s(]*)/.exec(rest);
    const at = found
      ? { index: found.index + found[0].length - (found[1]?.length ?? 0), length: found[1]?.length ?? 0 }
      : { index: Math.max(rest.search(/\b(init|deinit|subscript)\b/), 0), length: 0 };
    const length = at.length || (/^\w+/.exec(rest.slice(at.index))?.[0].length ?? 0);
    return {
      type: 'simple_identifier',
      start: from + at.index,
      end: from + at.index + length,
      children: [],
      parent: node,
    };
  }
  private isAsync(node: CodeNode, body: CodeNode | undefined) {
    const params = node.children.filter((child) => child.type === 'parameter');
    const from = params[params.length - 1]?.end ?? node.start;
    return /\)\s*async\b/.test(this.text.slice(from, body?.start ?? node.end));
  }
  private taken(node: CodeNode) {
    const takes: SwiftTaken[] = [];
    const params: Param[] = [];
    const said: string[] = [];
    const names = new Map<string, Ex>();
    for (const [index, child] of node.children.entries()) {
      if (child.type !== 'parameter') continue;
      const named = child.children.find((c) => c.field === 'name' && c.type === 'simple_identifier');
      const outside = field(child, 'external_name');
      const written = child.children.find((c) => c.field === 'name' && TYPES.test(c.type));
      const isRest = this.say(child).trimEnd().endsWith('...');
      const isOptional = node.children[index + 1]?.field === 'default_value';
      const name = this.say(named);
      const label = this.say(outside) || name;
      const type = this.type(written);
      const own: Ty = isRest ? { k: 'list', of: type } : type;
      takes.push({ label: label === '_' ? undefined : label, type: own, isOptional, isRest });
      params.push({
        name,
        type: `${this.flat(written)}${isRest ? '...' : ''}`,
        optional: isOptional || isRest,
      });
      const value = isOptional ? ` = ${this.flat(node.children[index + 1])}` : '';
      said.push(`${this.flat(child)}${value}`);
      names.set(name, { k: 'typed', type: own });
    }
    return { takes, params, names, said };
  }
  private typeParams(node: CodeNode): Record<string, Ty> {
    const found: Record<string, Ty> = {};
    for (const child of node.children.find((c) => c.type === 'type_parameters')?.children ?? []) {
      if (child.type !== 'type_parameter') continue;
      const name = child.children.find((c) => c.type === 'type_identifier');
      if (name) found[this.say(name)] = this.type(field(child, 'name'));
    }
    return found;
  }

  private add(input: {
    whole: CodeNode;
    name: CodeNode;
    called?: string;
    own: string;
    kind: SymbolKind;
    parentId?: SymbolId;
    signature: string;
    params?: Param[];
    returns?: string;
    isAsync?: boolean;
  }): SymbolNode {
    const { whole, signature } = input;
    const range = this.range(whole);
    const isPrivate = this.has(whole, 'private') || this.has(whole, 'fileprivate');
    const symbol: SymbolNode = {
      id: symbolId(this.path, this.names.take(input.own)),
      name: input.called ?? this.bare(input.name),
      kind: input.kind,
      path: this.path,
      range,
      nameRange: this.range(input.name),
      params: input.params ?? [],
      returns: input.returns,
      signature: signature.length > 240 ? `${signature.slice(0, 237)}...` : signature,
      doc: this.commentAbove(whole),
      exported: !input.own.includes('.') && !isPrivate,
      async: input.isAsync ?? false,
      lines: range.end.line - range.start.line + 1,
      parentId: input.parentId,
      bodyHash: this.hash(whole, this.say(input.name)),
    };
    this.module.symbols.push(symbol);
    return symbol;
  }
  private hash(node: CodeNode, ownName: string): string {
    const { tokens } = this.tree;
    let low = 0;
    let high = tokens.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tokens[middle]!.start < node.start) low = middle + 1;
      else high = middle;
    }
    const parts: string[] = [];
    for (let i = low; i < tokens.length && tokens[i]!.start < node.end; i++) {
      const { text } = tokens[i]!;
      const isForeign = tokens[i - 1]?.text === '.' && tokens[i - 2]?.text !== 'self';
      parts.push(text === ownName && !isForeign ? '\u0000' : text);
    }
    return hashText(parts.join(' '));
  }
  private commentAbove(node: CodeNode): string | undefined {
    const siblings = node.parent?.children ?? [];
    const { lines } = this.tree;
    const said: string[] = [];
    let below = lines.at(node.start).line;
    for (let i = siblings.indexOf(node) - 1; i >= 0; i--) {
      const comment = siblings[i]!;
      if (comment.type !== 'comment') break;
      const { line } = lines.at(comment.end);
      const isOwn =
        this.text.slice(this.text.lastIndexOf('\n', comment.start) + 1, comment.start).trim() === '';
      if (!isOwn || line < below - 1) break;
      below = lines.at(comment.start).line;
      const text = this.say(comment)
        .replace(/^\/\*+|\*+\/$/g, '')
        .replace(/^\s*(\*|\/\/+)[ \t]?/gm, '');
      // `// MARK: - Loading` is a heading for more than one thing.
      if (/^\s*(MARK|TODO|FIXME|swiftlint|swiftformat)\b/.test(text)) break;
      said.unshift(text.trim() === '' ? '' : text.trimEnd());
    }
    const text = said
      .join('\n')
      .replace(/^\s*- (Parameters?|Returns|Throws|Note|Important|Warning)\b[\s\S]*$/im, '')
      .replace(/``?([^`\n]+)``?/g, '$1')
      .trim();
    return /[a-z]/i.test(text) && text.includes(' ') ? firstSentence(text) : undefined;
  }

  private typeName(node: CodeNode | undefined): string {
    if (!node) return '';
    // `extension [Tea]` adds to every list of teas.
    if (node.type === 'array_type') return 'Array';
    if (node.type === 'dictionary_type') return 'Dictionary';
    const parts = node.children.filter((child) => child.type === 'type_identifier');
    return parts.length > 0 ? parts.map((part) => this.say(part)).join('.') : this.say(node);
  }
  private type(node: CodeNode | undefined): Ty {
    switch (node?.type) {
      case 'type_identifier':
        return { k: 'named', name: this.say(node) };
      case 'user_type': {
        const list = node.children.find((child) => child.type === 'type_arguments');
        const args = list && fields(list, 'name').map((arg) => this.type(arg));
        return { k: 'named', name: this.typeName(node), args };
      }
      case 'optional_type':
        return this.type(field(node, 'wrapped'));
      case 'array_type':
        return { k: 'list', of: this.type(field(node, 'name')) };
      case 'dictionary_type': {
        const [key, value] = fields(node, 'name');
        return { k: 'map', key: this.type(key), value: this.type(value) };
      }
      case 'function_type': {
        const list = field(node, 'params');
        const takes = (list?.children ?? []).map((item) =>
          this.type(item.type === 'tuple_type_item' ? item.children.find((c) => TYPES.test(c.type)) : item),
        );
        return { k: 'fn', takes, gives: this.type(field(node, 'name')) };
      }
      case 'tuple_type':
      case 'tuple_type_item': {
        // `(any Keeper)` is only one thing in brackets.
        const inner = node.children.filter(
          (child) => TYPES.test(child.type) || child.type === 'tuple_type_item',
        );
        return inner.length === 1 ? this.type(inner[0]) : NO_TYPE;
      }
      case 'existential_type':
      case 'opaque_type':
      case 'type_annotation':
      case 'metatype':
        return this.type(node.children.find((child) => TYPES.test(child.type)));
      default:
        return NO_TYPE;
    }
  }

  // Inside functions

  private within(names: Map<string, Ex>, run: () => void) {
    this.locals.push(names);
    run();
    this.locals.pop();
  }
  private local(name: string): Ex | undefined {
    for (let i = this.locals.length - 1; i >= 0; i--) {
      const known = this.locals[i]?.get(name);
      if (known) return known;
    }
    return undefined;
  }
  private make(name: CodeNode | undefined, ex: Ex) {
    if (name) this.locals[this.locals.length - 1]?.set(this.say(name), ex);
  }
  private use(ex: Ex, kind: SwiftUse['kind'], at: CodeNode, isHead = false): SwiftUse {
    const use: SwiftUse = { from: this.from, ex, kind, site: this.range(at), type: this.owner };
    if (isHead) use.isHead = true;
    this.module.uses.push(use);
    return use;
  }

  private walkAll(node: CodeNode) {
    for (const child of node.children) this.walk(child);
  }
  /** Names in `let (a, b)` and `case .brewed(let tea)`. */
  private bind(node: CodeNode, held?: { of: Ex; name: string }) {
    const inner = node.children.filter((child) => child.type === 'pattern');
    const own = node.children.find((child) => child.field === 'bound_identifier');
    if (own) this.make(own, UNKNOWN);
    for (const [at, child] of inner.entries()) {
      const name = child.children.find((c) => c.field === 'bound_identifier');
      if (name && held) this.make(name, { k: 'held', ...held, at });
      else {
        const [only] = child.children;
        // `for (key, value) in teas`
        if (!held && only?.type === 'simple_identifier' && child.children.length === 1)
          this.make(only, UNKNOWN);
        else this.bind(child);
      }
    }
  }
  private pattern(node: CodeNode, of: Ex) {
    const name = node.children.find((child) => child.type === 'simple_identifier' && !child.field);
    this.bind(node, name && { of, name: this.say(name) });
  }

  /** The conditions of `if`, `guard` and `while`, whose names are there for what follows. */
  private conditions(node: CodeNode) {
    const parts: CodeNode[] = [];
    for (const child of node.children) {
      if (child.type === 'statements' || child.type === 'else') break;
      if (child.type !== 'comment') parts.push(child);
    }
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (part.type === 'value_binding_pattern') continue;
      if (part.field === 'bound_identifier') {
        let next = parts[i + 1];
        let type: CodeNode | undefined;
        if (next?.type === 'type_annotation') {
          type = next;
          next = parts[i + 2];
          i++;
        }
        const from = type?.end ?? part.end;
        if (next && this.text.slice(from, next.start).includes('=')) {
          i++;
          const value = this.ex(next);
          this.make(part, type ? { k: 'typed', type: this.type(type) } : value);
        } else {
          // `if let model` is the same one, only there for sure.
          const name = this.say(part);
          this.make(part, this.local(name) ?? this.ex(part));
        }
        continue;
      }
      // `if case .brewed(let tea) = state`: the name of the case, what it holds, and what is looked at.
      const isCase = /\bcase\b[^=]*$/.test(this.text.slice(parts[i - 1]?.end ?? node.start, part.start));
      if (isCase) {
        const held = parts
          .slice(i + 1)
          .findIndex((other) => other.field === 'condition' && other.type !== 'pattern');
        const last = held === -1 ? undefined : parts[i + 1 + held];
        const of = last ? this.ex(last) : UNKNOWN;
        for (const other of parts.slice(i, held === -1 ? undefined : i + 1 + held)) {
          if (other.type === 'pattern')
            for (const [at, one] of [
              other,
              ...other.children.filter((c) => c.type === 'pattern'),
            ].entries()) {
              const name = one.children.find((c) => c.field === 'bound_identifier');
              if (name) this.make(name, { k: 'held', of, name: this.say(part), at: Math.max(at - 1, 0) });
            }
        }
        if (held === -1) return;
        i += 1 + held;
        continue;
      }
      this.ex(part);
    }
  }

  private walk(node: CodeNode | undefined): void {
    if (!node) return;
    switch (node.type) {
      case 'comment':
      case 'directive':
      case 'modifiers':
      case 'import_declaration':
      case 'typealias_declaration':
        return;
      case 'class_declaration':
      case 'protocol_declaration':
        // A type inside a function: its code counts as the function's.
        this.within(new Map(), () => {
          for (const member of field(node, 'body')?.children ?? []) this.walk(member);
        });
        return;
      case 'statements':
      case 'ERROR':
        this.walkAll(node);
        return;
      case 'property_declaration':
        for (const { nameNode, pattern, type, value, computed } of this.pieces(node)) {
          const from = value && this.ex(value);
          if (computed) this.within(new Map(), () => this.walkAll(computed));
          if (nameNode) this.make(nameNode, type ? { k: 'typed', type: this.type(type) } : (from ?? UNKNOWN));
          else this.bind(pattern);
        }
        return;
      case 'function_declaration':
      case 'init_declaration':
      case 'deinit_declaration':
      case 'subscript_declaration': {
        const list = this.taken(node);
        this.make(field(node, 'name'), UNKNOWN);
        this.within(new Map(list.names), () => {
          const body = field(node, 'body') ?? node.children.find((c) => c.type === 'computed_property');
          if (body) this.walkAll(body);
        });
        return;
      }
      case 'if_statement':
      case 'while_statement':
        this.within(new Map(), () => {
          this.conditions(node);
          this.branches(node);
        });
        return;
      case 'guard_statement':
        this.conditions(node);
        this.branches(node);
        return;
      case 'repeat_while_statement':
        this.branches(node);
        for (const child of node.children) if (child.field === 'condition') this.ex(child);
        return;
      case 'for_statement': {
        const list = field(node, 'collection');
        const item = field(node, 'item');
        const of = list ? this.ex(list) : UNKNOWN;
        this.within(new Map(), () => {
          const name = item?.children.find((child) => child.field === 'bound_identifier');
          if (name) this.make(name, { k: 'each', of });
          else if (item) this.bind(item);
          for (const child of node.children) {
            if (child === list || child === item) continue;
            this.walk(child);
          }
        });
        return;
      }
      case 'do_statement':
        for (const child of node.children) {
          if (child.type !== 'catch_block') this.within(new Map(), () => this.walk(child));
          else {
            this.within(new Map([['error', UNKNOWN]]), () => {
              const caught = field(child, 'error');
              if (caught) this.bind(caught);
              for (const inner of child.children) if (inner !== caught) this.walk(inner);
            });
          }
        }
        return;
      case 'switch_statement':
        this.choose(node);
        return;
      default:
        this.ex(node);
    }
  }
  private branches(node: CodeNode) {
    for (const child of node.children) {
      if (child.type === 'statements') this.within(new Map(), () => this.walkAll(child));
      else if (child.type === 'if_statement') this.walk(child);
    }
  }
  private choose(node: CodeNode) {
    const on = field(node, 'expr');
    const of = on ? this.ex(on) : UNKNOWN;
    for (const entry of node.children) {
      if (entry.type !== 'switch_entry') continue;
      this.within(new Map(), () => {
        for (const child of entry.children) {
          if (child.type === 'switch_pattern') {
            for (const one of child.children) if (one.type === 'pattern') this.pattern(one, of);
          } else this.walk(child);
        }
      });
    }
  }

  /** Goes through an expression, writes down what it uses, and says what it comes to. */
  private ex(node: CodeNode, isHead = false): Ex {
    switch (node.type) {
      case 'simple_identifier': {
        const name = this.bare(node);
        const known = this.local(name) ?? (/^\$[a-z_]/i.test(name) ? this.local(name.slice(1)) : undefined);
        if (known) return known;
        if (/^\$\d/.test(name)) return UNKNOWN;
        // `$teas` is the way to change `teas`, `_teas` the box it's kept in.
        const ex: Ex = { k: 'name', name: name.replace(/^\$/, '') };
        this.use(ex, 'uses', node, isHead);
        return ex;
      }
      case 'self_expression':
        return { k: 'self' };
      case 'super_expression':
        return { k: 'super' };
      case 'navigation_expression': {
        const target = field(node, 'target');
        const name = field(field(node, 'suffix'), 'suffix');
        if (!target || !name) return UNKNOWN;
        if (target.type === 'key_path_expression') return UNKNOWN;
        if (this.say(name) === 'self') return this.ex(target, isHead);
        const use = this.use(UNKNOWN, 'uses', name, isHead);
        use.ex = { k: 'select', of: this.target(target), name: this.bare(name) };
        return use.ex;
      }
      case 'call_expression':
        return this.call(node, isHead);
      case 'constructor_expression': {
        const made = field(node, 'constructed_type');
        const type = this.type(made);
        const isPlain = made?.type === 'user_type';
        const fn: Ex = isPlain ? { k: 'name', name: this.typeName(made) } : { k: 'typed', type };
        const call: Extract<Ex, { k: 'call' }> = { k: 'call', fn, args: [] };
        if (made && isPlain) this.use(call, 'calls', made, isHead);
        for (const child of node.children) if (child !== made) call.args.push(...this.args(child, call));
        return type.k === 'named' && type.args ? { k: 'typed', type } : call;
      }
      case 'prefix_expression': {
        const target = field(node, 'target');
        // `.green` and `.init()` belong to a type that's only known from around it.
        if (!target || this.text[node.start] === '.') return UNKNOWN;
        return this.ex(target);
      }
      case 'try_expression':
      case 'await_expression':
      case 'postfix_expression':
      case 'optional_chaining_expression': {
        const inner =
          field(node, 'expr') ??
          field(node, 'target') ??
          node.children.find((c) => c.type !== 'try_operator');
        return inner ? this.ex(inner, isHead) : UNKNOWN;
      }
      case 'tuple_expression': {
        const all = node.children.filter((child) => child.type !== 'comment' && child.field !== 'name');
        const made = all.map((child) => this.ex(child));
        return made.length === 1 ? (made[0] ?? UNKNOWN) : UNKNOWN;
      }
      case 'as_expression': {
        const value = field(node, 'expr');
        if (value) this.ex(value);
        return { k: 'typed', type: this.type(field(node, 'name')) };
      }
      case 'check_expression': {
        const value = field(node, 'target');
        if (value) this.ex(value);
        return { k: 'typed', type: { k: 'named', name: 'Bool' } };
      }
      case 'ternary_expression': {
        const condition = field(node, 'condition');
        if (condition) this.ex(condition);
        const [yes, no] = [field(node, 'if_true'), field(node, 'if_false')];
        return { k: 'either', a: yes ? this.ex(yes) : UNKNOWN, b: no ? this.ex(no) : UNKNOWN };
      }
      case 'nil_coalescing_expression': {
        const [value, other] = [field(node, 'value'), field(node, 'if_nil')];
        return {
          k: 'either',
          a: value ? this.ex(value) : UNKNOWN,
          b: other ? this.ex(other) : UNKNOWN,
        };
      }
      case 'array_literal': {
        const all = node.children.filter((child) => child.type !== 'comment').map((child) => this.ex(child));
        return all[0] ? { k: 'list', of: all[0] } : UNKNOWN;
      }
      case 'line_string_literal':
      case 'multi_line_string_literal':
      case 'raw_string_literal':
        for (const child of node.children) {
          const value = child.type === 'interpolated_expression' ? child : undefined;
          for (const inner of value?.children ?? []) {
            if (inner.field === 'value') this.ex(inner);
          }
        }
        return { k: 'typed', type: { k: 'named', name: 'String' } };
      case 'integer_literal':
        return { k: 'typed', type: { k: 'named', name: 'Int' } };
      case 'real_literal':
        return { k: 'typed', type: { k: 'named', name: 'Double' } };
      case 'boolean_literal':
        return { k: 'typed', type: { k: 'named', name: 'Bool' } };
      case 'lambda_literal':
        return this.lambda(node, undefined);
      case 'if_statement':
      case 'switch_statement':
      case 'do_statement':
        this.walk(node);
        return UNKNOWN;
      case 'macro_invocation':
      case 'comment':
      case 'type_annotation':
        return UNKNOWN;
      default:
        if (TYPES.test(node.type)) return UNKNOWN;
        for (const child of node.children) this.walk(child);
        return UNKNOWN;
    }
  }
  /** `Shelf<Tea>.make()` starts with a type. */
  private target(node: CodeNode): Ex {
    if (!TYPES.test(node.type)) return this.ex(node, true);
    const type = this.type(node);
    if (type.k !== 'named') return { k: 'typed', type };
    const ex: Ex = { k: 'name', name: type.name };
    this.use(ex, 'uses', node, true);
    return ex;
  }

  private call(node: CodeNode, isHead: boolean): Ex {
    const [fn, ...rest] = node.children.filter((child) => child.type !== 'comment');
    if (!fn) return UNKNOWN;
    const list = rest[0]?.children.find((child) => child.type === 'value_arguments');
    // `teas[0]`
    if (list && this.text[list.start] === '[') {
      const of = this.ex(fn, isHead);
      for (const child of rest) this.args(child, undefined);
      return { k: 'index', of };
    }
    // `[Tea]()`
    if (fn.type === 'array_literal' && fn.children.length === 1) {
      return { k: 'typed', type: { k: 'list', of: { k: 'named', name: this.say(fn.children[0]) } } };
    }
    if (fn.type === 'dictionary_literal') return UNKNOWN;
    const made: Extract<Ex, { k: 'call' }> = { k: 'call', fn: UNKNOWN, args: [] };
    if (fn.type === 'simple_identifier') {
      const name = this.bare(fn);
      const known = this.local(name);
      if (known) made.fn = known;
      else {
        made.fn = { k: 'name', name };
        this.use(made, 'calls', fn, isHead);
      }
    } else if (fn.type === 'navigation_expression') {
      const target = field(fn, 'target');
      const name = field(field(fn, 'suffix'), 'suffix');
      if (target && name && target.type !== 'key_path_expression') {
        this.use(made, 'calls', name, isHead);
        made.fn = { k: 'select', of: this.target(target), name: this.bare(name) };
      }
    } else if (fn.type !== 'prefix_expression') made.fn = this.ex(fn);
    for (const child of rest) made.args.push(...this.args(child, made));
    return made;
  }
  private args(suffix: CodeNode, call: Extract<Ex, { k: 'call' }> | undefined): Arg[] {
    const found: Arg[] = [];
    let label: string | undefined;
    const add = (node: CodeNode, isTrailing: boolean, name = label) => {
      const arg = (call?.args.length ?? 0) + found.length;
      const ex = node.type === 'lambda_literal' ? this.lambda(node, call && { call, arg }) : this.ex(node);
      found.push({ label: name, ex, ...(isTrailing ? { isTrailing: true as const } : {}) });
      label = undefined;
    };
    for (const child of suffix.children) {
      if (child.type === 'value_arguments') {
        for (const one of child.children) {
          if (one.type !== 'value_argument') continue;
          const value = field(one, 'value');
          const name = this.say(field(one, 'name')).replace(/\s/g, '') || undefined;
          if (value) add(value, false, name);
          else for (const inner of one.children) if (inner.field !== 'name') this.ex(inner);
        }
      } else if (child.type === 'simple_identifier' && child.field === 'name') label = this.say(child);
      else if (child.type === 'lambda_literal') add(child, true);
    }
    return found;
  }
  private lambda(node: CodeNode, given: { call: Extract<Ex, { k: 'call' }>; arg: number } | undefined): Ex {
    const names = new Map<string, Ex>();
    const list = field(node, 'type')?.children.find((c) => c.type === 'lambda_function_type_parameters');
    const hand = (at: number): Ex => (given ? { k: 'given', ...given, at } : UNKNOWN);
    for (const [at, one] of (list?.children ?? []).filter((c) => c.type === 'lambda_parameter').entries()) {
      const name = one.children.find((c) => c.type === 'simple_identifier');
      const type = one.children.find((c) => TYPES.test(c.type));
      const ex: Ex = type ? { k: 'typed', type: this.type(type) } : hand(at);
      names.set(this.say(name).replace(/^\$/, ''), ex);
    }
    if (!list) for (const at of [0, 1, 2]) names.set(`$${at}`, hand(at));
    const body = node.children.find((child) => child.type === 'statements');
    const inside = (body?.children ?? []).filter((child) => child.type !== 'comment');
    let gives: Ex | undefined;
    this.within(names, () => {
      const [only] = inside;
      if (only && inside.length === 1 && /_expression$|_literal$|^simple_identifier$/.test(only.type))
        gives = this.ex(only);
      else for (const child of inside) this.walk(child);
    });
    return { k: 'lambda', gives };
  }
}

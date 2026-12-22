/**
 * Boxes in one Java file, and everything needed later to follow its calls. Names made inside a
 * method are followed here, while going through it. Everything else is looked up in `links.ts`.
 */
import type { Param, ProjectPath, Range, SymbolId, SymbolKind, SymbolNode, WireKind } from '../../../shared';
import { symbolId } from '../../../shared';
import { firstSentence, hashText, Names } from '../text';
import { type CodeNode, type CodeTree, field, fields } from '../tree';

/** Where a type was written, because that decides what its names mean. */
export interface Place {
  file: ProjectPath;
  /** Id of the class around it. */
  type?: SymbolId;
}
export type Ty =
  /** `Tea`, `Shelf.Size`, `shop.tea.Tea`. With `at` when it stands somewhere else than it was written. */
  | { k: 'named'; name: string; args?: Ty[]; at?: Place }
  /** `T` in `class Shelf<T extends Tea>`. */
  | { k: 'param'; name: string; limit?: Ty }
  | { k: 'list'; of: Ty }
  /** `int` and friends. */
  | { k: 'plain'; name: string }
  | { k: 'unknown' };

/** An expression, reduced to what can be followed. */
export type Ex =
  /** A field, a class or a package. */
  | { k: 'name'; name: string }
  | { k: 'this' }
  | { k: 'super' }
  | { k: 'select'; of: Ex; name: string }
  /** Without `of` it's a method of a class around this place. */
  | { k: 'call'; of?: Ex; name: string; args: Ex[] }
  | { k: 'new'; type: Ty; args: Ex[] }
  /** Whatever gives a value of a known type. */
  | { k: 'typed'; type: Ty }
  | { k: 'index'; of: Ex }
  /** What `for (Tea tea : teas)` hands out. */
  | { k: 'each'; of: Ex }
  | { k: 'either'; a: Ex; b: Ex }
  | { k: 'lambda'; count: number; gives?: Ex }
  /** `Tea::pour` */
  | { k: 'method'; of: Ex; name: string }
  /** The parameter of a lambda: the first one of the second thing given to a call. */
  | { k: 'given'; call: Extract<Ex, { k: 'call' }>; arg: number; at: number }
  | { k: 'unknown' };
const UNKNOWN: Ex = { k: 'unknown' };
const NO_TYPE: Ty = { k: 'unknown' };

export interface JavaMethod {
  /** Missing when an interface only describes it. */
  id?: SymbolId;
  name: string;
  params: string[];
  takes: Ty[];
  hasRest: boolean;
  gives: Ty;
}
export interface JavaType {
  id: SymbolId;
  /** `Shelf.Size` */
  name: string;
  outer?: SymbolId;
  kind: 'class' | 'interface' | 'enum' | 'record';
  params: Ty[];
  /** What it extends comes first. */
  supers: Ty[];
  fields: Record<string, Ty>;
  methods: JavaMethod[];
}
export interface JavaUse {
  from: SymbolId;
  ex: Ex;
  kind: Extract<WireKind, 'calls' | 'uses' | 'creates' | 'extends'>;
  site: Range;
  /** The class around it. */
  type?: SymbolId;
  /** `Names` in `Names.of()`: only counts when the use right before it led nowhere. */
  head?: true;
}
export interface JavaModule {
  path: ProjectPath;
  package: string;
  symbols: SymbolNode[];
  types: JavaType[];
  imports: Array<{ name: string; isStatic: boolean; isAll: boolean }>;
  uses: JavaUse[];
  lines: number;
  shape: string;
  problem?: string;
}

export const readJava = (path: ProjectPath, tree: CodeTree): JavaModule => new Reader(path, tree).read();

const TYPES: Record<string, JavaType['kind']> = {
  class_declaration: 'class',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
  record_declaration: 'record',
  annotation_type_declaration: 'interface',
};
const SCOPES = new Set(
  `block constructor_body for_statement enhanced_for_statement try_with_resources_statement catch_clause
  switch_block_statement_group switch_rule`.split(/\s+/),
);

class Reader {
  private module: JavaModule;
  private names = new Names();
  private text: string;
  private locals: Array<Map<string, Ex>> = [];
  private typeNames: Array<Map<string, Ty>> = [];
  /** Methods written inside of an expression: `new Runnable() { public void run() {} }`. */
  private hidden: Array<Set<string>> = [];
  private from: SymbolId;
  private owner: JavaType | undefined;

  constructor(
    private path: ProjectPath,
    private tree: CodeTree,
  ) {
    this.text = tree.text;
    this.from = path;
    this.module = {
      path,
      package: '',
      symbols: [],
      types: [],
      imports: [],
      uses: [],
      lines: tree.lines.count,
      shape: '',
      problem: tree.problem,
    };
  }

  read(): JavaModule {
    const { module } = this;
    for (const node of this.tree.root.children) {
      if (node.type === 'package_declaration') {
        module.package = this.flat(node.children.find((c) => /identifier$/.test(c.type))).replace(/\s/g, '');
      } else if (node.type === 'import_declaration') {
        const name = this.flat(node.children.find((c) => /identifier$/.test(c.type))).replace(/\s/g, '');
        module.imports.push({
          name,
          isStatic: /^import\s+static\b/.test(this.say(node)),
          isAll: node.children.some((child) => child.type === 'asterisk'),
        });
      } else if (TYPES[node.type]) this.typed(node, undefined, undefined);
    }
    module.shape = hashText(JSON.stringify([module.package, module.imports, module.types]));
    return module;
  }

  private say(node: CodeNode | undefined) {
    return node ? this.text.slice(node.start, node.end) : '';
  }
  private flat(node: CodeNode | undefined) {
    return this.say(node).replace(/\s+/g, ' ').trim();
  }
  private range(node: CodeNode): Range {
    return this.tree.lines.range(node.start, node.end);
  }
  private has(node: CodeNode, word: string) {
    const modifiers = node.children.find((child) => child.type === 'modifiers');
    if (!modifiers) return false;
    const plain = modifiers.children.reduceRight(
      (text, child) => text.slice(0, child.start - modifiers.start) + text.slice(child.end - modifiers.start),
      this.say(modifiers),
    );
    return new RegExp(`\\b${word}\\b`).test(plain);
  }

  // Classes

  private typed(node: CodeNode, outer: JavaType | undefined, parent: SymbolNode | undefined) {
    const kind = TYPES[node.type];
    const name = field(node, 'name');
    const body = field(node, 'body');
    if (!kind || !name) return;
    const word = node.type === 'annotation_type_declaration' ? '@interface' : kind;
    const own = outer ? `${outer.name}.${this.say(name)}` : this.say(name);
    const list = field(node, 'parameters');
    const box = this.add({
      whole: node,
      name,
      own,
      kind: kind === 'interface' ? 'type' : 'class',
      parent,
      signature: `${word} ${this.say(name)}${this.flat(field(node, 'type_parameters'))}${this.flat(list)}`,
      params: list ? this.taken(list).params : [],
    });
    const params = this.typeParams(node);
    this.typeNames.push(params);
    const heads = [
      field(node, 'superclass'),
      field(node, 'interfaces'),
      ...node.children.filter((child) => child.type === 'extends_interfaces'),
    ].flatMap((head) => head?.children ?? []);
    const supers = heads.flatMap((head) => (head.type === 'type_list' ? head.children : [head]));
    const type: JavaType = {
      id: box.id,
      name: own,
      outer: outer?.id,
      kind,
      params: [...params.values()],
      supers: supers.filter((at) => at.type !== 'comment').map((at) => this.type(at)),
      fields: {},
      methods: [],
    };
    this.module.types.push(type);
    const [before, beforeOwner] = [this.from, this.owner];
    this.from = box.id;
    // What it extends is looked up from outside of it.
    for (const at of supers) {
      if (at.type === 'comment') continue;
      this.use({ k: 'typed', type: this.type(at) }, 'extends', lastName(at));
    }
    this.owner = type;
    if (list)
      for (const [index, param] of this.taken(list).params.entries())
        type.fields[param.name] = this.taken(list).takes[index] ?? NO_TYPE;
    const members = (body?.children ?? []).flatMap((child) =>
      child.type === 'enum_body_declarations' ? child.children : [child],
    );
    for (const member of members) {
      if (member.type === 'enum_constant')
        type.fields[this.say(field(member, 'name'))] = { k: 'named', name: own };
      if (member.type !== 'field_declaration' && member.type !== 'constant_declaration') continue;
      for (const one of fields(member, 'declarator')) {
        type.fields[this.say(field(one, 'name'))] = this.sized(this.type(field(member, 'type')), one);
      }
    }
    const inside = new Map<CodeNode, { box?: SymbolNode; method: ReturnType<Reader['taken']> }>();
    for (const member of members) {
      if (!/^(method|constructor|compact_constructor)_declaration$/.test(member.type)) continue;
      const made = this.method(member, type, box);
      if (made) inside.set(member, made);
    }
    for (const member of members) this.member(member, type, box, inside);
    this.typeNames.pop();
    this.from = before;
    this.owner = beforeOwner;
  }
  /** `int a[]` */
  private sized(type: Ty, declarator: CodeNode): Ty {
    return field(declarator, 'dimensions') ? { k: 'list', of: type } : type;
  }

  private method(node: CodeNode, type: JavaType, parent: SymbolNode) {
    const nameNode = field(node, 'name');
    if (!nameNode) return undefined;
    const isMaker = node.type !== 'method_declaration';
    const list = field(node, 'parameters');
    const body = field(node, 'body');
    const known = this.typeParams(node);
    this.typeNames.push(known);
    const taken = this.taken(list);
    const written = field(node, 'type');
    const gives: Ty = isMaker ? { k: 'named', name: type.name } : this.sized(this.type(written), node);
    const isDescribed = type.kind === 'interface' && !body;
    const name = isMaker ? 'constructor' : this.say(nameNode);
    const returns = isMaker ? undefined : this.flat(written);
    const box = isDescribed
      ? undefined
      : this.add({
          whole: node,
          name: nameNode,
          called: name,
          own: `${type.name}.${name}`,
          kind: 'method',
          parent,
          params: taken.params,
          returns: returns === 'void' ? undefined : returns,
          signature: `${this.say(nameNode)}${this.flat(list)}${returns ? `: ${returns}` : ''}`,
        });
    type.methods.push({
      id: box?.id,
      name,
      params: [...known.keys()],
      takes: taken.takes,
      hasRest: taken.hasRest,
      gives,
    });
    this.typeNames.pop();
    return { box, method: taken };
  }

  private member(
    node: CodeNode,
    type: JavaType,
    box: SymbolNode,
    methods: Map<CodeNode, { box?: SymbolNode; method: ReturnType<Reader['taken']> }>,
  ) {
    if (TYPES[node.type]) return this.typed(node, type, box);
    const made = methods.get(node);
    if (made?.box) {
      this.from = made.box.id;
      this.typeNames.push(this.typeParams(node));
      this.within(new Map(made.method.names), () => this.walk(field(node, 'body')));
      this.typeNames.pop();
      this.from = box.id;
      return;
    }
    if (made) return;
    if (node.type === 'enum_constant') {
      const args = field(node, 'arguments');
      this.within(new Map(), () => {
        if (args) this.readAll(args);
        this.nameless(field(node, 'body'));
      });
      return;
    }
    if (node.type === 'field_declaration' || node.type === 'constant_declaration') {
      this.within(new Map(), () => {
        for (const one of fields(node, 'declarator')) {
          const value = field(one, 'value');
          if (value) this.ex(value);
        }
      });
      return;
    }
    if (node.type === 'static_initializer' || node.type === 'block') {
      this.within(new Map(), () => {
        for (const child of node.type === 'block' ? [node] : node.children) this.walk(child);
      });
    }
  }
  /** A class without a name belongs to the method it's written in. */
  private nameless(body: CodeNode | undefined) {
    if (!body) return;
    const own = new Set(
      body.children.filter((c) => c.type === 'method_declaration').map((c) => this.say(field(c, 'name'))),
    );
    const names = new Map<string, Ex>();
    for (const member of body.children) {
      if (member.type !== 'field_declaration') continue;
      for (const one of fields(member, 'declarator')) {
        const type = this.sized(this.type(field(member, 'type')), one);
        names.set(this.say(field(one, 'name')), { k: 'typed', type });
      }
    }
    this.hidden.push(own);
    this.within(names, () => {
      for (const member of body.children) {
        if (member.type === 'method_declaration') {
          this.typeNames.push(this.typeParams(member));
          const { names: taken } = this.taken(field(member, 'parameters'));
          this.within(new Map(taken), () => this.walk(field(member, 'body')));
          this.typeNames.pop();
        } else if (member.type === 'field_declaration') {
          for (const one of fields(member, 'declarator')) {
            const value = field(one, 'value');
            if (value) this.ex(value);
          }
        } else if (member.type === 'block') this.walk(member);
      }
    });
    this.hidden.pop();
  }

  private add(input: {
    whole: CodeNode;
    name: CodeNode;
    called?: string;
    own: string;
    kind: SymbolKind;
    parent?: SymbolNode;
    signature: string;
    params?: Param[];
    returns?: string;
  }): SymbolNode {
    const { whole, signature } = input;
    const range = this.range(whole);
    const isPrivate = this.has(whole, 'private') || this.has(whole, 'protected');
    const symbol: SymbolNode = {
      id: symbolId(this.path, this.names.take(input.own)),
      name: input.called ?? this.say(input.name),
      kind: input.kind,
      path: this.path,
      range,
      nameRange: this.range(input.name),
      params: input.params ?? [],
      returns: input.returns,
      signature: signature.length > 240 ? `${signature.slice(0, 237)}...` : signature,
      doc: this.commentAbove(whole),
      exported: !input.parent && !isPrivate,
      async: false,
      lines: range.end.line - range.start.line + 1,
      parentId: input.parent?.id,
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
      const isForeign = tokens[i - 1]?.text === '.' && tokens[i - 2]?.text !== 'this';
      parts.push(text === ownName && !isForeign ? '\u0000' : text);
    }
    return hashText(parts.join(' '));
  }
  private commentAbove(node: CodeNode): string | undefined {
    const siblings = node.parent?.children ?? [];
    const comment = siblings[siblings.indexOf(node) - 1];
    if (comment?.type !== 'comment') return undefined;
    if (this.tree.lines.at(comment.end).line < this.tree.lines.at(node.start).line - 1) return undefined;
    const text = this.say(comment)
      .replace(/^\/\*+|\*+\/$/g, '')
      .replace(/^\s*(\*|\/\/+)[ \t]?/gm, '')
      .replace(/\n\s*@\w[\s\S]*$/, '')
      .replace(/\{@\w+\s+([^}]*)\}/g, '$1')
      .replace(/<\/?(?:p|br|li|ul|ol|pre|div)\b[^>]*>/g, ' ')
      .replace(/<\/?[a-zA-Z][^>]*>/g, '')
      .replace(/&(lt|gt|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', amp: '&' })[name] ?? '')
      .trim();
    return /[a-z]/i.test(text) && text.includes(' ') && !text.startsWith('@')
      ? firstSentence(text)
      : undefined;
  }

  // Types

  private typeParams(node: CodeNode): Map<string, Ty> {
    const found = new Map<string, Ty>();
    for (const child of field(node, 'type_parameters')?.children ?? []) {
      if (child.type !== 'type_parameter') continue;
      const name = this.say(child.children.find((c) => c.type === 'type_identifier'));
      const bound = child.children.find((c) => c.type === 'type_bound')?.children[0];
      // `T extends Comparable<T>` would go round and round.
      found.set(name, { k: 'param', name, limit: bound && { k: 'named', name: this.typeName(bound) } });
    }
    return found;
  }
  private typeName(node: CodeNode): string {
    const at = node.type === 'generic_type' ? (node.children[0] ?? node) : node;
    return this.say(at).replace(/\s|@\w+/g, '');
  }
  private taken(list: CodeNode | undefined) {
    const takes: Ty[] = [];
    const params: Param[] = [];
    const names = new Map<string, Ex>();
    let hasRest = false;
    for (const child of list?.children ?? []) {
      const isRest = child.type === 'spread_parameter';
      if (child.type !== 'formal_parameter' && !isRest) continue;
      const declarator = isRest ? child.children.find((c) => c.type === 'variable_declarator') : child;
      const written = isRest
        ? child.children.find((c) => c !== declarator && c.type !== 'modifiers' && c.type !== 'comment')
        : field(child, 'type');
      const name = this.say(declarator && field(declarator, 'name'));
      const type = this.sized(this.type(written), child);
      const own: Ty = isRest ? { k: 'list', of: type } : type;
      hasRest ||= isRest;
      takes.push(own);
      params.push({ name, type: `${this.flat(written)}${isRest ? '...' : ''}`, optional: isRest });
      names.set(name, { k: 'typed', type: own });
    }
    return { takes, params, names, hasRest };
  }

  private type(node: CodeNode | undefined): Ty {
    switch (node?.type) {
      case 'type_identifier': {
        const name = this.say(node);
        for (let i = this.typeNames.length - 1; i >= 0; i--) {
          const known = this.typeNames[i]?.get(name);
          if (known) return known;
        }
        return { k: 'named', name };
      }
      case 'scoped_type_identifier':
        return { k: 'named', name: this.typeName(node) };
      case 'generic_type': {
        const [of, list] = [node.children[0], node.children.find((child) => child.type === 'type_arguments')];
        const type = this.type(of);
        const args = (list?.children ?? []).filter((child) => child.type !== 'comment');
        return type.k === 'named' ? { ...type, args: args.map((arg) => this.type(arg)) } : type;
      }
      case 'array_type':
        return { k: 'list', of: this.type(field(node, 'element')) };
      case 'annotated_type':
      case 'wildcard':
      case 'catch_type': {
        const inner = node.children.filter((child) => /type|identifier/.test(child.type));
        const isLower = node.type === 'wildcard' && /^\?\s*super\b/.test(this.say(node));
        const last = inner[inner.length - 1];
        return last && !isLower && (node.type !== 'catch_type' || inner.length === 1)
          ? this.type(last)
          : NO_TYPE;
      }
      case 'integral_type':
      case 'floating_point_type':
      case 'boolean_type':
      case 'void_type':
        return { k: 'plain', name: this.say(node) };
      default:
        return NO_TYPE;
    }
  }

  // Inside methods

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
  private use(ex: Ex, kind: JavaUse['kind'], at: CodeNode): JavaUse {
    const use: JavaUse = { from: this.from, ex, kind, site: this.range(at), type: this.owner?.id };
    this.module.uses.push(use);
    return use;
  }
  private readAll(list: CodeNode | undefined): Ex[] {
    return (list?.children ?? []).filter((child) => child.type !== 'comment').map((child) => this.ex(child));
  }
  private isVar(type: CodeNode | undefined) {
    return type?.type === 'type_identifier' && this.say(type) === 'var';
  }

  private walk(node: CodeNode | undefined): void {
    if (!node) return;
    if (SCOPES.has(node.type)) {
      this.within(new Map(), () => this.inside(node));
      return;
    }
    switch (node.type) {
      case 'comment':
      case 'break_statement':
      case 'continue_statement':
      case 'modifiers':
        return;
      case 'local_variable_declaration': {
        const type = field(node, 'type');
        for (const one of fields(node, 'declarator')) {
          const value = field(one, 'value');
          const ex = value ? this.ex(value) : UNKNOWN;
          this.make(
            field(one, 'name'),
            this.isVar(type) ? ex : { k: 'typed', type: this.sized(this.type(type), one) },
          );
        }
        return;
      }
      case 'labeled_statement':
        this.walk(node.children[node.children.length - 1]);
        return;
      case 'explicit_constructor_invocation': {
        const args = this.readAll(field(node, 'arguments'));
        const maker = field(node, 'constructor');
        const of: Ex = maker?.type === 'super' ? { k: 'super' } : { k: 'this' };
        if (maker) this.use({ k: 'call', of, name: 'constructor', args }, 'calls', maker);
        return;
      }
      case 'expression_statement':
      case 'return_statement':
      case 'yield_statement':
      case 'throw_statement':
      case 'if_statement':
      case 'while_statement':
      case 'do_statement':
      case 'try_statement':
      case 'finally_clause':
      case 'synchronized_statement':
      case 'assert_statement':
      case 'switch_block':
      case 'resource_specification':
      case 'ERROR':
        for (const child of node.children) this.walk(child);
        return;
      default:
        if (TYPES[node.type]) this.localType(node);
        else this.ex(node);
    }
  }
  /** A class inside a method: its code counts as the method's. */
  private localType(node: CodeNode) {
    this.typeNames[this.typeNames.length - 1]?.set(this.say(field(node, 'name')), NO_TYPE);
    this.nameless(field(node, 'body'));
  }
  private inside(node: CodeNode) {
    if (node.type === 'enhanced_for_statement') {
      const value = field(node, 'value');
      const type = field(node, 'type');
      const of = value ? this.ex(value) : UNKNOWN;
      this.make(
        field(node, 'name'),
        this.isVar(type) ? { k: 'each', of } : { k: 'typed', type: this.type(type) },
      );
      this.walk(field(node, 'body'));
      return;
    }
    for (const child of node.children) {
      if (child.type === 'catch_formal_parameter') {
        const type = child.children.find((c) => c.type === 'catch_type');
        this.make(field(child, 'name'), { k: 'typed', type: this.type(type) });
      } else if (child.type === 'resource_specification') {
        for (const one of child.children) {
          if (one.type !== 'resource') continue;
          const value = field(one, 'value');
          const type = field(one, 'type');
          const ex = value ? this.ex(value) : UNKNOWN;
          if (type)
            this.make(field(one, 'name'), this.isVar(type) ? ex : { k: 'typed', type: this.type(type) });
          else for (const inner of one.children) this.ex(inner);
        }
      } else this.walk(child);
    }
  }

  /** `Tea tea` in `instanceof` and in `case`. */
  private pattern(node: CodeNode) {
    if (node.type === 'type_pattern' || node.type === 'record_pattern_component') {
      const name = node.children.find((child) => child.type === 'identifier');
      const type = node.children.find((child) => child !== name && child.type !== 'modifiers');
      if (name && type) this.make(name, this.isVar(type) ? UNKNOWN : { k: 'typed', type: this.type(type) });
      return;
    }
    for (const child of node.children) this.pattern(child);
  }

  /** Goes through an expression, writes down what it uses, and says what it comes to. */
  private ex(node: CodeNode, isHead = false): Ex {
    switch (node.type) {
      case 'identifier': {
        const known = this.local(this.say(node));
        if (known) return known;
        const ex: Ex = { k: 'name', name: this.say(node) };
        const use = this.use(ex, 'uses', node);
        if (isHead) use.head = true;
        return ex;
      }
      case 'this':
        return { k: 'this' };
      case 'super':
        return { k: 'super' };
      case 'parenthesized_expression': {
        const inner = node.children.find((child) => child.type !== 'comment');
        return inner ? this.ex(inner) : UNKNOWN;
      }
      case 'field_access': {
        const object = field(node, 'object');
        const name = field(node, 'field');
        if (!object || !name) return UNKNOWN;
        // `Shelf.this`
        if (name.type === 'this') {
          return { k: 'typed', type: { k: 'named', name: this.say(object).replace(/\s/g, '') } };
        }
        const use = this.use(UNKNOWN, 'uses', name);
        use.ex = { k: 'select', of: this.ex(object, true), name: this.say(name) };
        if (isHead) use.head = true;
        return use.ex;
      }
      case 'method_invocation':
        return this.call(node);
      case 'object_creation_expression': {
        const type = field(node, 'type');
        const made: Ex = { k: 'new', type: this.type(type), args: [] };
        if (type) this.use(made, 'creates', lastName(type));
        for (const child of node.children) {
          if (child === type || child.type === 'class_body' || child.type === 'type_arguments') continue;
          if (child.type === 'argument_list') made.args = this.arguments(child, undefined);
          else if (child.type !== 'comment') this.ex(child);
        }
        this.nameless(node.children.find((child) => child.type === 'class_body'));
        return made;
      }
      case 'array_creation_expression': {
        for (const child of node.children) {
          if (child.field !== 'type' && child.type !== 'dimensions') this.ex(child);
        }
        const deep = node.children.filter((child) => child.type === 'dimensions_expr').length;
        const empty =
          this.say(node.children.find((child) => child.type === 'dimensions')).split('[').length - 1;
        let type = this.type(field(node, 'type'));
        for (let i = 0; i < deep + empty; i++) type = { k: 'list', of: type };
        return { k: 'typed', type };
      }
      case 'array_access': {
        const array = field(node, 'array');
        const index = field(node, 'index');
        const of = array ? this.ex(array) : UNKNOWN;
        if (index) this.ex(index);
        return { k: 'index', of };
      }
      case 'cast_expression': {
        const value = field(node, 'value');
        if (value) this.ex(value);
        return { k: 'typed', type: this.type(field(node, 'type')) };
      }
      case 'instanceof_expression': {
        const left = field(node, 'left');
        if (left) this.ex(left);
        const name = field(node, 'name');
        if (name) this.make(name, { k: 'typed', type: this.type(field(node, 'right')) });
        const pattern = field(node, 'pattern') ?? node.children.find((child) => /pattern$/.test(child.type));
        if (pattern) this.pattern(pattern);
        return { k: 'typed', type: { k: 'plain', name: 'boolean' } };
      }
      case 'ternary_expression': {
        const condition = field(node, 'condition');
        if (condition) this.ex(condition);
        const [yes, no] = [field(node, 'consequence'), field(node, 'alternative')];
        return { k: 'either', a: yes ? this.ex(yes) : UNKNOWN, b: no ? this.ex(no) : UNKNOWN };
      }
      case 'assignment_expression': {
        const left = field(node, 'left');
        const right = field(node, 'right');
        const of = left ? this.ex(left) : UNKNOWN;
        if (right) this.ex(right);
        return of;
      }
      case 'switch_expression': {
        const condition = field(node, 'condition');
        if (condition) this.ex(condition);
        this.walk(field(node, 'body'));
        return UNKNOWN;
      }
      case 'switch_label':
        for (const child of node.children) {
          if (child.type === 'pattern') this.pattern(child);
          else if (child.type === 'guard') this.readAll(child);
          // A bare name in `case` is a constant of the enum.
          else if (child.type !== 'identifier' && child.type !== 'comment') this.ex(child);
        }
        return UNKNOWN;
      case 'lambda_expression':
        return this.lambda(node, undefined);
      case 'method_reference':
        return this.reference(node);
      case 'string_literal':
        return { k: 'typed', type: { k: 'named', name: 'String' } };
      case 'character_literal':
        return { k: 'typed', type: { k: 'plain', name: 'char' } };
      case 'true':
      case 'false':
        return { k: 'typed', type: { k: 'plain', name: 'boolean' } };
      case 'decimal_integer_literal':
      case 'hex_integer_literal':
      case 'binary_integer_literal':
      case 'octal_integer_literal':
        return { k: 'typed', type: { k: 'plain', name: /[lL]$/.test(this.say(node)) ? 'long' : 'int' } };
      case 'decimal_floating_point_literal':
        return { k: 'typed', type: { k: 'plain', name: /[fF]$/.test(this.say(node)) ? 'float' : 'double' } };
      case 'class_literal':
        return { k: 'typed', type: { k: 'named', name: 'Class', args: [this.type(node.children[0])] } };
      case 'binary_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        const a = left ? this.ex(left) : UNKNOWN;
        const b = right ? this.ex(right) : UNKNOWN;
        const op = left && right ? this.text.slice(left.end, right.start).trim() : '';
        if (/^(&&|\|\||[=!<>]=?)$/.test(op)) return { k: 'typed', type: { k: 'plain', name: 'boolean' } };
        const isText = [a, b].some(
          (ex) => ex.k === 'typed' && ex.type.k === 'named' && ex.type.name === 'String',
        );
        if (op === '+' && isText) return { k: 'typed', type: { k: 'named', name: 'String' } };
        // Shifting and counting keep the size of what's on the left.
        return a.k === 'typed' && a.type.k === 'plain' && b.k === 'typed' && b.type.k === 'plain'
          ? wider(a, b)
          : UNKNOWN;
      }
      case 'unary_expression': {
        const operand = field(node, 'operand');
        const of = operand ? this.ex(operand) : UNKNOWN;
        return this.text[node.start] === '!' ? { k: 'typed', type: { k: 'plain', name: 'boolean' } } : of;
      }
      case 'update_expression': {
        const [only] = node.children;
        return only ? this.ex(only) : UNKNOWN;
      }
      case 'block':
        this.walk(node);
        return UNKNOWN;
      case 'comment':
        return UNKNOWN;
      default:
        for (const child of node.children) this.walk(child);
        return UNKNOWN;
    }
  }

  private call(node: CodeNode): Ex {
    const name = field(node, 'name');
    const list = field(node, 'arguments');
    const object = field(node, 'object');
    if (!name) return UNKNOWN;
    const ex: Extract<Ex, { k: 'call' }> = { k: 'call', name: this.say(name), args: [] };
    const isHidden = !object && this.hidden.some((own) => own.has(ex.name));
    const use = isHidden ? undefined : this.use(ex, 'calls', name);
    const isAbove = node.children.some((child) => child.type === 'super');
    if (isAbove) {
      // `Keeper.super.stop()`
      ex.of =
        object && object.type !== 'super'
          ? { k: 'typed', type: { k: 'named', name: this.say(object) } }
          : { k: 'super' };
    } else if (object) ex.of = this.ex(object, true);
    if (list) ex.args = this.arguments(list, ex);
    return use ? ex : UNKNOWN;
  }
  private arguments(list: CodeNode, call: Extract<Ex, { k: 'call' }> | undefined): Ex[] {
    const all = list.children.filter((child) => child.type !== 'comment');
    return all.map((child, arg) =>
      child.type === 'lambda_expression' ? this.lambda(child, call && { call, arg }) : this.ex(child),
    );
  }
  private lambda(node: CodeNode, given: { call: Extract<Ex, { k: 'call' }>; arg: number } | undefined): Ex {
    const list = field(node, 'parameters');
    const body = field(node, 'body');
    const names = new Map<string, Ex>();
    if (list?.type === 'formal_parameters')
      for (const [name, ex] of this.taken(list).names) names.set(name, ex);
    else {
      const plain = list?.type === 'identifier' ? [list] : (list?.children ?? []);
      for (const [at, name] of plain.entries()) {
        names.set(this.say(name), given ? { k: 'given', ...given, at } : UNKNOWN);
      }
    }
    const count = names.size;
    let gives: Ex | undefined;
    this.within(names, () => {
      if (!body) return;
      if (body.type === 'block') this.walk(body);
      else gives = this.ex(body);
    });
    return { k: 'lambda', count, gives };
  }
  private reference(node: CodeNode): Ex {
    const [object] = node.children;
    const last = node.children[node.children.length - 1];
    if (!object || !last) return UNKNOWN;
    const isNew = /::\s*new$/.test(this.say(node));
    if (isNew) {
      const type: Ty =
        object.type === 'identifier' ? { k: 'named', name: this.say(object) } : this.type(object);
      const made: Ex = { k: 'new', type, args: [] };
      this.use(made, 'creates', object);
      return { k: 'lambda', count: 1, gives: made };
    }
    if (last.type !== 'identifier' || last === object) return UNKNOWN;
    const use = this.use(UNKNOWN, 'uses', last);
    const of: Ex =
      /type|identifier/.test(object.type) && object.type !== 'identifier'
        ? { k: 'typed', type: this.type(object) }
        : this.ex(object, true);
    use.ex = { k: 'method', of, name: this.say(last) };
    return use.ex;
  }
}

const SIZES = ['byte', 'short', 'char', 'int', 'long', 'float', 'double'];
function wider(a: Ex, b: Ex): Ex {
  const size = (ex: Ex) => (ex.k === 'typed' && ex.type.k === 'plain' ? SIZES.indexOf(ex.type.name) : -1);
  const most = Math.max(size(a), size(b), 3);
  return size(a) < 0 || size(b) < 0
    ? UNKNOWN
    : { k: 'typed', type: { k: 'plain', name: SIZES[most] ?? 'int' } };
}

/** `Inner` in `Outer.Inner<T>`, so the wire points at the word that matters. */
function lastName(node: CodeNode): CodeNode {
  let at = node;
  while (at.type === 'generic_type' || at.type === 'annotated_type') {
    const inner = at.children.find((child) => /type_identifier$|generic_type/.test(child.type));
    if (!inner) return at;
    at = inner;
  }
  return at.type === 'scoped_type_identifier' ? (at.children[at.children.length - 1] ?? at) : at;
}

/**
 * Boxes in one file of a language that's described in a `Spec`, and everything needed later to follow
 * its calls. Names made inside a function are followed here. Everything else is looked up in `links.ts`.
 */
import type { Param, ProjectPath, Range, SymbolId, SymbolKind, SymbolNode, WireKind } from '../../../shared';
import { symbolId } from '../../../shared';
import { firstSentence, hashText, Names } from '../text';
import { type CodeNode, type CodeTree, field } from '../tree';
import {
  type BoxRule,
  type Decl,
  type Ex,
  type Import,
  type Scope,
  type Spec,
  type Ty,
  UNKNOWN,
} from './spec';

export interface Use {
  from: SymbolId;
  ex: Ex;
  kind: Extract<WireKind, 'calls' | 'uses' | 'creates' | 'extends'>;
  scope: Scope;
  site: Range;
}
/** `ops.open = file_open`: whoever calls `ops.open` runs that function. */
export interface Fill {
  of: Ex;
  member: string;
  by: Ex;
  scope: Scope;
}
export interface CommonModule {
  path: ProjectPath;
  spec: Spec;
  symbols: SymbolNode[];
  decls: Decl[];
  imports: Import[];
  uses: Use[];
  fills: Fill[];
  lines: number;
  shape: string;
  problem?: string;
}

export const readCommon =
  (spec: Spec) =>
  (path: ProjectPath, tree: CodeTree): CommonModule =>
    new Reader(spec, path, tree).read();

const LONGEST = 240;
/** Of a signature or a comment, nobody sees more than the start, and cleaning it takes a while. */
export const START_OF = 4000;
/** Deeper than this is a table someone's tool wrote, and nothing in it is worth following. */
const DEEPEST = 700;

export class Reader {
  readonly module: CommonModule;
  private names = new Names();
  private locals: Array<Map<string, Ex>> = [];
  private generics: Array<Record<string, Ty | undefined>> = [];
  private from: SymbolId;
  private scopeKinds: Set<string>;
  private beforeKinds: Set<string>;
  private skipKinds: Set<string>;
  private depth = 0;
  /** What a function that's handed over is likely called with: `teas.map(|tea| ...)`. */
  private given: Ex | undefined;
  private holder: SymbolNode | undefined;
  /** The type whose body this is, as long as no function came in between. */
  private memberOf: Ty | undefined;
  scope: Scope = { path: [], wall: 0 };
  /** How much of its path are namespaces. */
  private spaces = 0;

  constructor(
    readonly spec: Spec,
    readonly path: ProjectPath,
    readonly tree: CodeTree,
  ) {
    this.from = path;
    this.scopeKinds = new Set(spec.scopes);
    this.beforeKinds = new Set(spec.before);
    this.skipKinds = new Set(spec.skip);
    this.module = {
      path,
      spec,
      symbols: [],
      decls: [],
      imports: [],
      uses: [],
      fills: [],
      lines: tree.lines.count,
      shape: '',
      problem: tree.problem,
    };
  }

  read(): CommonModule {
    const { module } = this;
    if (this.spec.isScript) this.locals.push(new Map());
    this.walkAll(this.tree.root.children);
    this.joinMembers();
    module.shape = hashText(JSON.stringify([module.decls, module.imports]));
    return module;
  }

  /** Methods belong to their type when it's in the same file. Otherwise their name says whose they are. */
  private joinMembers() {
    const types = new Map<string, SymbolId>();
    for (const { id, on, scope, name, kind, isMore } of this.module.decls) {
      if (id && !on && !isMore && (kind === 'class' || kind === 'type'))
        types.set([...scope.path, name].join('.'), id);
      else if (id && on && (kind === 'class' || kind === 'type'))
        types.set([...scope.path, ...on.path, name].join('.'), id);
    }
    const byId = new Map(this.module.symbols.map((symbol) => [symbol.id, symbol]));
    const spaces = new Set(this.module.decls.map((decl) => decl.scope.path.join('.')));
    for (const { id, on, scope } of this.module.decls) {
      const box = id && byId.get(id);
      if (!box || !on || box.parentId) continue;
      const around = [...scope.path, ...on.path].join('.');
      box.parentId = types.get(around) ?? (on.path.length === 1 ? types.get(on.path[0] ?? '') : undefined);
      // `void shop::open() {}` is a function in a namespace.
      if (!box.parentId && box.kind === 'method' && spaces.has(around)) box.kind = 'function';
      if (!box.parentId) box.name = [...on.path.slice(-1), box.name].join(this.spec.joiner);
    }
  }

  // Text

  say(node: CodeNode | undefined): string {
    return node ? this.tree.text.slice(node.start, node.end) : '';
  }
  flat(node: CodeNode | undefined): string {
    return this.say(node).replace(/\s+/g, ' ').trim();
  }
  range(node: CodeNode): Range {
    return this.tree.lines.range(node.start, node.end);
  }
  /** `a::b::c` as three names, whatever stands between them. Undefined when it isn't only names. */
  pathIn(text: string): string[] | undefined {
    const parts = text
      .replace(/\s+/g, '')
      .split(/::|->|[.\\]/)
      .filter(Boolean);
    return parts.length > 0 && parts.every((part) => /^[\p{L}_$@~][\p{L}\p{N}_$!?]*$/u.test(part))
      ? parts
      : undefined;
  }

  // Going through

  walkAll(nodes: CodeNode[]) {
    for (const node of nodes) this.walk(node);
  }
  walk(node: CodeNode | undefined) {
    if (node) this.ex(node);
  }

  /** What it comes to. Everything in it is looked at on the way, once. */
  ex(node: CodeNode | undefined, isQuiet = false): Ex {
    if (!node || node.type === 'comment' || this.skipKinds.has(node.type)) return UNKNOWN;
    if (this.depth > DEEPEST) return UNKNOWN;
    this.depth++;
    try {
      const { spec } = this;
      const box = spec.boxes[node.type];
      if (typeof box === 'function') {
        box(node, this);
        return UNKNOWN;
      }
      if (box && this.boxOf(node, box)) return UNKNOWN;
      const imports = spec.imports?.[node.type];
      if (imports) {
        for (const item of imports(node, this)) this.module.imports.push({ ...item, scope: this.scope });
        return UNKNOWN;
      }
      const local = spec.locals?.[node.type];
      if (local) {
        const type = local.type ? field(node, local.type) : undefined;
        const value = local.value ? field(node, local.value) : undefined;
        const comes = this.ex(value);
        const typed = type && this.type(type);
        const names = local.name(node, this);
        if (type && !typed) this.walk(type);
        if (local.each) this.opens(node);
        const is: Ex = typed ? { k: 'typed', type: typed } : local.each ? { k: 'each', of: comes } : comes;
        this.bind(names, is, local.each);
        for (const child of node.children) {
          if (child !== type && child !== value && !names.includes(child)) this.walk(child);
        }
        if (local.each) this.closes(node);
        return UNKNOWN;
      }
      const rule = spec.ex[node.type];
      if (rule) return isQuiet ? this.quietly(() => rule(node, this)) : rule(node, this);
      this.opens(node);
      this.loud(() => this.walkAll(node.children));
      this.closes(node);
      return UNKNOWN;
    } finally {
      this.depth--;
    }
  }
  private isQuiet = false;
  private quietly(work: () => Ex): Ex {
    this.isQuiet = true;
    try {
      return work();
    } finally {
      this.isQuiet = false;
    }
  }
  private loud<T>(work: () => T): T {
    const was = this.isQuiet;
    this.isQuiet = false;
    try {
      return work();
    } finally {
      this.isQuiet = was;
    }
  }
  private opens(node: CodeNode) {
    if (this.scopeKinds.has(node.type)) this.locals.push(new Map());
  }
  private closes(node: CodeNode) {
    if (this.scopeKinds.has(node.type)) this.locals.pop();
  }
  /** Runs with names that end afterwards. */
  within(work: () => void) {
    this.locals.push(new Map());
    work();
    this.locals.pop();
  }
  /** Of `(place, tea)` the last one is the thing itself, when it comes out of a list. */
  bind(names: CodeNode[], is: Ex, isEach = false) {
    for (const [index, name] of names.entries()) {
      const isIt = names.length === 1 || (isEach && index === names.length - 1);
      this.name(this.say(name), isIt ? is : UNKNOWN);
    }
  }
  name(name: string, is: Ex) {
    if (name) this.locals[this.locals.length - 1]?.set(name, is);
  }
  /** What a name that was made in this function stands for. */
  localNamed(name: string): Ex | undefined {
    for (let i = this.locals.length - 1; i >= 0; i--) {
      const found = this.locals[i]?.get(name);
      if (found) return found;
    }
    return undefined;
  }

  // Building blocks for `Spec.ex`

  /** `cart`, `Cart::new`, `shop.cart`. */
  named(path: string[] | undefined, site: CodeNode): Ex {
    const [first, ...rest] = this.ownPath(path ?? []);
    if (first === undefined) return UNKNOWN;
    const local = this.localNamed(first);
    if (local) return rest.reduce<Ex>((of, name) => ({ k: 'member', of, name }), local);
    const ex: Ex = { k: 'name', path: [first, ...rest] };
    if (!this.isQuiet) this.use(ex, 'uses', site);
    return ex;
  }
  member(of: CodeNode | undefined, name: CodeNode | undefined): Ex {
    const from = this.loud(() => this.ex(of));
    return name ? this.memberIn(from, name) : UNKNOWN;
  }
  /** The same, when what it's a member of is already known. */
  memberIn(of: Ex, name: CodeNode): Ex {
    const ex: Ex = { k: 'member', of, name: this.say(name) };
    if (!this.isQuiet && of.k !== 'unknown') this.use(ex, 'uses', name);
    return ex;
  }
  /** The site is the name that's called, so pointing at it means the function. */
  call(fn: CodeNode | undefined, args: CodeNode | undefined, site?: CodeNode): Ex {
    return this.loud(() => {
      if (!fn) {
        this.walk(args);
        return UNKNOWN;
      }
      const of = this.ex(fn, true);
      return this.called(of, args, site ?? lastName(fn));
    });
  }
  called(of: Ex, args: CodeNode | undefined, site: CodeNode, kind: Use['kind'] = 'calls'): Ex {
    return this.loud(() => {
      const list = (args?.children ?? []).filter((child) => child.type !== 'comment');
      if (of.k !== 'unknown') this.use(of, kind, site, list.length);
      const was = this.given;
      this.given = of.k === 'member' ? { k: 'each', of: of.of } : undefined;
      this.walkAll(list);
      this.given = was;
      return { k: 'call', of, count: list.length };
    });
  }
  /** What a function that's handed over here would be called with. */
  get handing(): Ex {
    return this.given ?? UNKNOWN;
  }
  /** Goes through a function that's handed over and called with this. */
  handed(node: CodeNode | undefined, given: Ex) {
    const was = this.given;
    this.given = given;
    this.loud(() => this.ex(node));
    this.given = was;
  }
  /** `Cart { items }`, `new Cart()`. */
  made(type: Ty | undefined, rest: CodeNode[], site: CodeNode): Ex {
    return this.loud(() => {
      if (type) this.use({ k: 'name', path: type.path }, 'creates', site);
      this.walkAll(rest);
      return type ? { k: 'typed', type } : UNKNOWN;
    });
  }
  /** A function without a name. Its names are guessed from who it's given to. */
  closure(names: Array<{ name: string; ty?: Ty }>, body: CodeNode | undefined): Ex {
    return this.loud(() => {
      const { given } = this;
      this.given = undefined;
      this.within(() => {
        for (const [index, { name, ty }] of names.entries()) {
          const isIt = index === names.length - 1;
          this.name(name, ty ? { k: 'typed', type: ty } : (isIt && given) || UNKNOWN);
        }
        this.walk(body);
      });
      return UNKNOWN;
    });
  }
  use(ex: Ex, kind: Use['kind'], site: CodeNode, count?: number) {
    const said: Ex = count === undefined ? ex : { k: 'call', of: ex, count };
    this.module.uses.push({ from: this.from, ex: said, kind, scope: this.scope, site: this.range(site) });
  }
  fill(of: Ex, member: string, by: Ex) {
    if (of.k !== 'unknown' && by.k === 'name') this.module.fills.push({ of, member, by, scope: this.scope });
  }

  // Types

  type(node: CodeNode | undefined): Ty | undefined {
    if (!node || node.type === 'comment') return undefined;
    return this.spec.type ? this.spec.type(node, this) : this.plainType(node);
  }
  /** Good enough for most grammars: `generic_type` has `type_arguments`, and other nodes hold one type. */
  plainType(node: CodeNode): Ty | undefined {
    if (node.children.length === 0 || /(scoped|qualified|nested|member)_/.test(node.type)) {
      const path = this.pathIn(this.say(node).replace(/[<[(].*$/s, ''));
      return path && this.known(path);
    }
    const args = node.children.find((child) => /type_(arguments|argument_list|parameters)$/.test(child.type));
    if (args) {
      const base = this.type(node.children.find((child) => child !== args && child.type !== 'comment'));
      const inner = args.children.flatMap((child) => this.type(child) ?? []);
      return base && { ...base, args: inner };
    }
    const inner = node.children.flatMap((child) => this.type(child) ?? [])[0];
    return inner && /array|slice|list/.test(node.type) ? { path: ['[]'], args: [inner] } : inner;
  }
  /** `Self::new` is `Cart::new` in there. */
  private ownPath(path: string[]): string[] {
    const { on } = this.scope;
    return on && path[0] !== undefined && path[0] === this.spec.selfType
      ? [...on.path, ...path.slice(1)]
      : path;
  }
  /** `T` stands for what it has to be able to do. */
  known(written: string[]): Ty | undefined {
    const path = this.ownPath(written);
    const [first = ''] = path;
    if (path.length === 1) {
      for (let i = this.generics.length - 1; i >= 0; i--) {
        const list = this.generics[i];
        if (list && Object.hasOwn(list, first)) return { path, ...list[first], own: first };
      }
    }
    return { path };
  }

  // Boxes

  private boxOf(node: CodeNode, rule: BoxRule): boolean {
    const kind = typeof rule.kind === 'function' ? rule.kind(node, this) : rule.kind;
    if (!kind) return false;
    const nameNode = rule.name ? rule.name(node, this) : field(node, 'name');
    const body = rule.body ? rule.body(node, this) : field(node, 'body');
    if (kind === 'inside') this.walkAll(node.children);
    else if (kind === 'rest') this.rest(this.pathIn(this.say(nameNode)) ?? []);
    else if (kind === 'space') this.space(this.pathIn(this.say(nameNode)) ?? [], body?.children ?? []);
    else if (kind === 'more') this.more(node, rule, body);
    else if (nameNode) this.box(node, nameNode, kind, rule, body);
    else return false;
    return true;
  }
  /** Everything after it is in this namespace. */
  rest(path: string[]) {
    this.scope = { path, wall: 0 };
    this.spaces = path.length;
  }
  /** Names in there are looked up from there. With `isWall`, nothing outside can be seen from it. */
  space(names: string[], nodes: CodeNode[], isWall = false) {
    const [was, spaces] = [this.scope, this.spaces];
    const path = [...was.path, ...names];
    this.scope = { path, wall: isWall ? path.length : was.wall };
    this.spaces = path.length;
    this.walkAll(nodes);
    this.scope = was;
    this.spaces = spaces;
  }
  private more(node: CodeNode, rule: BoxRule, body: CodeNode | undefined) {
    this.generics.push(this.spec.generics?.(node, this) ?? {});
    const on = rule.on?.(node, this);
    if (on) {
      const bases = (rule.bases?.(node, this) ?? []).map((base) => ({ base, type: this.type(base) }));
      const name = on.path[on.path.length - 1] ?? '';
      const own = this.module.decls.find((one) => one.id && !one.on && one.name === name);
      const from = this.from;
      if (own?.id) this.from = own.id;
      for (const { base, type } of own ? bases : [])
        if (type) this.use({ k: 'name', path: type.path }, 'extends', lastName(base));
      this.from = from;
      const all = bases.flatMap(({ type }) => type ?? []);
      const { scope } = this;
      const fields = this.fieldsOf(node, rule);
      const more = { ...(all.length > 0 ? { bases: all } : {}), ...(rule.fields ? { fields } : {}) };
      if (all.length > 0 || Object.keys(fields).length > 0)
        this.module.decls.push({ name, kind: 'type', scope, on, ...more, isMore: true });
      this.members(on, body);
    } else this.walk(body);
    this.generics.pop();
  }
  private members(on: Ty, body: CodeNode | undefined) {
    const [was, memberOf, locals] = [this.scope, this.memberOf, this.locals];
    this.scope = { ...was, on };
    this.memberOf = on;
    // Names from the top of the file end where a type begins.
    if (this.spec.isScript) this.locals = [new Map()];
    this.walkAll(body?.children ?? []);
    this.scope = was;
    this.memberOf = memberOf;
    this.locals = locals;
  }

  /** Adds a box and goes through what's in it. */
  box(node: CodeNode, nameNode: CodeNode, kind: SymbolKind, rule: BoxRule, body?: CodeNode) {
    const { spec, module, scope } = this;
    const written = this.say(nameNode).trim();
    const name = (typeof rule.called === 'function' ? rule.called(node, this) : rule.called) ?? written;
    if (!written || !name || name === '_') return;
    const isType = kind === 'class' || kind === 'type';
    const isValue = kind === 'value';
    this.generics.push(spec.generics?.(node, this) ?? {});
    const on = rule.on?.(node, this) ?? this.memberOf;
    const list = rule.params ? rule.params(node, this) : field(node, 'parameters');
    const params = list && !isType && !isValue ? spec.params(list, this) : [];
    const returns = rule.returns ? rule.returns(node, this) : field(node, 'return_type');
    const typeNode = rule.type ? rule.type(node, this) : isValue ? field(node, 'type') : undefined;
    const bases = (rule.bases?.(node, this) ?? []).map((base) => ({ base, type: this.type(base) }));
    const decl: Decl = { name, kind, scope: { path: scope.path, wall: scope.wall }, on };
    const gives = rule.ty
      ? rule.ty(node, this)
      : typeNode
        ? this.type(typeNode)
        : returns && this.type(returns);
    if (gives) decl.gives = gives;
    if (isType && typeNode) decl.isAlias = true;
    if (rule.isHidden?.(node, this)) decl.isHidden = true;
    const open = isType ? Object.keys(this.generics[this.generics.length - 1] ?? {}) : [];
    if (open.length > 0) decl.open = open;
    if (rule.isPart?.(node, this)) decl.isPart = true;
    if (typeof rule.isRead === 'function' ? rule.isRead(node, this) : rule.isRead) decl.isRead = true;
    if (isType && rule.isShown?.(node, this)) decl.isShown = true;
    if (!isType && !isValue) {
      const most = params.some((param) => param.many) ? 99 : params.length;
      decl.takes = [params.filter((param) => !param.optional && !param.many).length, most];
    }
    if (bases.length > 0) decl.bases = bases.flatMap(({ type }) => type ?? []);
    if (rule.fields) decl.fields = this.fieldsOf(node, rule);
    module.decls.push(decl);

    const isAnnounced = !isType && !isValue && !body;
    if (!isAnnounced) {
      const range = this.wholeRange(node);
      const around = (on?.path ?? []).filter((part) => !/^(super|crate|self)$/.test(part));
      const own = [...scope.path.slice(spec.hidesSpaces ? this.spaces : 0), ...around, name].join('.');
      const isMethod = kind === 'function' && on !== undefined;
      const said = rule.signature?.(node, this) ?? this.signature(node, body);
      const symbol: SymbolNode = {
        // `operator bool` has no other way to be called.
        id: symbolId(this.path, this.names.take(own.replace(/\s+/g, '_'))),
        name,
        kind: isMethod ? 'method' : decl.isShown ? 'component' : kind,
        path: this.path,
        range,
        nameRange: this.range(nameNode),
        params: params.map(({ name: param, type, optional }) => cleaned({ name: param, type, optional })),
        returns: !isValue && returns ? this.flat(returns) : undefined,
        signature: said.length > LONGEST ? `${said.slice(0, LONGEST - 3)}...` : said,
        doc: firstSentence(plainComment(rule.doc?.(node, this) ?? '')) ?? this.docAbove(node),
        exported: rule.isExported?.(node, this) ?? !decl.isHidden,
        async: rule.isAsync?.(node, this) ?? false,
        lines: range.end.line - range.start.line + 1,
        parentId: this.holder?.id,
        bodyHash: this.hash(node, written),
      };
      module.symbols.push(symbol);
      decl.id = symbol.id;
      if (!isType) decl.kind = symbol.kind;
      this.inside(symbol, isType, () => {
        for (const { base, type } of bases)
          if (type) this.use({ k: 'name', path: type.path }, 'extends', lastName(base));
        if (rule.inside) rule.inside();
        else if (isType) this.members({ path: [...(on?.path ?? []), name] }, body);
        else if (isValue)
          this.walkAll(node.children.filter((child) => child !== nameNode && child !== typeNode));
        else this.code(params, name, on, body);
      });
    }
    this.generics.pop();
  }
  private fieldsOf(node: CodeNode, rule: BoxRule): Record<string, Ty> {
    const fields: Record<string, Ty> = {};
    for (const { name, type, ty, as } of rule.fields?.(node, this) ?? []) {
      const is = ty ?? this.type(type);
      if (is) fields[as ?? this.say(name)] = is;
    }
    return fields;
  }
  get isInFunction(): boolean {
    return this.locals.length > (this.spec.isScript ? 1 : 0);
  }
  /** Says that something is there without making a box for it: a prototype, another name for a type. */
  announce(name: CodeNode, kind: SymbolKind, more: Partial<Decl> = {}) {
    const { path, wall } = this.scope;
    this.module.decls.push({
      name: this.say(name),
      kind,
      scope: { path, wall },
      ...(this.memberOf ? { on: this.memberOf } : {}),
      ...more,
    });
  }
  private inside(symbol: SymbolNode, isType: boolean, work: () => void) {
    const [from, holder] = [this.from, this.holder];
    this.from = symbol.id;
    // What's in a type finds its type by name. What's in a function belongs to the function.
    this.holder = isType ? undefined : symbol;
    work();
    this.from = from;
    this.holder = holder;
  }
  /** Goes through a method that gets no box, because it says what its type is: `build` of a widget. */
  own(node: CodeNode, name: string, rule: BoxRule = {} as BoxRule) {
    const list = rule.params ? rule.params(node, this) : field(node, 'parameters');
    const { holder } = this;
    this.holder = this.module.symbols.find((symbol) => symbol.id === this.from);
    this.code(list ? this.spec.params(list, this) : [], name, this.memberOf, field(node, 'body'));
    this.holder = holder;
  }
  private code(params: ReturnType<Spec['params']>, name: string, on: Ty | undefined, body?: CodeNode) {
    const [was, memberOf] = [this.scope, this.memberOf];
    const path = [...was.path, ...(on?.path ?? []), name];
    this.scope = { path, wall: was.wall, on: on ?? was.on };
    this.memberOf = undefined;
    this.within(() => {
      const self = this.scope.on;
      for (const word of self ? (this.spec.self ?? []) : [])
        this.name(word, self ? { k: 'typed', type: self } : UNKNOWN);
      for (const param of params) this.name(param.name, param.ty ? { k: 'typed', type: param.ty } : UNKNOWN);
      this.walk(body);
    });
    this.scope = was;
    this.memberOf = memberOf;
  }

  /** Everything up to the body, on one line. */
  private signature(node: CodeNode, body: CodeNode | undefined): string {
    const { start } = this.outerOf(node);
    return this.tree.text
      .slice(start, Math.min(body?.start ?? node.end, start + START_OF))
      .replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, ' ')
      .replace(/\s+/g, ' ')
      .replace(/([([]) /g, '$1')
      .replace(/,? ([)\]])/g, '$1')
      .replace(/\s*(\{|=>?|;|:)?\s*$/, '')
      .trim();
  }
  private outerOf(node: CodeNode): CodeNode {
    return this.spec.outer?.(node) ?? node;
  }
  /** With what stands right before it and belongs to it, like `#[test]`. */
  private firstOf(node: CodeNode): CodeNode {
    if (this.beforeKinds.size === 0) return node;
    const around = node.parent?.children ?? [];
    let index = around.indexOf(node);
    let first = node;
    while (index > 0) {
      const before = around[index - 1];
      if (!before || !this.beforeKinds.has(before.type)) break;
      first = before;
      index--;
    }
    return first;
  }
  private wholeRange(node: CodeNode): Range {
    const outer = this.outerOf(node);
    return this.tree.lines.range(this.firstOf(outer).start, outer.end);
  }
  docAbove(node: CodeNode): string | undefined {
    let at: CodeNode | undefined = this.firstOf(this.outerOf(node));
    // `export`, `template <class T>` and the like stand around it.
    while (at?.parent?.parent && at.parent.children.find((c) => c.type !== 'comment') === at) {
      const kind: unknown = this.spec.boxes[at.parent.type];
      // In Ruby and Lua a body starts with its first line, and what's above that stands before the body.
      if (kind === undefined && at.parent.start === at.start) {
        at = at.parent;
        continue;
      }
      if (typeof kind !== 'object' || (kind as BoxRule).kind !== 'inside') break;
      at = at.parent;
    }
    const around = at?.parent?.children ?? [];
    const comments: string[] = [];
    let next = at?.start ?? 0;
    for (let i = around.indexOf(at as CodeNode) - 1; i >= 0; i--) {
      const before = around[i];
      if (before?.type !== 'comment') break;
      const between = this.tree.text.slice(before.end, next);
      if (/\n[ \t]*\r?\n/.test(between)) break;
      const lineStart = this.tree.text.lastIndexOf('\n', before.start - 1) + 1;
      // One behind some code belongs to that code.
      if (this.tree.text.slice(lineStart, before.start).trim() !== '') break;
      comments.unshift(this.say(before).trimEnd());
      next = before.start;
    }
    return firstSentence(plainComment(comments.join('\n')));
  }
  /** Stays the same when code only moves or gets another layout. */
  private hash(node: CodeNode, ownName: string): string {
    const { tokens } = this.tree;
    let low = 0;
    let high = tokens.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((tokens[middle]?.start ?? 0) < node.start) low = middle + 1;
      else high = middle;
    }
    const parts: string[] = [];
    let isNamed = false;
    for (let i = low; i < tokens.length; i++) {
      const token = tokens[i];
      if (!token || token.start >= node.end) break;
      if (token.text === ',' && /^[)\]}]$/.test(tokens[i + 1]?.text ?? '')) continue;
      const isName: boolean = !isNamed && token.text === ownName;
      isNamed ||= isName;
      parts.push(isName ? '\u0000' : token.text);
    }
    return hashText(parts.join('\u0001'));
  }
}

const cleaned = ({ name, type, optional }: Param): Param => ({
  name,
  ...(type ? { type } : {}),
  ...(optional ? { optional } : {}),
});

/** The last name in it: `add` in `shop.cart.add`, `Cart` in `shop::Cart<T>`. */
export function lastName(node: CodeNode): CodeNode {
  const named = field(node, 'name') ?? field(node, 'field') ?? field(node, 'type') ?? field(node, 'function');
  if (named) return lastName(named);
  const names = node.children.filter((child) => /identifier$|^name$/.test(child.type));
  return names[names.length - 1] ?? node;
}

/** Takes the signs off a comment, whatever the language. */
export function plainComment(text: string): string {
  return (
    text
      .slice(0, START_OF)
      .replace(/^[ \t]*(\/\*+!?|\*+\/|\/\/[/!]?|\*(?!\*)|#+[:|]?|--+[|[]*|;+|%+|"""|''')[ \t]?/gm, '')
      .replace(/[ \t]*\*+\/[ \t]*$/gm, '')
      .replace(/^[ \t]*[-=*~_]{4,}[ \t]*$/gm, '')
      .replace(/<(param|returns|exception|typeparam|value|example)\b[^>]*>.*?<\/\1>/gs, '')
      .replace(/<\w+ (?:cref|name|langword|href)="(?:\w:)?(?:[^"]*\.)?([^".]*)"\s*\/>/g, '$1')
      .replace(/<\/?(summary|remarks|inheritdoc|para|p|c|code|b|i)\s*\/?>/g, '')
      .replace(/^\s*[@\\](brief|description|desc)\s+/i, '')
      // From the first tag on it's a list for tools: `@return Book[]`.
      .replace(/(^|\n)[ \t]*[@\\](param|returns?|var|throws?|template|tparam|retval|see|since)\b[\s\S]*$/, '')
      .trim()
  );
}

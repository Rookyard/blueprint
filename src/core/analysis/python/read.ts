/**
 * Boxes in one Python file, and everything needed later to follow its calls: which names stand
 * for what in every scope, and which calls it makes. No other file is looked at here.
 */
import type { Param, ProjectPath, Range, SymbolId, SymbolKind, SymbolNode, WireKind } from '../../../shared';
import { symbolId } from '../../../shared';
import { firstSentence, hashText, Names } from '../text';
import { type CodeNode, type CodeTree, field, isDocumentation, pyBare } from '../tree';

/** An expression, reduced to what can be followed. */
export type Ref =
  | { k: 'name'; name: string }
  | { k: 'attr'; of: Ref; name: string }
  | { k: 'call'; of: Ref }
  | { k: 'unknown' };
export const UNKNOWN: Ref = { k: 'unknown' };

export type Bind =
  | { k: 'box'; id: SymbolId; value?: Ref }
  | { k: 'import'; module: string; name?: string }
  /** `x = ref` */
  | { k: 'value'; ref: Ref }
  /** `x: ref`, so x is one of those. */
  | { k: 'typed'; ref: Ref }
  | { k: 'unknown' };

export interface Scope {
  kind: 'module' | 'class' | 'function';
  parent?: Scope;
  id?: SymbolId;
  names: Map<string, Bind>;
  /** For a method: its class, and what the first parameter stands for. */
  self?: { name: string; classId: SymbolId; isClass: boolean };
}
export interface PyClass {
  id: SymbolId;
  name: string;
  bases: Ref[];
  members: Map<string, SymbolId>;
  /** `self.x = ...` anywhere in the class, and `x: Type` in its body. */
  attributes: Map<string, { bind: Bind; scope: Scope }>;
  scope: Scope;
}
export interface PyFunction {
  /** From `-> Type`, or from a single `return Something()`. */
  returns?: { ref: Ref; typed: boolean };
  scope: Scope;
  isProperty: boolean;
}
export interface PyUse {
  from: SymbolId;
  ref: Ref;
  kind: Extract<WireKind, 'calls' | 'uses' | 'extends'>;
  site: Range;
  scope: Scope;
  /** `shop` in `shop.add()`: only counts when the use right before it led nowhere. */
  head?: true;
}
export interface PyModule {
  path: ProjectPath;
  symbols: SymbolNode[];
  scope: Scope;
  /** `from x import *` */
  stars: string[];
  classes: Map<SymbolId, PyClass>;
  functions: Map<SymbolId, PyFunction>;
  uses: PyUse[];
  /** Every module it imports, as written, with what is taken from it. */
  imports: Array<{ module: string; names: string[] }>;
  lines: number;
  shape: string;
  problem?: string;
}

export function readPython(path: ProjectPath, tree: CodeTree): PyModule {
  return new Reader(path, tree).read();
}

class Reader {
  private module: PyModule;
  private names = new Names();
  /** Names of boxes at the top of the file. A second value for one of them isn't another box. */
  private tops = new Set<string>();
  private text: string;
  private listed: Set<string> | undefined;

  constructor(
    private path: ProjectPath,
    private tree: CodeTree,
  ) {
    this.text = tree.text;
    this.module = {
      path,
      symbols: [],
      scope: { kind: 'module', names: new Map() },
      stars: [],
      classes: new Map(),
      functions: new Map(),
      uses: [],
      imports: [],
      lines: tree.lines.count,
      shape: '',
      problem: tree.problem,
    };
  }

  read(): PyModule {
    this.listed = this.exportList();
    this.declare(this.tree.root, this.module.scope, undefined);
    this.follow(this.tree.root, this.module.scope, this.path);
    const { module } = this;
    module.shape = hashText(
      JSON.stringify([
        module.symbols.map((s) => s.id),
        [...module.scope.names],
        module.stars,
        [...module.classes.values()].map((c) => [
          c.id,
          c.bases,
          [...c.attributes].map(([name, { bind }]) => [name, bind]),
        ]),
        [...module.functions].map(([id, f]) => [id, f.returns, f.isProperty]),
      ]),
    );
    return module;
  }

  private say(node: CodeNode) {
    return this.text.slice(node.start, node.end);
  }
  private flat(node: CodeNode) {
    return this.say(node).replace(/\s+/g, ' ').trim();
  }
  private range(node: CodeNode): Range {
    return this.tree.lines.range(node.start, node.end);
  }
  /** `__all__ = ['a', 'b']` */
  private exportList(): Set<string> | undefined {
    for (const statement of this.tree.root.children) {
      const assign = statement.type === 'expression_statement' ? statement.children[0] : undefined;
      if (assign?.type !== 'assignment') continue;
      const left = field(assign, 'left');
      const right = field(assign, 'right');
      if (!left || this.say(left) !== '__all__' || !right) continue;
      return new Set([...this.say(right).matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1] ?? ''));
    }
    return undefined;
  }

  // Boxes and scopes

  /** Goes through a body and writes down every name it makes. */
  private declare(node: CodeNode, scope: Scope, owner: SymbolNode | undefined) {
    for (const child of node.children) this.statement(child, scope, owner);
  }

  private statement(node: CodeNode, scope: Scope, owner: SymbolNode | undefined) {
    switch (node.type) {
      case 'decorated_definition': {
        const definition = field(node, 'definition');
        if (definition) this.definition(definition, node, scope, owner);
        return;
      }
      case 'function_definition':
      case 'class_definition':
        this.definition(node, node, scope, owner);
        return;
      case 'import_statement':
      case 'import_from_statement':
      case 'future_import_statement':
        this.imported(node, scope);
        return;
      case 'assignment':
        this.assignment(node, scope, owner);
        return;
      case 'named_expression': {
        const name = field(node, 'name');
        const value = field(node, 'value');
        if (name && value) this.bind(scope, this.say(name), { k: 'value', ref: this.ref(value) });
        break;
      }
      case 'as_pattern': {
        // `with Shop() as shop`, `except Oops as error`
        const [value] = node.children;
        const alias = field(node, 'alias');
        const name = alias?.children[0] ?? alias;
        if (value && name && /^\w+$/.test(this.say(name))) {
          const isError = node.parent?.type === 'except_clause';
          this.bind(scope, this.say(name), { k: isError ? 'typed' : 'value', ref: this.ref(value) });
        }
        break;
      }
      case 'for_statement':
      case 'for_in_clause': {
        const left = field(node, 'left');
        if (left) for (const name of this.targets(left)) this.bind(scope, name, { k: 'unknown' });
        break;
      }
      case 'lambda':
        return;
      default:
    }
    for (const child of node.children) this.statement(child, scope, owner);
  }

  private targets(node: CodeNode): string[] {
    if (node.type === 'identifier') return [this.say(node)];
    if (/^(pattern_list|tuple_pattern|list_pattern|list_splat_pattern|tuple|list)$/.test(node.type)) {
      return node.children.flatMap((child) => this.targets(child));
    }
    return [];
  }

  private bind(scope: Scope, name: string, bind: Bind) {
    const known = scope.names.get(name);
    // The first thing that says what a name is wins over later ones that don't.
    if (known && (known.k === 'box' || known.k === 'import' || bind.k === 'unknown')) return;
    if (known?.k === 'typed') return;
    scope.names.set(name, bind);
  }

  private add(input: {
    whole: CodeNode;
    name: CodeNode;
    kind: SymbolKind;
    owner?: SymbolNode;
    body?: CodeNode;
    params?: Param[];
    signature: string;
    returns?: string;
    async?: boolean;
  }): SymbolNode {
    const { whole, owner } = input;
    const name = this.say(input.name);
    const outer = owner ? `${owner.id.slice(owner.id.indexOf('#') + 1)}.` : '';
    const range = this.range(whole);
    const symbol: SymbolNode = {
      id: symbolId(this.path, this.names.take(`${outer}${name}`)),
      name,
      kind: input.kind,
      path: this.path,
      range,
      nameRange: this.range(input.name),
      params: input.params ?? [],
      returns: input.returns,
      signature: input.signature.length > 240 ? `${input.signature.slice(0, 237)}...` : input.signature,
      doc: this.documentation(input.body) ?? this.commentAbove(whole),
      exported: !owner && (this.listed ? this.listed.has(name) : !name.startsWith('_')),
      async: input.async ?? false,
      lines: range.end.line - range.start.line + 1,
      parentId: owner?.id,
      bodyHash: this.hash(whole, name),
    };
    this.module.symbols.push(symbol);
    if (!owner) this.tops.add(name);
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
      if (text === ',' && /^[)\]}]$/.test(tokens[i + 1]?.text ?? '')) continue;
      const isForeign = tokens[i - 1]?.text === '.' && !/^(self|cls)$/.test(tokens[i - 2]?.text ?? '');
      parts.push(text === ownName && !isForeign ? '\u0000' : text);
    }
    return hashText(parts.join(' '));
  }

  private documentation(body: CodeNode | undefined): string | undefined {
    const statement = body?.children.find((child) => child.type !== 'comment');
    const string = statement?.children[0];
    if (!string || !isDocumentation(string)) return undefined;
    const said = this.say(string)
      .replace(/^[a-zA-Z]*("""|'''|"|')/, '')
      .replace(/("""|'''|"|')$/, '');
    return firstSentence(said.replace(/\n\s*(:param|:return|Args:|Returns:|Parameters\s*\n)[\s\S]*/, ''));
  }
  private commentAbove(input: CodeNode): string | undefined {
    const node = input.parent?.type === 'expression_statement' ? input.parent : input;
    const siblings = node.parent?.children ?? [];
    let line = this.tree.lines.at(node.start).line;
    const said: string[] = [];
    for (let i = siblings.indexOf(node) - 1; i >= 0; i--) {
      const comment = siblings[i]!;
      const at = this.tree.lines.at(comment.start);
      if (comment.type !== 'comment' || at.line !== line - 1) break;
      const before = siblings[i - 1];
      if (before && this.tree.lines.at(before.end).line === at.line && before.type !== 'comment') break;
      said.unshift(this.say(comment).replace(/^#+:?\s?/, ''));
      line = at.line;
    }
    const text = said.join('\n').trim();
    if (!/^["'`(]?[A-Za-z0-9À-ÿ]/.test(text) || !text.includes(' ')) return undefined;
    if (/^(type:|noqa|pylint|mypy|pragma|fmt:|isort|ruff|region|!)/.test(text)) return undefined;
    return firstSentence(text);
  }

  private definition(node: CodeNode, whole: CodeNode, scope: Scope, owner: SymbolNode | undefined) {
    const nameNode = field(node, 'name');
    const body = field(node, 'body');
    if (!nameNode || nameNode.end === nameNode.start) return;
    const name = this.say(nameNode);
    if (node.type === 'class_definition') {
      const superclasses = field(node, 'superclasses');
      const bases = (superclasses?.children ?? []).filter(
        (child) => child.type !== 'keyword_argument' && child.type !== 'comment',
      );
      const box = this.add({
        whole,
        name: nameNode,
        kind: 'class',
        owner,
        body,
        signature: `class ${name}${bases.length > 0 ? `(${bases.map((b) => this.flat(b)).join(', ')})` : ''}`,
      });
      const inner: Scope = { kind: 'class', parent: scope, id: box.id, names: new Map() };
      const info: PyClass = {
        id: box.id,
        name,
        bases: bases.map((base) => this.ref(base.type === 'subscript' ? (base.children[0] ?? base) : base)),
        members: new Map(),
        attributes: new Map(),
        scope: inner,
      };
      this.module.classes.set(box.id, info);
      this.bindBox(scope, name, box.id);
      if (body) this.declare(body, inner, box);
      return;
    }

    const isMethod = scope.kind === 'class';
    const decorators = whole.children
      .filter((child) => child.type === 'decorator')
      .map((child) => this.say(child).slice(1).trim());
    // `@overload` only says more about the types of the real function, which comes after.
    if (!/\.pyi$/.test(this.path) && decorators.some((d) => /^(\w+\.)?overload$/.test(d))) return;
    const isStatic = decorators.includes('staticmethod');
    const isClassMethod = decorators.includes('classmethod');
    const parameters = field(node, 'parameters');
    const list = (parameters?.children ?? []).filter(
      (child) => !['comment', 'keyword_separator', 'positional_separator'].includes(child.type),
    );
    const params = list.map((child) => this.param(child));
    const first = isMethod && !isStatic ? params.shift() : undefined;
    const returnType = field(node, 'return_type');
    const returns = returnType ? this.flat(returnType) : undefined;
    const shown = (parameters?.children ?? [])
      .filter((child) => child.type !== 'comment' && !(first && child === list[0]))
      .map((child) => this.flat(child));
    const box = this.add({
      whole,
      name: nameNode,
      kind: isMethod ? 'method' : 'function',
      owner,
      body,
      params,
      returns,
      signature: `${name}(${shown.join(', ')})${returns ? ` -> ${returns}` : ''}`,
      async: /^async\b/.test(this.text.slice(node.start, node.start + 6)),
    });
    const inner: Scope = { kind: 'function', parent: scope, id: box.id, names: new Map() };
    if (first && scope.id) inner.self = { name: first.name, classId: scope.id, isClass: isClassMethod };
    for (const child of list) {
      const param = this.param(child);
      const type = field(child, 'type');
      const value = field(child, 'value');
      if (param.name === first?.name) continue;
      inner.names.set(
        param.name.replace(/^\*+/, ''),
        type
          ? { k: 'typed', ref: this.typeRef(type) }
          : value
            ? { k: 'value', ref: this.ref(value) }
            : { k: 'unknown' },
      );
    }
    this.module.functions.set(box.id, {
      returns: returnType ? { ref: this.typeRef(returnType), typed: true } : undefined,
      scope: inner,
      isProperty: decorators.some((d) =>
        /^(property|cached_property|functools\.cached_property|.*\.setter)$/.test(d),
      ),
    });
    this.bindBox(scope, name, box.id);
    if (body) {
      this.declare(body, inner, box);
      const made = this.module.functions.get(box.id);
      if (made && !made.returns) {
        const results = returned(body);
        const only = results.length === 1 ? results[0] : undefined;
        if (only) {
          const ref = this.ref(only);
          if (ref.k !== 'unknown') made.returns = { ref, typed: false };
        }
      }
    }
  }
  private bindBox(scope: Scope, name: string, id: SymbolId) {
    if (scope.kind === 'class' && scope.id) {
      const members = this.module.classes.get(scope.id)?.members;
      if (members && !members.has(name)) members.set(name, id);
    }
    const known = scope.names.get(name);
    if (known?.k !== 'box') scope.names.set(name, { k: 'box', id });
  }

  private param(node: CodeNode): Param {
    const type = field(node, 'type');
    const nameNode =
      node.type === 'identifier' || node.type.endsWith('_splat_pattern')
        ? node
        : (field(node, 'name') ?? node.children.find((child) => child !== type) ?? node);
    const stars = nameNode.type === 'identifier' ? '' : (/^\*+/.exec(this.say(nameNode))?.[0] ?? '');
    const plain = nameNode.type === 'identifier' ? nameNode : (nameNode.children[0] ?? nameNode);
    return {
      name: `${stars}${this.say(plain)}`,
      type: type ? this.flat(type) : undefined,
      optional: field(node, 'value') !== undefined || stars !== '',
    };
  }

  private assignment(node: CodeNode, scope: Scope, owner: SymbolNode | undefined) {
    const left = field(node, 'left');
    const right = field(node, 'right');
    const type = field(node, 'type');
    if (!left) return;
    const bind: Bind = type
      ? { k: 'typed', ref: this.typeRef(type) }
      : right
        ? { k: 'value', ref: this.ref(right) }
        : { k: 'unknown' };
    if (left.type === 'identifier') {
      const name = this.say(left);
      const statement = node.parent;
      const isTop =
        scope.kind === 'module' &&
        statement?.type === 'expression_statement' &&
        statement.parent?.type === 'module';
      if (isTop && right && !this.tops.has(name) && !/^__\w+__$/.test(name)) {
        const lambda = right.type === 'lambda' ? right : undefined;
        const inside = lambda && field(lambda, 'parameters');
        const box = this.add({
          whole: node,
          name: left,
          kind: lambda ? 'function' : 'value',
          owner,
          params: inside?.children.map((child) => this.param(child)),
          signature: lambda
            ? `${name}(${inside ? this.flat(inside) : ''})`
            : type
              ? `${name}: ${this.flat(type)}`
              : name,
        });
        if (scope.names.get(name)?.k !== 'box') {
          scope.names.set(name, { k: 'box', id: box.id, value: type ? undefined : this.ref(right) });
        }
      } else this.bind(scope, name, bind);
      if (scope.kind === 'class' && scope.id) this.attribute(scope.id, name, bind, scope);
    } else if (left.type === 'attribute') {
      const object = field(left, 'object');
      const name = field(left, 'attribute');
      const self = selfOf(scope);
      if (object && name && self && this.say(object) === self.name) {
        this.attribute(self.classId, this.say(name), bind, scope);
      }
    } else {
      for (const name of this.targets(left)) this.bind(scope, name, { k: 'unknown' });
    }
    if (right) this.statement(right, scope, owner);
  }
  private attribute(classId: SymbolId, name: string, bind: Bind, scope: Scope) {
    const attributes = this.module.classes.get(classId)?.attributes;
    if (!attributes) return;
    const known = attributes.get(name);
    const says = (b: Bind) => (b.k === 'value' || b.k === 'typed') && b.ref.k !== 'unknown';
    if (!known || (!says(known.bind) && says(bind))) attributes.set(name, { bind, scope });
  }

  private imported(node: CodeNode, scope: Scope) {
    const from = field(node, 'module_name');
    const module = from ? this.say(from).replace(/\s/g, '') : undefined;
    const taken: string[] = [];
    for (const child of node.children) {
      if (child === from) continue;
      if (child.type === 'wildcard_import') {
        if (module !== undefined) this.module.stars.push(module);
        continue;
      }
      if (child.field !== 'name') continue;
      const alias = field(child, 'alias');
      const target = child.type === 'aliased_import' ? field(child, 'name') : child;
      if (!target) continue;
      const name = this.say(target).replace(/\s/g, '');
      if (module !== undefined) {
        taken.push(name);
        this.rebind(scope, alias ? this.say(alias) : name, { k: 'import', module, name });
      } else {
        this.module.imports.push({ module: name, names: [] });
        if (alias) this.rebind(scope, this.say(alias), { k: 'import', module: name });
        else {
          const head = name.split('.')[0] ?? name;
          this.rebind(scope, head, { k: 'import', module: head });
        }
      }
    }
    if (module !== undefined) this.module.imports.push({ module, names: taken });
  }
  /** `try: import fast as json / except: import json`: the first one counts. */
  private rebind(scope: Scope, name: string, bind: Bind) {
    if (!scope.names.has(name)) scope.names.set(name, bind);
  }

  // Expressions

  private ref(input: CodeNode): Ref {
    const node = pyBare(input);
    switch (node.type) {
      case 'identifier':
        return { k: 'name', name: this.say(node) };
      case 'attribute': {
        const object = field(node, 'object');
        const name = field(node, 'attribute');
        return object && name ? { k: 'attr', of: this.ref(object), name: this.say(name) } : UNKNOWN;
      }
      case 'call': {
        const fn = field(node, 'function');
        return fn ? { k: 'call', of: this.ref(fn) } : UNKNOWN;
      }
      case 'named_expression': {
        const value = field(node, 'value');
        return value ? this.ref(value) : UNKNOWN;
      }
      case 'boolean_operator': {
        // `shop or Shop()`
        const refs = node.children.map((child) => this.ref(child));
        return refs.find((ref) => ref.k === 'call') ?? UNKNOWN;
      }
      case 'conditional_expression': {
        const [yes, , no] = node.children;
        const first = yes ? this.ref(yes) : UNKNOWN;
        return first.k === 'call' || !no ? first : this.ref(no);
      }
      default:
        return UNKNOWN;
    }
  }
  /** The class in a type: `Shop`, `"Shop"`, `Optional[Shop]`, `Shop | None`. */
  private typeRef(node: CodeNode): Ref {
    const at = node.type === 'type' ? (node.children[0] ?? node) : node;
    if (at.type === 'string') {
      const said = this.say(at).replace(/^['"]+|['"]+$/g, '');
      const found = /^(?:Optional\[)?([\w.]+)\]?$/.exec(said.replace(/\s*\|\s*None$/, ''))?.[1];
      return found ? dotted(found) : UNKNOWN;
    }
    if (at.type === 'generic_type' || at.type === 'subscript') {
      const outer = at.children[0] ? this.say(at.children[0]) : '';
      if (!/(^|\.)(Optional|Annotated|Final|ClassVar|Self|Type|type)$/.test(outer)) return UNKNOWN;
      const inner = at.type === 'subscript' ? at.children[1] : at.children[1]?.children[0];
      return inner ? this.typeRef(inner) : UNKNOWN;
    }
    if (at.type === 'binary_operator') {
      const kinds = at.children.filter((child) => this.say(child) !== 'None');
      return kinds.length === 1 && kinds[0] ? this.typeRef(kinds[0]) : UNKNOWN;
    }
    return this.ref(at);
  }

  // Uses

  /** Goes through the code again, now that every name is known, and writes down what it uses. */
  private follow(node: CodeNode, scope: Scope, from: SymbolId) {
    const use = (at: CodeNode, kind: PyUse['kind'], ref = this.ref(at)) => {
      if (ref.k !== 'unknown') this.module.uses.push({ from, ref, kind, site: this.range(at), scope });
    };
    switch (node.type) {
      case 'comment':
      case 'type':
      case 'import_statement':
      case 'import_from_statement':
      case 'future_import_statement':
      case 'global_statement':
      case 'nonlocal_statement':
      case 'keyword_separator':
        return;
      case 'decorated_definition': {
        const definition = field(node, 'definition');
        const box = definition ? this.boxAt(definition) : undefined;
        for (const child of node.children) {
          if (child.type === 'decorator') this.follow(child, scope, box?.id ?? from);
        }
        if (definition) this.follow(definition, scope, from);
        return;
      }
      case 'class_definition': {
        const box = this.boxAt(node);
        const info = box && this.module.classes.get(box.id);
        for (const base of field(node, 'superclasses')?.children ?? []) {
          if (base.type === 'keyword_argument' || !box) continue;
          const plainBase = base.type === 'subscript' ? (base.children[0] ?? base) : base;
          const ref = this.ref(plainBase);
          if (ref.k === 'name' || ref.k === 'attr') {
            this.module.uses.push({ from: box.id, ref, kind: 'extends', site: this.range(base), scope });
          } else this.follow(base, scope, box.id);
        }
        const body = field(node, 'body');
        if (body) this.follow(body, info?.scope ?? scope, box?.id ?? from);
        return;
      }
      case 'function_definition': {
        const box = this.boxAt(node);
        const info = box && this.module.functions.get(box.id);
        for (const param of field(node, 'parameters')?.children ?? []) {
          const value = field(param, 'value');
          if (value) this.follow(value, scope, box?.id ?? from);
        }
        const body = field(node, 'body');
        if (body) this.follow(body, info?.scope ?? scope, box?.id ?? from);
        return;
      }
      case 'assignment': {
        const left = field(node, 'left');
        const right = field(node, 'right');
        const name = left?.type === 'identifier' ? this.say(left) : undefined;
        const box =
          name && scope.kind === 'module'
            ? this.module.symbols.find((s) => !s.parentId && s.name === name && this.isAt(s, node))
            : undefined;
        if (left && left.type !== 'identifier' && left.type !== 'pattern_list')
          this.follow(left, scope, from);
        if (right) this.follow(right, scope, box?.id ?? from);
        return;
      }
      case 'call': {
        const fn = field(node, 'function');
        if (fn) {
          const ref = this.ref(fn);
          if (ref.k === 'unknown') this.follow(fn, scope, from);
          else {
            this.module.uses.push({ from, ref, kind: 'calls', site: this.range(fn), scope });
            const object = fn.type === 'attribute' ? field(fn, 'object') : undefined;
            if (object) this.object(object, scope, from);
          }
        }
        for (const argument of field(node, 'arguments')?.children ?? []) this.follow(argument, scope, from);
        if (node.children.some((child) => child.type === 'generator_expression')) {
          for (const child of node.children)
            if (child.type === 'generator_expression') this.follow(child, scope, from);
        }
        return;
      }
      case 'keyword_argument': {
        const value = field(node, 'value');
        if (value) this.follow(value, scope, from);
        return;
      }
      case 'attribute': {
        const ref = this.ref(node);
        if (ref.k === 'unknown') break;
        use(node, 'uses', ref);
        const object = field(node, 'object');
        if (object) this.object(object, scope, from);
        return;
      }
      case 'identifier':
        use(node, 'uses');
        return;
      case 'lambda': {
        const body = field(node, 'body');
        const inner: Scope = { kind: 'function', parent: scope, names: new Map() };
        for (const param of field(node, 'parameters')?.children ?? []) {
          inner.names.set(this.param(param).name.replace(/^\*+/, ''), { k: 'unknown' });
        }
        if (body) this.follow(body, inner, from);
        return;
      }
      case 'for_statement':
      case 'for_in_clause':
        for (const child of node.children) if (child.field !== 'left') this.follow(child, scope, from);
        return;
      case 'as_pattern': {
        const [value] = node.children;
        if (value) this.follow(value, scope, from);
        return;
      }
      case 'named_expression': {
        const value = field(node, 'value');
        if (value) this.follow(value, scope, from);
        return;
      }
      default:
    }
    for (const child of node.children) this.follow(child, scope, from);
  }
  /** What stands before a dot. `shop` in `shop.add()` is only worth a wire when `shop` isn't followed. */
  private object(node: CodeNode, scope: Scope, from: SymbolId) {
    const at = pyBare(node);
    if (at.type === 'identifier') {
      const ref: Ref = { k: 'name', name: this.say(at) };
      this.module.uses.push({ from, ref, kind: 'uses', site: this.range(at), scope, head: true });
    } else this.follow(at, scope, from);
  }

  private boxAt(definition: CodeNode): SymbolNode | undefined {
    const name = field(definition, 'name');
    if (!name) return undefined;
    const at = this.tree.lines.at(name.start);
    return this.byName.get(`${at.line}:${at.column}`);
  }
  private index: Map<string, SymbolNode> | undefined;
  private get byName() {
    this.index ??= new Map(
      this.module.symbols.map((s) => [`${s.nameRange.start.line}:${s.nameRange.start.column}`, s]),
    );
    return this.index;
  }
  private isAt(symbol: SymbolNode, node: CodeNode) {
    const at = this.tree.lines.at(node.start);
    return symbol.range.start.line === at.line && symbol.range.start.column === at.column;
  }
}

/** Values given back by a function itself, not by functions inside it. */
function returned(node: CodeNode): CodeNode[] {
  if (node.type === 'return_statement') {
    const value = node.children.find((child) => child.type !== 'comment');
    return value ? [value] : [];
  }
  if (/^(function_definition|class_definition|lambda)$/.test(node.type)) return [];
  return node.children.flatMap(returned);
}

function selfOf(scope: Scope): Scope['self'] {
  for (let at: Scope | undefined = scope; at; at = at.parent) if (at.self) return at.self;
  return undefined;
}
function dotted(name: string): Ref {
  const [first = '', ...rest] = name.split('.');
  return rest.reduce<Ref>((of, part) => ({ k: 'attr', of, name: part }), { k: 'name', name: first });
}

/**
 * Boxes in one Go file, and everything needed later to follow its calls. Names made inside a
 * function are followed here, while going through it. Everything else is looked up in `links.ts`.
 */
import type { Param, ProjectPath, Range, SymbolId, SymbolKind, SymbolNode, WireKind } from '../../../shared';
import { symbolId } from '../../../shared';
import { firstSentence, hashText, Names } from '../text';
import { type CodeNode, type CodeTree, field, fields } from '../tree';
import { systemsOf } from './systems';

/** A type, as written. A pointer counts as what it points to. */
export type Ty =
  /** With `file` when it stands somewhere else than it was written. */
  | { k: 'named'; pkg?: string; name: string; args?: Ty[]; file?: ProjectPath }
  /** `T` in `func First[T any](list []T) T`. */
  | { k: 'param'; name: string; limit?: Ty }
  /** Anything with an index or an end: slices, arrays, channels. */
  | { k: 'list'; of: Ty }
  | { k: 'map'; key: Ty; of: Ty }
  | { k: 'func'; takes: Ty[]; gives: Ty[] }
  | { k: 'struct'; fields: GoField[] }
  | { k: 'interface'; methods: Record<string, { takes: Ty[]; gives: Ty[] }>; embeds: Ty[] }
  | { k: 'unknown' };
export interface GoField {
  name: string;
  type: Ty;
  /** Written without a name, so its fields and methods count as this one's. */
  embedded: boolean;
}

/** An expression, reduced to what can be followed. */
export type Ex =
  /** Something outside of functions, or built into Go. */
  | { k: 'name'; name: string }
  | { k: 'select'; of: Ex; name: string }
  | { k: 'call'; of: Ex; args: Ex[] }
  | { k: 'index'; of: Ex }
  /** Whatever gives a value of a known type. */
  | { k: 'typed'; type: Ty }
  /** One of several results. */
  | { k: 'part'; of: Ex; at: number }
  /** What a loop hands out: 0 for the key, 1 for the value. */
  | { k: 'each'; of: Ex; at: 0 | 1 }
  | { k: 'unknown' };
const UNKNOWN: Ex = { k: 'unknown' };
const NO_TYPE: Ty = { k: 'unknown' };

export interface GoType {
  id: SymbolId;
  name: string;
  params: string[];
  type: Ty;
  isAlias: boolean;
}
export interface GoFunc {
  id: SymbolId;
  name: string;
  /** The type it's a method of. */
  on?: string;
  /** What this method calls the type's own parameters. */
  onParams: string[];
  params: string[];
  takes: Ty[];
  gives: Ty[];
}
export interface GoValue {
  /** Constants have none. */
  id?: SymbolId;
  name: string;
  type?: Ty;
  value?: Ex;
}
export interface GoUse {
  from: SymbolId;
  ex: Ex;
  kind: Extract<WireKind, 'calls' | 'uses' | 'creates' | 'extends'>;
  site: Range;
  /** `shop` in `shop.Add()`: only counts when the use right before it led nowhere. */
  head?: true;
}
export interface GoModule {
  path: ProjectPath;
  package: string;
  /** Which computers it's for, see `systems.ts`. */
  systems: number;
  symbols: SymbolNode[];
  types: GoType[];
  funcs: GoFunc[];
  values: GoValue[];
  imports: Array<{ name?: string; path: string }>;
  uses: GoUse[];
  lines: number;
  shape: string;
  problem?: string;
}

export const readGo = (path: ProjectPath, tree: CodeTree): GoModule => new Reader(path, tree).read();

const SCOPES = new Set(
  `block if_statement for_statement expression_switch_statement type_switch_statement select_statement
  expression_case type_case communication_case default_case`.split(/\s+/),
);

class Reader {
  private module: GoModule;
  private names = new Names();
  private text: string;
  /** Names made in the functions around this place, and types made there. */
  private values: Array<Map<string, Ex>> = [];
  private types: Array<Map<string, Ty>> = [];
  private from: SymbolId;

  constructor(
    private path: ProjectPath,
    private tree: CodeTree,
  ) {
    this.text = tree.text;
    this.from = path;
    this.module = {
      path,
      package: '',
      systems: systemsOf(path, tree.text),
      symbols: [],
      types: [],
      funcs: [],
      values: [],
      imports: [],
      uses: [],
      lines: tree.lines.count,
      shape: '',
      problem: isNewerGo(tree) ? undefined : tree.problem,
    };
  }

  read(): GoModule {
    const { module } = this;
    for (const node of this.tree.root.children) this.top(node);
    // Methods belong to their type when it's in the same file.
    const typeIds = new Map(module.types.map((type) => [type.name, type.id]));
    for (const fn of module.funcs) {
      const box = fn.on ? module.symbols.find((s) => s.id === fn.id) : undefined;
      if (box) box.parentId = typeIds.get(fn.on ?? '');
    }
    module.shape = hashText(
      JSON.stringify([
        module.package,
        module.systems,
        module.types,
        module.funcs,
        module.values,
        module.imports,
      ]),
    );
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

  // The top of a file

  private top(node: CodeNode) {
    switch (node.type) {
      case 'package_clause':
        this.module.package = this.say(node.children.find((child) => child.type === 'package_identifier'));
        return;
      case 'import_declaration':
        for (const spec of this.specs(node, 'import_spec')) {
          const path = this.say(field(spec, 'path')).slice(1, -1);
          const name = field(spec, 'name');
          if (path) this.module.imports.push({ path, name: name && this.say(name) });
        }
        return;
      case 'type_declaration':
        for (const spec of node.children) this.typeSpec(spec, node);
        return;
      case 'const_declaration':
        for (const spec of this.specs(node, 'const_spec')) {
          for (const name of fields(spec, 'name')) this.module.values.push({ name: this.say(name) });
          this.readAll(field(spec, 'value'));
        }
        return;
      case 'var_declaration':
        for (const spec of this.specs(node, 'var_spec')) this.variable(spec, node);
        return;
      case 'function_declaration':
      case 'method_declaration':
        this.func(node);
        return;
      default:
    }
  }
  /** `var a = 1` and `var ( a = 1 )` hold the same. */
  private specs(node: CodeNode, type: string): CodeNode[] {
    return node.children.flatMap((child) =>
      child.type === type ? [child] : child.type === `${type}_list` ? this.specs(child, type) : [],
    );
  }

  private typeSpec(spec: CodeNode, declaration: CodeNode) {
    if (spec.type !== 'type_spec' && spec.type !== 'type_alias') return;
    const name = field(spec, 'name');
    const type = field(spec, 'type');
    if (!name || !type || this.say(name) === '_') return;
    const isOnly = declaration.children.filter((child) => child.type !== 'comment').length === 1;
    const word = type.type === 'struct_type' ? 'struct' : type.type === 'interface_type' ? 'interface' : '';
    const title = `type ${this.say(name)}${this.flat(field(spec, 'type_parameters'))}`;
    const box = this.add({
      whole: isOnly ? declaration : spec,
      name,
      kind: word === 'struct' ? 'class' : 'type',
      signature: word
        ? `${title} ${word}`
        : `${title} ${spec.type === 'type_alias' ? '= ' : ''}${this.flat(type)}`,
    });
    const params = this.typeParams(spec);
    this.types.push(params);
    this.from = box.id;
    const read = this.type(type);
    this.module.types.push({
      id: box.id,
      name: box.name,
      params: [...params.keys()],
      type: read,
      isAlias: spec.type === 'type_alias',
    });
    if (type.type === 'struct_type' || type.type === 'interface_type') this.embedded(type);
    this.types.pop();
    this.from = this.path;
  }
  /** What a struct or an interface is made on top of. */
  private embedded(node: CodeNode) {
    const list = node.type === 'struct_type' ? (node.children[0]?.children ?? []) : node.children;
    for (const child of list) {
      if (child.type !== 'field_declaration' && child.type !== 'type_elem') continue;
      if (field(child, 'name') || child.children.length !== 1) continue;
      const at = nameOfType(field(child, 'type') ?? child.children[0]);
      if (at) this.use(this.typeAsEx(at), 'extends', field(at, 'name') ?? at);
    }
  }

  private variable(spec: CodeNode, declaration: CodeNode) {
    const names = fields(spec, 'name');
    const type = field(spec, 'type');
    const list = (field(spec, 'value')?.children ?? []).filter((child) => child.type !== 'comment');
    const boxes = names.map((name) => {
      if (this.say(name) === '_') return undefined;
      const isOnly =
        names.length === 1 && declaration.children.filter((c) => c.type !== 'comment').length === 1;
      return this.add({
        whole: isOnly && declaration.children.includes(spec) ? declaration : spec,
        name,
        kind: 'value',
        signature: `${this.say(name)}${type ? ` ${this.flat(type)}` : ''}`,
      });
    });
    const values = list.map((node, index) => {
      this.from = boxes[index]?.id ?? this.path;
      const value = this.ex(node);
      this.from = this.path;
      return value;
    });
    for (const [index, box] of boxes.entries()) {
      if (!box) continue;
      const only = values.length === 1 && names.length > 1 ? values[0] : undefined;
      this.module.values.push({
        id: box.id,
        name: box.name,
        type: type && this.type(type),
        value: only ? { k: 'part', of: only, at: index } : values[index],
      });
    }
  }

  private func(node: CodeNode) {
    const name = field(node, 'name');
    // `func _()` is only there for the compiler to look at.
    if (!name || this.say(name) === '_') return;
    const receiver = field(node, 'receiver')?.children.find(
      (child) => child.type === 'parameter_declaration',
    );
    const receiverType = receiver && nameOfType(field(receiver, 'type'));
    const on = receiverType && this.say(receiverType);
    const generic = receiverType?.parent?.type === 'generic_type' ? receiverType.parent : undefined;
    const onParams = (field(generic, 'type_arguments')?.children ?? []).map((child) => this.flat(child));

    const own = this.typeParams(node);
    const known = new Map(own);
    for (const param of onParams) known.set(param, { k: 'param', name: param });
    this.types.push(known);
    const parameters = field(node, 'parameters');
    const result = field(node, 'result');
    const { takes, params, names } = this.taken(parameters);
    const gives = this.given(result);
    const box = this.add({
      whole: node,
      name,
      outer: on,
      kind: on ? 'method' : 'function',
      params,
      returns: result && this.flat(result),
      signature: `${this.say(name)}${this.flat(field(node, 'type_parameters'))}${this.flat(parameters)}${result ? ` ${this.flat(result)}` : ''}`,
    });
    this.module.funcs.push({
      id: box.id,
      name: box.name,
      on,
      onParams,
      params: [...own.keys()],
      takes,
      gives,
    });

    const inside = new Map<string, Ex>(names);
    const self = receiver && field(receiver, 'name');
    if (self && on) {
      const args: Ty[] = onParams.map((param) => ({ k: 'param', name: param }));
      inside.set(this.say(self), {
        k: 'typed',
        type: { k: 'named', name: on, args: args.length ? args : undefined },
      });
    }
    for (const [given, ex] of this.taken(result).names) inside.set(given, ex);
    this.from = box.id;
    this.within(inside, () => this.walk(field(node, 'body')));
    this.types.pop();
    this.from = this.path;
  }

  private add(input: {
    whole: CodeNode;
    name: CodeNode;
    kind: SymbolKind;
    signature: string;
    outer?: string;
    params?: Param[];
    returns?: string;
  }): SymbolNode {
    const { whole, outer, signature } = input;
    const name = this.say(input.name);
    const range = this.range(whole);
    const symbol: SymbolNode = {
      id: symbolId(this.path, this.names.take(outer ? `${outer}.${name}` : name)),
      name,
      kind: input.kind,
      path: this.path,
      range,
      nameRange: this.range(input.name),
      params: input.params ?? [],
      returns: input.returns,
      signature: signature.length > 240 ? `${signature.slice(0, 237)}...` : signature,
      doc: this.commentAbove(whole),
      exported: /^\p{Lu}/u.test(name),
      async: false,
      lines: range.end.line - range.start.line + 1,
      bodyHash: this.hash(whole, name),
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
      if (text === ',' && /^[)\]}]$/.test(tokens[i + 1]?.text ?? '')) continue;
      parts.push(text === ownName && tokens[i - 1]?.text !== '.' ? '\u0000' : text);
    }
    return hashText(parts.join(' '));
  }
  private commentAbove(node: CodeNode): string | undefined {
    const siblings = node.parent?.children ?? [];
    let line = this.tree.lines.at(node.start).line;
    const said: string[] = [];
    for (let i = siblings.indexOf(node) - 1; i >= 0; i--) {
      const comment = siblings[i]!;
      if (comment.type !== 'comment' || this.tree.lines.at(comment.end).line !== line - 1) break;
      const text = this.say(comment);
      line = this.tree.lines.at(comment.start).line;
      // `//go:embed` and `//nolint` are for tools.
      if (/^\/\/(go:|nolint|line |export |\+build|#)/.test(text)) continue;
      said.unshift(text.replace(/^\/\/ ?/, '').replace(/^\/\*+|\*+\/$/g, ''));
    }
    const text = said.join('\n').trim();
    return /[a-z]/i.test(text) && text.includes(' ') ? firstSentence(text) : undefined;
  }

  // Types

  private typeParams(node: CodeNode): Map<string, Ty> {
    const found = new Map<string, Ty>();
    for (const child of field(node, 'type_parameters')?.children ?? []) {
      const [limit] = (field(child, 'type')?.children ?? []).filter((c) => c.type !== 'comment');
      for (const name of fields(child, 'name')) {
        found.set(this.say(name), { k: 'param', name: this.say(name), limit: limit && this.type(limit) });
      }
    }
    return found;
  }
  /** What a list of parameters makes, in three ways. */
  private taken(list: CodeNode | undefined) {
    const takes: Ty[] = [];
    const params: Param[] = [];
    const names = new Map<string, Ex>();
    if (list?.type !== 'parameter_list') return { takes, params, names };
    for (const child of list.children) {
      if (child.type === 'comment') continue;
      const isRest = child.type === 'variadic_parameter_declaration';
      const written = field(child, 'type');
      const type = written ? this.type(written) : NO_TYPE;
      const own: Ty = isRest ? { k: 'list', of: type } : type;
      const said = `${isRest ? '...' : ''}${this.flat(written)}`;
      const called = fields(child, 'name').map((name) => this.say(name));
      for (const name of called) {
        params.push({ name, type: said, optional: isRest });
        if (name !== '_') names.set(name, { k: 'typed', type: own });
      }
      for (let i = 0; i < Math.max(called.length, 1); i++) takes.push(own);
    }
    return { takes, params, names };
  }
  private given(result: CodeNode | undefined): Ty[] {
    if (!result) return [];
    return result.type === 'parameter_list' ? this.taken(result).takes : [this.type(result)];
  }

  private type(node: CodeNode | undefined): Ty {
    switch (node?.type) {
      case 'type_identifier':
      case 'identifier': {
        const name = this.say(node);
        for (let i = this.types.length - 1; i >= 0; i--) {
          const known = this.types[i]?.get(name);
          if (known) return known;
        }
        return { k: 'named', name };
      }
      case 'qualified_type':
        return { k: 'named', pkg: this.say(field(node, 'package')), name: this.say(field(node, 'name')) };
      case 'selector_expression':
        return { k: 'named', pkg: this.say(field(node, 'operand')), name: this.say(field(node, 'field')) };
      case 'generic_type': {
        const of = this.type(field(node, 'type'));
        const args = (field(node, 'type_arguments')?.children ?? []).map((child) => this.type(child));
        return of.k === 'named' ? { ...of, args } : of;
      }
      case 'type_elem':
      case 'type_constraint':
      case 'pointer_type':
      case 'parenthesized_type':
      case 'negated_type':
      case 'parenthesized_expression':
      case 'unary_expression':
        return node.children.length === 1 ? this.type(node.children[0]) : NO_TYPE;
      case 'slice_type':
      case 'array_type':
      case 'implicit_length_array_type':
        return { k: 'list', of: this.type(field(node, 'element')) };
      case 'channel_type':
        return { k: 'list', of: this.type(field(node, 'value')) };
      case 'map_type':
        return { k: 'map', key: this.type(field(node, 'key')), of: this.type(field(node, 'value')) };
      case 'function_type':
        return {
          k: 'func',
          takes: this.taken(field(node, 'parameters')).takes,
          gives: this.given(field(node, 'result')),
        };
      case 'struct_type': {
        const list = node.children.find((child) => child.type === 'field_declaration_list')?.children ?? [];
        return {
          k: 'struct',
          fields: list.flatMap((child): GoField[] => {
            if (child.type !== 'field_declaration') return [];
            const written = field(child, 'type');
            const type = this.type(written);
            const names = fields(child, 'name');
            if (names.length > 0)
              return names.map((name) => ({ name: this.say(name), type, embedded: false }));
            const at = nameOfType(written);
            return at ? [{ name: this.say(field(at, 'name') ?? at), type, embedded: true }] : [];
          }),
        };
      }
      case 'interface_type': {
        const methods: Extract<Ty, { k: 'interface' }>['methods'] = {};
        const embeds: Ty[] = [];
        for (const child of node.children) {
          if (child.type === 'method_elem') {
            methods[this.say(field(child, 'name'))] = {
              takes: this.taken(field(child, 'parameters')).takes,
              gives: this.given(field(child, 'result')),
            };
          } else if (child.type !== 'comment')
            embeds.push(child.children.length === 1 ? this.type(child) : NO_TYPE);
        }
        return { k: 'interface', methods, embeds };
      }
      default:
        return NO_TYPE;
    }
  }
  /** A type's name where a value could stand: `Tea`, `shop.Tea`. */
  private typeAsEx(node: CodeNode): Ex {
    if (node.type === 'qualified_type') {
      const of: Ex = { k: 'name', name: this.say(field(node, 'package')) };
      return { k: 'select', of, name: this.say(field(node, 'name')) };
    }
    const type = this.type(node);
    return type.k === 'named' ? { k: 'name', name: type.name } : { k: 'typed', type };
  }

  // Inside functions

  private within(names: Map<string, Ex>, run: () => void) {
    this.values.push(names);
    this.types.push(new Map());
    run();
    this.values.pop();
    this.types.pop();
  }
  private local(name: string): Ex | undefined {
    for (let i = this.values.length - 1; i >= 0; i--) {
      const known = this.values[i]?.get(name);
      if (known) return known;
    }
    return undefined;
  }
  private make(name: CodeNode, ex: Ex) {
    const word = this.say(name);
    if (name.type === 'identifier' && word !== '_') this.values[this.values.length - 1]?.set(word, ex);
  }
  /** `a, b := f()` and `a, b := 1, 2` */
  private makeAll(names: CodeNode[], values: Ex[]) {
    const [only] = values;
    for (const [at, name] of names.entries()) {
      const value =
        values.length === 1 && names.length > 1 && only ? { k: 'part' as const, of: only, at } : values[at];
      this.make(name, value ?? UNKNOWN);
    }
  }
  private use(ex: Ex, kind: GoUse['kind'], at: CodeNode): GoUse {
    const use: GoUse = { from: this.from, ex, kind, site: this.range(at) };
    this.module.uses.push(use);
    return use;
  }
  private readAll(node: CodeNode | undefined): Ex[] {
    if (!node) return [];
    if (node.type !== 'expression_list') return [this.ex(node)];
    return node.children.filter((child) => child.type !== 'comment').map((child) => this.ex(child));
  }

  private walk(node: CodeNode | undefined): void {
    if (!node) return;
    if (SCOPES.has(node.type)) {
      this.within(new Map(), () => this.inside(node));
      return;
    }
    switch (node.type) {
      case 'comment':
      case 'label_name':
        return;
      case 'short_var_declaration': {
        const values = this.readAll(field(node, 'right'));
        this.makeAll(field(node, 'left')?.children ?? [], values);
        return;
      }
      case 'var_spec':
      case 'const_spec': {
        const type = field(node, 'type');
        const values = this.readAll(field(node, 'value'));
        const names = fields(node, 'name');
        if (type) for (const name of names) this.make(name, { k: 'typed', type: this.type(type) });
        else this.makeAll(names, values);
        return;
      }
      case 'type_spec':
      case 'type_alias': {
        const name = this.say(field(node, 'name'));
        const known = this.types[this.types.length - 1];
        known?.set(name, NO_TYPE);
        known?.set(name, this.type(field(node, 'type')));
        return;
      }
      case 'range_clause': {
        const right = field(node, 'right');
        const left = field(node, 'left');
        const [of] = this.readAll(right);
        if (!left || !right) return;
        if (!this.text.slice(left.end, right.start).includes(':=')) return void this.readAll(left);
        for (const [at, name] of left.children.entries()) {
          this.make(name, of && at < 2 ? { k: 'each', of, at: at === 0 ? 0 : 1 } : UNKNOWN);
        }
        return;
      }
      case 'receive_statement': {
        const right = field(node, 'right');
        const left = field(node, 'left');
        const values = this.readAll(right);
        if (!left || !right) return;
        if (this.text.slice(left.end, right.start).includes(':=')) this.makeAll(left.children, values);
        else this.readAll(left);
        return;
      }
      case 'expression_statement':
      case 'expression_list':
      case 'return_statement':
      case 'assignment_statement':
      case 'inc_statement':
      case 'dec_statement':
      case 'send_statement':
      case 'go_statement':
      case 'defer_statement':
      case 'statement_list':
      case 'labeled_statement':
      case 'for_clause':
      case 'var_declaration':
      case 'const_declaration':
      case 'type_declaration':
      case 'var_spec_list':
      case 'ERROR':
        for (const child of node.children) this.walk(child);
        return;
      default:
        this.ex(node);
    }
  }
  private inside(node: CodeNode) {
    if (node.type !== 'type_switch_statement') {
      for (const child of node.children) this.walk(child);
      return;
    }
    // `switch tea := x.(type)`: in every case the name has another type.
    const alias = field(node, 'alias')?.children[0];
    const start = field(node, 'initializer');
    this.walk(start);
    const value = field(node, 'value');
    const of = value ? this.ex(value) : UNKNOWN;
    for (const child of node.children) {
      if (child.type !== 'type_case' && child.type !== 'default_case') continue;
      this.within(new Map(), () => {
        const types = fields(child, 'type');
        if (alias) this.make(alias, types.length === 1 ? { k: 'typed', type: this.type(types[0]) } : of);
        for (const inner of child.children) if (inner.field !== 'type') this.walk(inner);
      });
    }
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
      case 'selector_expression':
        return this.select(node, 'uses');
      case 'parenthesized_expression':
      case 'literal_element': {
        const inner = node.children.find((child) => child.type !== 'comment');
        return inner ? this.ex(inner) : UNKNOWN;
      }
      case 'call_expression':
        return this.call(node);
      case 'type_conversion_expression': {
        // `New[int](3)` looks the same to the parser.
        const type = field(node, 'type');
        const at = nameOfType(type);
        const operand = field(node, 'operand');
        const isNamed = type?.type === 'generic_type' || type === at;
        const of = at && isNamed ? this.typeAsEx(at) : undefined;
        if (at && of) this.use(of, 'calls', field(at, 'name') ?? at);
        const args = operand ? [this.ex(operand)] : [];
        return of ? { k: 'call', of, args } : { k: 'typed', type: this.type(type) };
      }
      case 'composite_literal': {
        const type = field(node, 'type');
        this.creates(type);
        const isKeyed = type?.type === 'map_type' || /array|slice/.test(type?.type ?? '');
        this.literal(field(node, 'body'), isKeyed);
        return { k: 'typed', type: this.type(type) };
      }
      case 'literal_value':
        this.literal(node, false);
        return UNKNOWN;
      case 'func_literal': {
        const result = field(node, 'result');
        const { takes, names } = this.taken(field(node, 'parameters'));
        for (const [given, ex] of this.taken(result).names) names.set(given, ex);
        this.within(names, () => this.walk(field(node, 'body')));
        return { k: 'typed', type: { k: 'func', takes, gives: this.given(result) } };
      }
      case 'unary_expression': {
        const operand = field(node, 'operand');
        const sign = this.text[node.start];
        const of = operand ? this.ex(operand) : UNKNOWN;
        if (sign === '&' || sign === '*') return of;
        return sign === '<' ? { k: 'index', of } : UNKNOWN;
      }
      case 'index_expression': {
        const operand = field(node, 'operand');
        const index = field(node, 'index');
        const of = operand ? this.ex(operand) : UNKNOWN;
        if (index) this.ex(index);
        return { k: 'index', of };
      }
      case 'slice_expression': {
        const operand = field(node, 'operand');
        const of = operand ? this.ex(operand) : UNKNOWN;
        for (const child of node.children) if (child !== operand) this.ex(child);
        return of;
      }
      case 'type_assertion_expression': {
        const operand = field(node, 'operand');
        if (operand) this.ex(operand);
        return { k: 'typed', type: this.type(field(node, 'type')) };
      }
      case 'type_instantiation_expression': {
        const [of] = node.children;
        return of ? this.ex(of) : UNKNOWN;
      }
      case 'comment':
        return UNKNOWN;
      default:
        if (/_type$/.test(node.type)) return { k: 'typed', type: this.type(node) };
        for (const child of node.children) this.ex(child);
        return UNKNOWN;
    }
  }
  private select(node: CodeNode, kind: 'uses' | 'calls'): Ex {
    const operand = field(node, 'operand');
    const name = field(node, 'field');
    if (!operand || !name) return UNKNOWN;
    const use = this.use(UNKNOWN, kind, name);
    use.ex = { k: 'select', of: this.ex(operand, true), name: this.say(name) };
    return use.ex;
  }
  private call(node: CodeNode): Ex {
    const list = (field(node, 'arguments')?.children ?? []).filter((child) => child.type !== 'comment');
    let fn = field(node, 'function');
    while (fn?.type === 'parenthesized_expression' && fn.children.length === 1) fn = fn.children[0];
    if (!fn) return UNKNOWN;
    const word = fn.type === 'identifier' && !this.local(this.say(fn)) ? this.say(fn) : '';
    if ((word === 'new' || word === 'make') && list[0]) {
      if (word === 'new') this.creates(list[0]);
      for (const child of list.slice(1)) this.ex(child);
      return { k: 'typed', type: this.type(list[0]) };
    }
    let of: Ex;
    if (word) {
      of = { k: 'name', name: word };
      this.use(of, 'calls', fn);
    } else if (fn.type === 'selector_expression') of = this.select(fn, 'calls');
    else if (
      (fn.type === 'type_instantiation_expression' || fn.type === 'index_expression') &&
      fn.children[0]
    ) {
      // `First[Tea](list)` when it can also be read as an index.
      const [inner] = fn.children;
      if (inner.type === 'identifier' && !this.local(this.say(inner))) {
        of = { k: 'name', name: this.say(inner) };
        this.use(of, 'calls', inner);
      } else if (inner.type === 'selector_expression') of = { k: 'index', of: this.select(inner, 'calls') };
      else of = this.ex(fn);
      if (fn.type === 'index_expression') of = { k: 'index', of };
    } else of = this.ex(fn);
    return { k: 'call', of, args: list.map((child) => this.ex(child)) };
  }
  private creates(type: CodeNode | undefined) {
    const at = nameOfType(type);
    // `[]Tea{}` makes a list, not a tea.
    if (!at || (type !== at && type?.type !== 'generic_type')) return;
    if (at.type === 'identifier' && this.local(this.say(at))) return;
    this.use(this.typeAsEx(at), 'creates', field(at, 'name') ?? at);
  }
  private literal(body: CodeNode | undefined, isKeyed: boolean) {
    for (const child of body?.children ?? []) {
      if (child.type !== 'keyed_element') {
        this.ex(child);
        continue;
      }
      const key = field(child, 'key');
      const value = field(child, 'value');
      // `Name:` in a struct is a field and not a name to look up.
      if (key && (isKeyed || key.children[0]?.type !== 'identifier')) this.ex(key);
      if (value) this.ex(value);
    }
  }
}

/** `new("mint")` and `func (s Shelf) Map[T any]()` are newer than the grammar, and no mistake. */
function isNewerGo({ problem, text }: CodeTree): boolean {
  const at = Number(/^Line (\d+)/.exec(problem ?? '')?.[1] ?? 0);
  if (at === 0) return false;
  const line = text.split('\n')[at - 1] ?? '';
  return /\bnew\([^()]*\S/.test(line) || /^func \([^()]*\) \w+\[/.test(line);
}

/** `Tea` in `*Tea`, `Tea[int]` and `(Tea)`; `shop.Tea` stays whole. */
function nameOfType(node: CodeNode | undefined): CodeNode | undefined {
  let at = node;
  while (at) {
    if (/^(type_identifier|qualified_type|identifier)$/.test(at.type)) return at;
    if (at.type === 'generic_type') at = field(at, 'type');
    else if (/^(pointer_type|parenthesized_type|type_elem)$/.test(at.type)) at = at.children[0];
    else return undefined;
  }
  return undefined;
}

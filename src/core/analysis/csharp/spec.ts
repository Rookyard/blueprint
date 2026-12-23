/** What C# looks like to the common reader. */

import {
  type BoxRule,
  type Ex,
  type Import,
  lastName,
  type OwnRule,
  type Reader,
  type Spec,
  START_OF,
  type Ty,
  UNKNOWN,
} from '../common';
import { type CodeNode, field, fields } from '../tree';
import { implied } from './projects';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
export const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const has = (node: CodeNode, read: Reader, word: RegExp) =>
  node.children.some((child) => child.type === 'modifier' && word.test(read.say(child)));
const typed = (type: Ty | undefined): Ex => (type ? { k: 'typed', type } : UNKNOWN);

// Types

/** `Task<Cart>` is `Task`, `global::Shop.Cart` is `Shop`, `Cart`. */
function pathOf(node: CodeNode | undefined, read: Reader): string[] {
  if (!node) return [];
  if (node.type === 'qualified_name')
    return [...pathOf(field(node, 'qualifier'), read), ...pathOf(field(node, 'name'), read)];
  if (node.type === 'alias_qualified_name') return pathOf(field(node, 'name'), read);
  if (node.type === 'generic_name') return pathOf(real(node)[0], read);
  return [read.say(node).replace(/^@/, '')];
}
const argsOf = (node: CodeNode | undefined): CodeNode[] => {
  if (!node) return [];
  if (node.type === 'qualified_name' || node.type === 'member_access_expression')
    return argsOf(field(node, 'name'));
  return real(node.children.find((child) => child.type === 'type_argument_list'));
};
function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'identifier':
    case 'predefined_type':
      return read.known(pathOf(node, read));
    case 'qualified_name':
    case 'alias_qualified_name':
    case 'generic_name': {
      const path = pathOf(node, read);
      const args = argsOf(node).flatMap((child) => type(child, read) ?? []);
      const name = path[path.length - 1] ?? '';
      if (/^(Action|Predicate|EventHandler|UnityAction)$/.test(name)) return { path, calls: true, args: [] };
      if (name === 'Func') return { path, calls: true, args: args.slice(-1) };
      const base = read.known(path);
      return base && args.length > 0 ? { ...base, args } : base;
    }
    case 'array_type': {
      const inner = read.type(field(node, 'type'));
      return { path: ['[]'], args: inner ? [inner] : [] };
    }
    case 'nullable_type':
    case 'pointer_type':
    case 'ref_type':
    case 'scoped_type':
      return read.type(field(node, 'type'));
    case 'primary_constructor_base_type':
      return read.type(field(node, 'type'));
    default:
      return undefined;
  }
}
const actions = (written: CodeNode | undefined, read: Reader): Ty | undefined => {
  const ty = read.type(written);
  return ty && /^(Action|EventHandler|UnityAction)$/.test(ty.path[ty.path.length - 1] ?? '')
    ? { ...ty, calls: true, args: [] }
    : ty;
};

// Boxes

const isInInterface = (node: CodeNode) => node.parent?.parent?.type === 'interface_declaration';
/** Without a word about it, a member is only for its own type, and a type for the whole project. */
const isOpen = (node: CodeNode, read: Reader) =>
  has(node, read, /^(public|internal|protected)$/) ||
  isInInterface(node) ||
  node.children.some((child) => child.type === 'explicit_interface_specifier');
const seen = {
  isExported: isOpen,
  isHidden: (node: CodeNode, read: Reader) => !isOpen(node, read),
  isAsync: (node: CodeNode, read: Reader) => has(node, read, /^async$/),
};
const isMember = (node: CodeNode) =>
  node.parent?.type === 'declaration_list' &&
  !/^(file_scoped_)?namespace/.test(node.parent.parent?.type ?? '');

/** Up to its body, on one line and without the notes above it. */
const signature =
  (body: (node: CodeNode, read: Reader) => CodeNode | undefined) => (node: CodeNode, read: Reader) => {
    const notes = node.children.filter((child) => child.type === 'attribute_list');
    const start = notes[notes.length - 1]?.end ?? node.start;
    return read.tree.text
      .slice(start, body(node, read)?.start ?? node.end)
      .slice(0, START_OF)
      .replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, ' ')
      .replace(/\s+/g, ' ')
      .replace(/([([]) /g, '$1')
      .replace(/ ([)\]])/g, '$1')
      .replace(/\s*(\{|=>?|;)?\s*$/, '')
      .trim();
  };
const bodyOf = (node: CodeNode) => field(node, 'body');

const method: BoxRule = {
  kind: 'function',
  returns: (node) => field(node, 'returns') ?? field(node, 'type'),
  signature: signature(bodyOf),
  ...seen,
};
/** `static decimal Sum(this Cart cart)` can be called like a method of a cart. */
const added = (node: CodeNode, read: Reader) => {
  const [first] = real(field(node, 'parameters'));
  const isAdded = first?.type === 'parameter' && has(first, read, /^this$/);
  return isAdded ? field(first, 'type') : undefined;
};
const methods: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = field(node, 'name');
    if (!name) return;
    const { symbols, decls } = read.module;
    const [at, from] = [symbols.length, decls.length];
    read.box(node, name, 'function', method, field(node, 'body'));
    const [box, own] = [symbols[at], decls[from]];
    const on = added(node, read);
    if (!on || !box || !own) return;
    const [least = 0, most = 0] = own.takes ?? [];
    read.announce(name, 'method', {
      ...own,
      on: read.type(on) ?? { path: ['object'] },
      takes: [least - 1, Math.max(0, most - 1)],
      isAdded: true,
    });
  },
  { rule: method },
);

/** With `: base(owner)` in it, which runs first. */
const makerBody = (node: CodeNode) => {
  const body = field(node, 'body');
  const first = node.children.find((child) => child.type === 'constructor_initializer');
  return body && first
    ? { ...body, type: 'block', children: body.type === 'block' ? [first, ...body.children] : [first, body] }
    : body;
};
const maker: BoxRule = {
  kind: 'function',
  called: 'constructor',
  body: makerBody,
  returns: () => undefined,
  signature: signature(bodyOf),
  ...seen,
};

/** `Total => Items.Sum()` and `Total { get { ... } }` are code. `Total { get; set; }` is kept. */
const workedOut = (node: CodeNode): CodeNode | undefined => {
  const value = field(node, 'value');
  if (value?.type === 'arrow_expression_clause') return value;
  const accessors = field(node, 'accessors');
  return real(accessors).some((one) => field(one, 'body')) ? accessors : undefined;
};
const property: BoxRule = {
  kind: 'function',
  body: workedOut,
  params: () => undefined,
  returns: (node) => field(node, 'type'),
  signature: signature(workedOut),
  isRead: true,
  ...seen,
};
const properties: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = field(node, 'name');
    const body = workedOut(node);
    if (body && name) read.box(node, name, 'function', property, body);
    const value = field(node, 'value');
    if (value !== body) read.walk(value);
  },
  { rule: property },
);

const declared = (node: CodeNode) => node.children.find((child) => child.type === 'variable_declaration');
const declarators = (node: CodeNode | undefined) =>
  real(node).filter((child) => child.type === 'variable_declarator');
const valueIn = (one: CodeNode) =>
  real(one).find((child) => child !== field(one, 'name') && child.type !== 'bracketed_argument_list');
/** A value that never changes and that others can see is worth a box. */
const isConstant = (node: CodeNode, read: Reader) =>
  node.type === 'field_declaration' &&
  isOpen(node, read) &&
  (has(node, read, /^const$/) || (has(node, read, /^static$/) && has(node, read, /^readonly$/)));
const constant: BoxRule = {
  kind: 'value',
  name: (node) => field(declarators(declared(node))[0] ?? node, 'name'),
  type: (node) => field(declared(node) ?? node, 'type'),
  signature: (node, read) => signature(() => undefined)(node, read),
  ...seen,
};
const keeps: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const all = declarators(declared(node));
    for (const one of all) {
      const name = field(one, 'name');
      const value = valueIn(one);
      if (name && isConstant(node, read))
        read.box(node, name, 'value', { ...constant, inside: () => read.walk(value) });
      else read.walk(value);
    }
  },
  { rule: constant },
);

/** What an object keeps, the parts of a record and what a class takes included. */
function kept(node: CodeNode, read: Reader): Array<{ name: CodeNode; ty?: Ty }> {
  const found: Array<{ name: CodeNode; ty?: Ty }> = [];
  const taken = node.children.find((child) => child.type === 'parameter_list');
  for (const { at, ty } of taken ? params(taken, read) : []) if (at) found.push({ name: at, ty });
  for (const child of real(field(node, 'body'))) {
    if (/^(event_)?field_declaration$/.test(child.type) && !isConstant(child, read)) {
      const whole = declared(child);
      const ty = actions(field(whole ?? child, 'type'), read);
      for (const one of declarators(whole)) {
        const name = field(one, 'name');
        if (name) found.push({ name, ty });
      }
    } else if (child.type === 'property_declaration' && !workedOut(child)) {
      const name = field(child, 'name');
      if (name) found.push({ name, ty: actions(field(child, 'type'), read) });
    }
  }
  return found;
}
const holder = (kind: 'class' | 'type'): BoxRule => ({
  kind,
  bases: (node, read) => {
    const name = field(node, 'name');
    const bases = real(node.children.find((child) => child.type === 'base_list')).filter(
      (child) => child.type !== 'argument_list',
    );
    // A piece of a class leads to the piece where most of it is.
    return name && has(node, read, /^partial$/) ? [name, ...bases] : bases;
  },
  fields: kept,
  signature: signature(bodyOf),
  isPart: (node, read) => has(node, read, /^partial$/),
  isExported: (node, read) => !isMember(node) || isOpen(node, read),
  isHidden: (node, read) => isMember(node) && !isOpen(node, read),
});

function params(at: CodeNode, read: Reader): ReturnType<Spec['params']> {
  const found: ReturnType<Spec['params']> = [];
  for (const child of real(at)) {
    if (child.type !== 'parameter') continue;
    const name = field(child, 'name');
    const written = field(child, 'type');
    if (!name) continue;
    const optional = child.children.some(
      (one) => !one.field && !/^(attribute_list|modifier|comment)$/.test(one.type),
    );
    found.push({
      name: read.say(name).replace(/^@/, ''),
      type: read.flat(written) || undefined,
      ty: actions(written, read),
      at: name,
      ...(optional ? { optional } : {}),
    });
  }
  // `params string[] rest` stands in the list itself.
  const rest = field(at, 'name');
  if (rest) {
    const written = field(at, 'type');
    found.push({
      name: read.say(rest),
      type: read.flat(written),
      ty: read.type(written),
      at: rest,
      many: true,
    });
  }
  return found;
}

/** Code that nobody calls by a name: `this[int i]`, `operator +`, `~Cart()`. */
function nameless(node: CodeNode, read: Reader) {
  read.within(() => {
    const taken = field(node, 'parameters');
    for (const { name, ty } of taken ? params(taken, read) : []) read.name(name, typed(ty));
    read.walk(field(node, 'body'));
    read.walk(field(node, 'value'));
    read.walk(field(node, 'accessors'));
  });
}

// Expressions

/** What stands before `?.`, while going through what comes after it. */
let before: Ex = UNKNOWN;
const itself = (read: Reader): Ex => typed(read.scope.on);
function above(node: CodeNode, read: Reader): Ex {
  let at: CodeNode | undefined = node;
  while (at && !/^(class|record|struct)_declaration$/.test(at.type)) at = at.parent;
  const [first] = real(at?.children.find((child) => child.type === 'base_list'));
  return typed(first && read.type(first));
}
const nameOf = (node: CodeNode | undefined) => (node?.type === 'generic_name' ? real(node)[0] : node);
/** The name that's called, without what's in front of it and its types. */
const calledName = (fn: CodeNode): CodeNode =>
  /^(member_access|member_binding)_expression$/.test(fn.type)
    ? (nameOf(field(fn, 'name')) ?? fn)
    : (nameOf(fn) ?? fn);
/** What something is called on. */
function calledOn(fn: CodeNode, read: Reader): Ex {
  if (fn.type === 'member_binding_expression') return before;
  if (fn.type !== 'member_access_expression') return UNKNOWN;
  const of = field(fn, 'expression');
  return of ? read.ex(of, true) : /^base\b/.test(read.say(fn)) ? above(fn, read) : itself(read);
}

/** Library functions that hand out what's between the brackets: `GetComponent<Player>()`. */
const HANDS_OUT =
  /^(GetComponent(InChildren|InParent)?|AddComponent|FindObjectOfType|Find(First|Any)ObjectByType|CreateInstance|Get(Required)?(Keyed)?Service|Resolve|Deserialize(Async|Object)?|(Get|Read)FromJsonAsync|ReadAsAsync|GetValue|Get)$/;
const HANDS_OUT_MANY =
  /^(GetComponents(InChildren|InParent)?|FindObjects(OfType|ByType)|OfType|Cast|GetServices|Set)$/;
/** `services.AddScoped<IStore, FileStore>()` is where a store comes from. */
const MAKES =
  /^((Try)?Add(Keyed)?(Scoped|Singleton|Transient)|AddHostedService|AddDbContext(Pool|Factory)?|AddHttpClient|AddComponent|UseMiddleware|MapHub|MapGrpcService|MapRazorComponents|ActivatorUtilities|CreateInstance)$/;

function call(node: CodeNode, read: Reader): Ex {
  const fn = field(node, 'function');
  const args = field(node, 'arguments');
  if (!fn) return read.call(fn, args);
  const name = calledName(fn);
  const said = read.say(name);
  if (fn.type === 'identifier' && said === 'nameof') {
    read.walk(args);
    return UNKNOWN;
  }
  // `Added?.Invoke(cart)` calls what's in `Added`.
  if (said === 'Invoke' && fn !== name) {
    const of = calledOn(fn, read);
    if (of.k !== 'unknown') return read.called(of, args, name);
  }
  const ex = read.call(fn, args, name);
  const list = real(args);
  if (/^Try(Get|Dequeue|Pop|Peek|Remove|Take)/.test(said) && ex.k === 'call' && ex.of.k === 'member') {
    const last = real(list[list.length - 1])[0];
    const out = last?.type === 'declaration_expression' ? field(last, 'name') : undefined;
    const [type] = argsOf(nameNode(fn));
    if (out && field(last, 'type')?.type === 'implicit_type')
      read.name(read.say(out), type ? typed(read.type(type)) : { k: 'each', of: ex.of.of });
  }
  // A copy of a bullet is a bullet.
  if (said === 'Instantiate') {
    const [first] = real(list[0]);
    return first && /^(identifier|member_access_expression)$/.test(first.type) ? read.ex(first, true) : ex;
  }
  const named = argsOf(nameNode(fn));
  const last = named[named.length - 1];
  if (!last) return ex;
  if (MAKES.test(said) && (list.length === 0 || named.length > 1 || said === 'AddDbContext')) {
    const made = read.type(last);
    if (made) read.use({ k: 'name', path: made.path }, 'creates', lastName(last));
  }
  if (HANDS_OUT.test(said) && named.length === 1) return typed(read.type(last));
  if (HANDS_OUT_MANY.test(said) && named.length === 1) {
    const one = read.type(last);
    return one ? typed({ path: ['[]'], args: [one] }) : ex;
  }
  return ex;
}
const nameNode = (fn: CodeNode) => (fn.type === 'generic_name' ? fn : field(fn, 'name'));

/** `new()` takes its type from where it stands. */
function wanted(node: CodeNode, read: Reader): Ty | undefined {
  let at = node;
  while (
    at.parent &&
    /^(parenthesized_expression|variable_declarator|arrow_expression_clause)$/.test(at.parent.type)
  )
    at = at.parent;
  const { parent } = at;
  if (parent && /^(variable_declaration|property_declaration)$/.test(parent.type))
    return read.type(field(parent, 'type'));
  let around: CodeNode | undefined =
    parent?.type === 'return_statement' ? parent : at === node ? undefined : parent;
  while (
    around &&
    !/(method|property)_declaration|local_function_statement|lambda|anonymous/.test(around.type)
  )
    around = around.parent;
  if (!around || /lambda|anonymous/.test(around.type)) return undefined;
  const gives = read.type(field(around, 'returns') ?? field(around, 'type'));
  return gives && /^(Value)?Task$/.test(gives.path[gives.path.length - 1] ?? '') ? gives.args?.[0] : gives;
}

/** In `new Cart { Owner = owner }` the first name belongs to the cart. */
function filled(node: CodeNode | undefined, read: Reader) {
  for (const child of real(node)) {
    if (child.type !== 'assignment_expression') read.walk(child);
    else if (field(child, 'right')?.type === 'initializer_expression') filled(field(child, 'right'), read);
    else {
      const left = field(child, 'left');
      if (left?.type !== 'identifier') read.walk(left);
      read.walk(field(child, 'right'));
    }
  }
}

/** Names that a pattern makes, with what they stand for: `item is Cart { Owner: var owner } cart`. */
function pattern(node: CodeNode | undefined, is: Ex, read: Reader) {
  if (!node) return;
  const name = field(node, 'name');
  const bind = (what: Ex) => name && read.name(read.say(name), what);
  switch (node.type) {
    case 'declaration_pattern':
      bind(typed(read.type(field(node, 'type'))));
      return;
    case 'var_pattern':
      bind(is);
      return;
    case 'recursive_pattern': {
      const written = field(node, 'type');
      const whole = written ? typed(read.type(written)) : is;
      bind(whole);
      for (const clause of real(node)) {
        if (!/_clause$/.test(clause.type)) continue;
        for (const part of real(clause)) {
          const [first, second] = real(part);
          if (second && first?.type === 'identifier')
            pattern(second, { k: 'member', of: whole, name: read.say(first) }, read);
          else pattern(second ?? first, UNKNOWN, read);
        }
      }
      return;
    }
    case 'type_pattern':
    case 'discard':
      return;
    case 'constant_pattern':
    case 'relational_pattern':
      read.walkAll(real(node));
      return;
    default:
      for (const child of real(node)) pattern(child, is, read);
  }
}
const isPattern = (node: CodeNode) => /_pattern$|^discard$/.test(node.type);

function declare(node: CodeNode, read: Reader) {
  const written = field(node, 'type');
  const isOwn = written?.type !== 'implicit_type';
  const ty = isOwn ? actions(written, read) : undefined;
  for (const one of declarators(node)) {
    const name = field(one, 'name');
    const value = read.ex(valueIn(one));
    if (name) read.name(read.say(name), isOwn ? typed(ty) : value);
  }
  return UNKNOWN;
}

const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};
/** The last one, because a name for it may stand in front. */
const given = (node: CodeNode, read: Reader): Ex =>
  read.ex(
    real(node)
      .filter((child) => child.field !== 'name')
      .pop(),
  );

export const spec: Spec = {
  id: 'csharp',
  joiner: '.',
  hasBareMembers: true,
  hasAdded: true,
  keepsImports: true,
  hidesSpaces: true,
  isScript: true,
  implied,
  type,
  params,
  scopes: [
    'block',
    'for_statement',
    'using_statement',
    'fixed_statement',
    'catch_clause',
    'accessor_declaration',
  ],
  skip: [
    'attribute_list',
    'global_attribute',
    'modifier',
    'type_argument_list',
    'type_parameter_list',
    'type_parameter_constraints_clause',
    'explicit_interface_specifier',
    'typeof_expression',
    'sizeof_expression',
    'default_expression',
    'extern_alias_directive',
    ...'if elif else endif define undef region endregion pragma nullable line error warning'
      .split(' ')
      .map((word) => `preproc_${word}`),
  ],
  // `System` comes with the language.
  packageOf: ({ path, all }) => {
    const name = (all ? path : path?.slice(0, -1))?.join('.') ?? '';
    return name === '' || /^System(\.|$)/.test(name) ? undefined : name;
  },
  boxes: {
    namespace_declaration: { kind: 'space' },
    file_scoped_namespace_declaration: {
      kind: 'space',
      body: (node) => ({ ...node, children: node.children.filter((child) => child.field !== 'name') }),
    },
    class_declaration: holder('class'),
    struct_declaration: holder('class'),
    record_declaration: holder('class'),
    interface_declaration: holder('type'),
    enum_declaration: { ...holder('type'), bases: undefined, fields: undefined },
    // The name of a kind of function.
    delegate_declaration: {
      ...holder('type'),
      body: () => undefined,
      bases: undefined,
      fields: undefined,
      type: (node) => field(node, 'type'),
      ty: (node, read) => {
        const gives = read.type(field(node, 'type'));
        return { path: ['delegate'], calls: true, args: gives ? [gives] : [] };
      },
    },
    extension_declaration: {
      kind: 'more',
      on: (node, read) =>
        read.type(
          field(
            node.children.find((c) => c.type === 'receiver_parameter'),
            'type',
          ),
        ),
      body: (node) => node.children.find((child) => child.type === 'extension_body'),
    },
    method_declaration: methods,
    // Only what's around it can see it.
    local_function_statement: { ...method, isExported: () => false, isHidden: () => true },
    constructor_declaration: maker,
    property_declaration: properties,
    field_declaration: keeps,
    event_field_declaration: keeps,
    indexer_declaration: nameless,
    operator_declaration: nameless,
    conversion_operator_declaration: nameless,
    destructor_declaration: nameless,
  },
  imports: {
    using_directive: (node, read): Array<Omit<Import, 'scope'>> => {
      const as = field(node, 'name');
      const what = real(node).find((child) => child !== as);
      const path = pathOf(what, read);
      if (path.length === 0 || (as && what && !/name$|^identifier$/.test(what.type))) return [];
      return [
        {
          path,
          ...(as ? { as: read.say(as) } : { all: true }),
          ...(/^global\b/.test(read.say(node)) ? { isPublic: true } : {}),
        },
      ];
    },
  },
  generics: (node, read) => {
    const names =
      field(node, 'type_parameters') ?? node.children.find((child) => child.type === 'type_parameter_list');
    const found: Record<string, Ty | undefined> = {};
    for (const one of real(names)) found[read.say(field(one, 'name'))] = undefined;
    for (const clause of names ? node.children : []) {
      if (clause.type !== 'type_parameter_constraints_clause') continue;
      const [name, ...limits] = real(clause);
      const limit = limits.flatMap((one) => field(one, 'type') ?? [])[0];
      if (name && limit) found[read.say(name)] = read.type(limit);
    }
    return found;
  },
  ex: {
    identifier: (node, read) => read.named([read.say(node).replace(/^@/, '')], node),
    generic_name: (node, read) => read.named(pathOf(node, read), real(node)[0] ?? node),
    predefined_type: (node, read) => typed({ path: [read.say(node)] }),
    string_literal: () => typed({ path: ['string'] }),
    alias_qualified_name: (node, read) => read.named(pathOf(node, read), node),
    member_access_expression: (node, read) => {
      const of = field(node, 'expression');
      const name = nameOf(field(node, 'name'));
      if (of) return read.member(of, name);
      const self = /^base\b/.test(read.say(node)) ? above(node, read) : itself(read);
      return name ? read.memberIn(self, name) : self;
    },
    member_binding_expression: (node, read) => {
      const name = nameOf(field(node, 'name'));
      return name ? read.memberIn(before, name) : UNKNOWN;
    },
    conditional_access_expression: (node, read) => {
      const first = field(node, 'condition');
      const is = read.ex(first);
      const was = before;
      before = is;
      const ex = read.ex(real(node).find((child) => child !== first));
      before = was;
      return ex;
    },
    element_access_expression: (node, read) => {
      const of = read.ex(field(node, 'expression'));
      read.walk(field(node, 'subscript'));
      return { k: 'each', of };
    },
    element_binding_expression: (node, read) => {
      const of = before;
      read.walkAll(node.children);
      return { k: 'each', of };
    },
    invocation_expression: call,
    object_creation_expression: (node, read) => {
      const written = field(node, 'type');
      const args = field(node, 'arguments');
      const ex = read.made(
        written && read.type(written),
        args ? [args] : [],
        written ? lastName(written) : node,
      );
      filled(field(node, 'initializer'), read);
      return ex;
    },
    implicit_object_creation_expression: (node, read) => {
      const type = wanted(node, read);
      const filling = real(node).find((child) => child.type === 'initializer_expression');
      const site = { type: 'new', start: node.start, end: node.start + 3, children: [], parent: node };
      const ex = read.made(
        type,
        real(node).filter((child) => child !== filling),
        site,
      );
      filled(filling, read);
      return ex;
    },
    array_creation_expression: (node, read) => {
      read.walkAll(real(node).filter((child) => child.field !== 'type'));
      return typed(read.type(field(node, 'type')));
    },
    anonymous_object_creation_expression: (node, read) => {
      const { text } = read.tree;
      // `new { Owner = cart.Owner }`
      read.walkAll(real(node).filter((child) => !/^\s*=[^=>]/.test(text.slice(child.end, child.end + 8))));
      return UNKNOWN;
    },
    with_expression: (node, read) => {
      const parts = real(node).filter((child) => child.type === 'with_initializer');
      const first = real(node).find((child) => child.type !== 'with_initializer');
      const ex = first ? read.ex(first) : itself(read);
      for (const part of parts) read.walkAll(real(part).slice(1));
      return ex;
    },
    argument: given,
    declaration_expression: (node, read) => {
      const written = field(node, 'type');
      const name = field(node, 'name');
      const isOwn = written && written.type !== 'implicit_type';
      if (name) read.name(read.say(name), isOwn ? typed(read.type(written)) : UNKNOWN);
      read.walkAll(real(node).filter((child) => child !== name && child !== written));
      return UNKNOWN;
    },
    parenthesized_variable_designation: (node, read) => {
      for (const name of fields(node, 'name')) read.name(read.say(name), UNKNOWN);
      read.walkAll(real(node).filter((child) => child.field !== 'name'));
      return UNKNOWN;
    },
    variable_declaration: declare,
    is_pattern_expression: (node, read) => {
      const is = read.ex(field(node, 'expression'));
      pattern(field(node, 'pattern'), is, read);
      return UNKNOWN;
    },
    is_expression: (node, read) => {
      read.walk(field(node, 'left'));
      return UNKNOWN;
    },
    as_expression: (node, read) => {
      read.walk(field(node, 'left'));
      return typed(read.type(field(node, 'right')));
    },
    cast_expression: (node, read) => {
      read.walk(field(node, 'value'));
      return typed(read.type(field(node, 'type')));
    },
    conditional_expression: (node, read) => {
      read.walk(field(node, 'condition'));
      const [yes, no] = [read.ex(field(node, 'consequence')), read.ex(field(node, 'alternative'))];
      return yes.k === 'unknown' ? no : yes;
    },
    binary_expression: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const [a, b] = [read.ex(left), read.ex(right)];
      const isEither = left && right && read.tree.text.slice(left.end, right.start).includes('??');
      return isEither ? (a.k === 'unknown' ? b : a) : UNKNOWN;
    },
    assignment_expression: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const to = read.ex(left);
      const is = read.ex(right);
      // `shop.Added += OnAdded`
      const by: Ex = is.k === 'member' && is.of.k === 'typed' ? { k: 'name', path: [is.name] } : is;
      if (to.k === 'member') read.fill(to.of, to.name, by);
      else if (to.k === 'name' && to.path.length === 1 && read.scope.on)
        read.fill(itself(read), to.path[0] ?? '', by);
      return is;
    },
    lambda_expression: (node, read) => {
      const taken = field(node, 'parameters');
      const names =
        taken?.type === 'implicit_parameter'
          ? [{ name: read.say(taken) }]
          : (taken ? params(taken, read) : []).map(({ name, ty }) => ({ name, ty }));
      return read.closure(names, field(node, 'body'));
    },
    anonymous_method_expression: (node, read) => {
      const taken = field(node, 'parameters');
      const names = (taken ? params(taken, read) : []).map(({ name, ty }) => ({ name, ty }));
      return read.closure(
        names,
        node.children.find((child) => child.type === 'block'),
      );
    },
    foreach_statement: (node, read) => {
      const of = read.ex(field(node, 'right'));
      read.within(() => {
        const left = field(node, 'left');
        const written = field(node, 'type') ?? field(left, 'type');
        const isOwn = written && written.type !== 'implicit_type';
        const whole = left?.type === 'identifier' ? left : field(left, 'name');
        const pieces = left?.children.find((child) => child.type === 'parenthesized_variable_designation');
        const is: Ex = isOwn ? typed(read.type(written)) : { k: 'each', of };
        read.bind(whole ? [whole] : pieces ? fields(pieces, 'name') : [], is, true);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    catch_declaration: (node, read) => {
      const name = field(node, 'name');
      if (name) read.name(read.say(name), typed(read.type(field(node, 'type'))));
      return UNKNOWN;
    },
    switch_statement: (node, read) => {
      const is = read.ex(field(node, 'value'));
      for (const one of real(field(node, 'body'))) {
        read.within(() => {
          for (const child of real(one)) {
            if (isPattern(child)) pattern(child, is, read);
            else read.walk(child);
          }
        });
      }
      return UNKNOWN;
    },
    switch_expression: (node, read) => {
      const [on, ...arms] = real(node);
      const is = read.ex(on);
      let gives: Ex = UNKNOWN;
      for (const arm of arms) {
        read.within(() => {
          const parts = real(arm);
          for (const child of parts) {
            if (isPattern(child)) {
              pattern(child, is, read);
              continue;
            }
            const ex = read.ex(child);
            if (gives.k === 'unknown' && child === parts[parts.length - 1] && ex.k === 'typed') gives = ex;
          }
        });
      }
      return gives;
    },
    query_expression: (node, read) => {
      let first: Ex = UNKNOWN;
      read.within(() => {
        for (const clause of real(node)) {
          const name = field(clause, 'name');
          const written = field(clause, 'type');
          const parts = real(clause).filter((child) => child !== name && child !== written);
          if (/^(from|join)_clause$/.test(clause.type)) {
            const of = read.ex(parts[0]);
            if (first.k === 'unknown') first = of;
            if (name) read.name(read.say(name), written ? typed(read.type(written)) : { k: 'each', of });
            read.walkAll(parts.slice(1));
          } else if (clause.type === 'let_clause') {
            const is = read.ex(parts[0]);
            if (name) read.name(read.say(name), is);
          } else read.walkAll(parts);
        }
      });
      const last = real(node).pop();
      // `select tea` gives the teas themselves.
      return last?.type === 'select_clause' && real(last)[0]?.type === 'identifier' ? first : UNKNOWN;
    },
    constructor_initializer: (node, read) => {
      const args = node.children.find((child) => child.type === 'argument_list');
      const word = /\b(base|this)\b/.exec(read.say(node));
      const at = node.start + (word?.index ?? 0);
      const site = { type: 'word', start: at, end: at + 4, children: [], parent: node };
      const of = word?.[1] === 'this' ? itself(read) : above(node, read);
      read.called(of.k === 'unknown' ? of : { k: 'member', of, name: 'constructor' }, args, site);
      return UNKNOWN;
    },
    parenthesized_expression: inner,
    await_expression: inner,
    postfix_unary_expression: inner,
    checked_expression: inner,
    ref_expression: inner,
  },
  wrappers:
    list(`Task ValueTask Nullable Lazy IOptions IOptionsSnapshot IOptionsMonitor ActionResult WeakReference Ref
    AsyncLazy LinkedListNode ConfiguredTaskAwaitable`),
  same: list(`Where OrderBy OrderByDescending ThenBy ThenByDescending Order OrderDescending Take Skip TakeLast SkipLast
    TakeWhile SkipWhile Distinct DistinctBy Reverse Concat Union UnionBy Intersect Except ExceptBy Append Prepend
    DefaultIfEmpty ToList ToArray ToHashSet ToListAsync ToArrayAsync ToImmutableList ToImmutableArray ToFrozenSet
    AsEnumerable AsQueryable AsAsyncEnumerable AsParallel AsNoTracking AsNoTrackingWithIdentityResolution AsTracking
    AsSplitQuery Include ThenInclude IgnoreQueryFilters AsReadOnly AsSpan AsMemory Values Value CurrentValue Result
    ConfigureAwait WithCancellation GetAwaiter GetResult WaitAsync Shuffle GetValueOrDefault Clone Query Local`),
  one: list(`First FirstOrDefault Last LastOrDefault Single SingleOrDefault ElementAt ElementAtOrDefault FirstAsync
    FirstOrDefaultAsync SingleAsync SingleOrDefaultAsync LastAsync LastOrDefaultAsync Find FindAsync FindLast MinBy
    MaxBy Dequeue Pop Peek Random`),
  common:
    list(`Add AddRange Remove RemoveAt RemoveAll Clear Contains ContainsKey Insert Get Set Update Create Delete
    Save Load Open Close Read Write Start Stop Run Execute Invoke Dispose DisposeAsync ToString Equals GetHashCode
    CompareTo GetType Parse TryParse Format Join Split Trim Replace Substring StartsWith EndsWith IndexOf ToLower ToUpper
    Select SelectMany GroupBy Any All Count Sum Min Max Average Aggregate Zip Chunk ForEach Sort BinarySearch Exists
    ToDictionary ToLookup CopyTo Send SendAsync SaveChanges SaveChangesAsync AddAsync AnyAsync CountAsync SumAsync
    Build Use Map Configure Init Initialize Reset Next Push Enqueue Wait Cancel Flush Seek Connect Subscribe
    Unsubscribe Publish Handle HandleAsync ExecuteAsync RunAsync StartAsync StopAsync Log Validate Ok NotFound
    Name Length Key Id Data Type State Status Index Item Items Text Path Play Pause Move Awake OnEnable OnDisable
    OnDestroy FixedUpdate LateUpdate Main`),
  steps,
};

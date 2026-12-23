/** What C++ looks like to the common reader. What it shares with C is in `c/spec.ts`. */
import { cSpec, filled, has, inner, list, macroBlock, real, withoutName } from '../c/spec';
import {
  type BoxRule,
  type Ex,
  lastName,
  type OwnRule,
  type Reader,
  type Spec,
  type Ty,
  UNKNOWN,
} from '../common';
import { type CodeNode, field, fields } from '../tree';
import { cppSteps } from './steps';

/** What's written around a name: `std::vector<Cart>& Shop::carts() const -> ...`. */
export interface Named {
  name?: CodeNode;
  /** In front of the name: `shop`, `Shop`. */
  path: string[];
  isFunction: boolean;
  /** It holds a function: `int (*open)()`. */
  calls: boolean;
  /** A pointer or a reference, so nothing is made. */
  isPointer: boolean;
  isList: boolean;
  params?: CodeNode;
  /** Behind `->`. */
  returns?: CodeNode;
}
const leaf = (node: CodeNode, read: Reader) => read.say(node).replace(/\s+/g, ' ');

/** `ns::Cart<T>::total` as its names. */
export function pathOf(node: CodeNode | undefined, read: Reader): string[] {
  if (!node) return [];
  if (node.type === 'qualified_identifier')
    return [...pathOf(field(node, 'scope'), read), ...pathOf(field(node, 'name'), read)];
  if (/^template_(function|method|type)$/.test(node.type)) return pathOf(field(node, 'name'), read);
  if (/^dependent_/.test(node.type)) return pathOf(node.children[0], read);
  if (node.type === 'nested_namespace_specifier')
    return node.children.flatMap((child) => pathOf(child, read));
  return /identifier$|_name$/.test(node.type) ? [leaf(node, read)] : [];
}
export function declared(node: CodeNode | undefined, read: Reader): Named {
  const is: Named = { path: [], isFunction: false, calls: false, isPointer: false, isList: false };
  let at = node;
  while (at) {
    const { type } = at;
    if (type === 'function_declarator') {
      const inside: CodeNode | undefined = field(at, 'declarator') ?? at.children[0];
      if (
        inside?.type === 'parenthesized_declarator' &&
        inside.children.some((child) => /^(pointer|reference)_declarator|qualified/.test(child.type))
      )
        is.calls = true;
      else if (!is.calls) is.isFunction = true;
      is.params ??= field(at, 'parameters');
      is.returns ??= at.children.find((child) => child.type === 'trailing_return_type')?.children[0];
      at = inside;
    } else if (type === 'qualified_identifier') {
      is.path.push(...pathOf(field(at, 'scope'), read));
      at = field(at, 'name');
    } else if (/^template_(function|method|type)$/.test(type)) at = field(at, 'name');
    else if (type === 'operator_cast') {
      let params = field(at, 'declarator');
      while (params && !field(params, 'parameters'))
        params = field(params, 'declarator') ?? params.children[0];
      const list = field(params, 'parameters');
      const text = read.tree.text.slice(at.start, list?.start ?? at.end);
      is.isFunction = true;
      is.params = list;
      is.returns ??= field(at, 'type');
      is.name = { type: 'identifier', start: at.start, end: at.start + text.trimEnd().length, children: [] };
      break;
    } else if (type === 'structured_binding_declarator') break;
    else if (/_declarator$/.test(type)) {
      if (/pointer|reference/.test(type)) is.isPointer = true;
      if (type === 'array_declarator') is.isList = true;
      at =
        field(at, 'declarator') ??
        at.children.find((child) => /declarator|identifier|^template_|^operator|_name$/.test(child.type));
    } else {
      if (/identifier$|_name$/.test(type)) is.name = at;
      break;
    }
  }
  return is;
}

// Types

const PAIRS = list(
  'map unordered_map multimap unordered_multimap flat_map QMap QHash QMultiMap QMultiHash TMap',
);
const LISTS =
  list(`vector list deque set unordered_set multiset forward_list queue stack priority_queue span array
  initializer_list QList QVector QSet QStack QQueue TArray TSet SmallVector`);
const FUNCTIONS = list('function move_only_function function_ref TFunction TFunctionRef TUniqueFunction');

const templateOf = (node: CodeNode | undefined): CodeNode | undefined => {
  if (!node) return undefined;
  if (/^template_/.test(node.type)) return node;
  if (node.type === 'qualified_identifier') return templateOf(field(node, 'name'));
  if (/^dependent_/.test(node.type)) return templateOf(node.children[0]);
  return node.type === 'field_expression' ? templateOf(field(node, 'field')) : undefined;
};
const typesIn = (node: CodeNode | undefined, read: Reader): Ty[] =>
  real(field(templateOf(node), 'arguments'))
    .filter((child) => child.type === 'type_descriptor')
    .flatMap((child) => read.type(child) ?? []);

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'type_descriptor': {
      const base = read.type(field(node, 'type'));
      const is = declared(field(node, 'declarator'), read);
      return is.isFunction || is.calls ? { path: ['fn'], calls: true, args: base ? [base] : [] } : base;
    }
    case 'dependent_type':
    case 'trailing_return_type':
      return read.type(node.children[0]);
    case 'class_specifier':
    case 'struct_specifier':
    case 'union_specifier':
    case 'enum_specifier':
      return read.type(field(node, 'name'));
    case 'sized_type_specifier':
    case 'primitive_type':
      return { path: [read.flat(node)] };
    case 'type_identifier':
    case 'identifier':
    case 'namespace_identifier':
      return read.known([read.say(node)]);
    case 'template_type':
    case 'template_function':
    case 'qualified_identifier': {
      const path = pathOf(node, read);
      const name = path[path.length - 1] ?? '';
      const args = typesIn(node, read);
      if (FUNCTIONS.has(name)) return args[0]?.calls ? args[0] : { path: ['fn'], calls: true };
      const base = path.length > 0 ? read.known(path) : undefined;
      if (!base || args.length === 0) return base;
      return {
        ...base,
        args: PAIRS.has(name) ? args.slice(0, 2) : LISTS.has(name) ? args.slice(0, 1) : args,
      };
    }
    default:
      return undefined;
  }
}
const typeOf = (base: Ty | undefined, is: Named): Ty | undefined =>
  is.calls
    ? { path: ['fn'], calls: true, args: base ? [base] : [] }
    : is.isList && base
      ? { path: ['[]'], args: [base] }
      : base;
const givesOf = (node: CodeNode, is: Named, read: Reader): Ty | undefined =>
  read.type(is.returns ?? field(node, 'type'));

const isPlain = (is: Ty | undefined) =>
  !is ||
  is.calls === true ||
  is.path[0] === 'std' ||
  is.path[0] === '[]' ||
  (is.path.length === 1 &&
    /^(unsigned|signed|long|short|int|char|bool|float|double|void|size_t|auto|u?int\d+_t)\b/.test(
      is.path[0] ?? '',
    ));

// Boxes

const isInType = (node: CodeNode): boolean => outer(node).parent?.type === 'field_declaration_list';
/** With `template <class T>` and `extern "C"` in front of it. */
function outer(node: CodeNode): CodeNode {
  let at = node;
  while (
    at.parent &&
    (/^(template_declaration|friend_declaration)$/.test(at.parent.type) ||
      (at.parent.type === 'linkage_specification' && at.type !== 'declaration_list') ||
      (/^(field_)?declaration$/.test(at.parent.type) && !field(at.parent, 'declarator')))
  )
    at = at.parent;
  return at;
}
/** In a namespace without a name, or `static`: no other file can see it. */
function isHidden(node: CodeNode, read: Reader): boolean {
  if (isInType(node)) return false;
  if (has(node, read, 'static')) return true;
  for (let at = node.parent; at; at = at.parent)
    if (at.type === 'namespace_definition' && !field(at, 'name')) return true;
  return false;
}
function isPrivate(node: CodeNode, read: Reader): boolean {
  const whole = outer(node);
  if (whole.parent?.type !== 'field_declaration_list') return false;
  let is = whole.parent.parent?.type === 'class_specifier';
  for (const child of whole.parent.children) {
    if (child === whole) break;
    if (child.type === 'access_specifier') is = read.say(child) !== 'public';
  }
  return is;
}

/** How many things it takes, also where they have no names. */
function takesOf(params: CodeNode | undefined, read: Reader): [number, number] {
  const all = real(params).filter((child) => read.flat(child) !== 'void');
  const least = all.filter((child) => child.type === 'parameter_declaration').length;
  const isMany = /\.\.\./.test(read.say(params));
  return [least, isMany ? 99 : all.length];
}
const announced = (node: CodeNode, is: Named, read: Reader) => {
  if (!is.name) return;
  read.announce(is.name, 'function', {
    ...(is.path.length > 0 ? { on: { path: is.path } } : {}),
    gives: givesOf(node, is, read),
    takes: takesOf(is.params, read),
    isHidden: isHidden(node, read),
  });
};

/** What a class keeps, and what's announced in it. */
function member(node: CodeNode, read: Reader) {
  const typeNode = field(node, 'type');
  if (typeNode && field(typeNode, 'body')) read.walk(typeNode);
  for (const at of fields(node, 'declarator')) {
    const is = declared(at, read);
    if (is.isFunction) announced(node, is, read);
  }
  for (const value of fields(node, 'default_value')) read.walk(value);
}
const memberRule: OwnRule = Object.assign(member, {
  rule: {
    kind: (node: CodeNode, read: Reader) => {
      const is = declared(field(node, 'declarator'), read);
      const isMade = /^~|^operator\b/.test(read.say(is.name)) || !field(node, 'type');
      return isInType(node) && is.isFunction && !isMade ? 'function' : undefined;
    },
    name: (node: CodeNode, read: Reader) => declared(field(node, 'declarator'), read).name,
  } satisfies BoxRule,
});

/** Also the ones in `#ifdef` and in a union without a name. */
const membersIn = (node: CodeNode | undefined): CodeNode[] =>
  real(node).flatMap((child) => {
    if (/^preproc_/.test(child.type)) return membersIn(child);
    if (child.type !== 'field_declaration') return [];
    const typeNode = field(child, 'type');
    return field(child, 'declarator') || !typeNode || field(typeNode, 'name')
      ? [child]
      : membersIn(field(typeNode, 'body'));
  });
const fieldsOf = (node: CodeNode, read: Reader): Array<{ name: CodeNode; ty: Ty }> =>
  membersIn(field(node, 'body')).flatMap((child) => {
    const base = read.type(field(child, 'type')) ?? { path: ['?'] };
    return fields(child, 'declarator').flatMap((at) => {
      const is = declared(at, read);
      return is.name && !is.isFunction ? [{ name: is.name, ty: typeOf(base, is) ?? base }] : [];
    });
  });

const typeRule: BoxRule = {
  kind: 'class',
  name: (node, read) => declared(field(node, 'name'), read).name,
  on: (node, read) => {
    const { path } = declared(field(node, 'name'), read);
    return path.length > 0 ? { path } : undefined;
  },
  bases: (node) =>
    real(node.children.find((child) => child.type === 'base_class_clause')).filter((child) =>
      /^(type_identifier|qualified_identifier|template_type)$/.test(child.type),
    ),
  fields: fieldsOf,
  isHidden: (node, read) => isHidden(node, read),
  isExported: (node, read) => !isPrivate(node, read),
};
const typeBox: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const body = field(node, 'body');
    const is = declared(field(node, 'name'), read);
    if (body && is.name) read.box(node, is.name, 'class', typeRule, body);
    else if (body) read.walk(body);
    else if (
      is.name &&
      !read.isInFunction &&
      /list$|^translation_unit$|^preproc_/.test(outer(node).parent?.type ?? '')
    )
      read.announce(is.name, 'class');
  },
  { rule: { ...typeRule, kind: (node: CodeNode) => (field(node, 'body') ? ('class' as const) : undefined) } },
);

/** With what a constructor sets before its body starts. */
const bodyOf = (node: CodeNode): CodeNode | undefined => {
  const body = field(node, 'body') ?? node.children.find((child) => child.type === 'try_statement');
  const first = node.children.find((child) => child.type === 'field_initializer_list');
  if (!body || !first) return body;
  return { ...body, start: first.start, children: [...first.children, ...body.children], parent: node };
};
const functionRule: BoxRule = {
  // `~Cart() = default;` is nobody's code.
  kind: (node) => (bodyOf(node) ? 'function' : 'inside'),
  name: (node, read) => testOf(node, read)?.name ?? declared(field(node, 'declarator'), read).name,
  params: (node, read) => (testOf(node, read) ? undefined : declared(field(node, 'declarator'), read).params),
  returns: (node, read) => {
    const made = declared(field(node, 'declarator'), read);
    return made.returns ?? field(node, 'type');
  },
  body: bodyOf,
  on: (node, read) => {
    const test = testOf(node, read);
    if (test) return test.on ? { path: [read.say(test.on)] } : undefined;
    const { path } = declared(field(node, 'declarator'), read);
    return path.length > 0 ? { path } : undefined;
  },
  isHidden: (node, read) => testOf(node, read) !== undefined || isHidden(node, read),
  isExported: (node, read) =>
    testOf(node, read) === undefined && !isHidden(node, read) && !isPrivate(node, read),
};

/** `TEST_F(CartTest, Adds) { ... }` and `TEST_CASE("adds") { ... }` are tests, not functions called `TEST`. */
function testOf(node: CodeNode, read: Reader): { name: CodeNode; on?: CodeNode } | undefined {
  const isCall = node.type === 'expression_statement';
  if (!isCall && (field(node, 'type') || isInType(node))) return undefined;
  const at = isCall ? node.children[0] : field(node, 'declarator');
  const macro = read.say(field(at, isCall ? 'function' : 'declarator'));
  if (!/^[A-Z][A-Z0-9_]{2,}$/.test(macro)) return undefined;
  const names = real(field(at, isCall ? 'arguments' : 'parameters')).flatMap((arg) => {
    if (arg.type === 'identifier') return [arg];
    if (arg.type === 'string_literal' && arg.end - arg.start > 2)
      return [{ ...arg, type: 'string_content', start: arg.start + 1, end: arg.end - 1, children: [] }];
    const name = arg.type === 'parameter_declaration' ? field(arg, 'type') : undefined;
    return name && /^(type_)?identifier$/.test(name.type) ? [name] : [];
  });
  const text = names.find((name) => name.type === 'string_content');
  const name = text ?? (macro.startsWith('BOOST_') ? names[0] : names[names.length - 1]);
  if (!name) return undefined;
  const on = /^(TEST_[FP]|TYPED_TEST(_P)?|IN_PROC_BROWSER_TEST_F|\w+_METHOD)$/.test(macro)
    ? names[0]
    : macro === 'BOOST_FIXTURE_TEST_CASE'
      ? names[1]
      : undefined;
  return on === name ? { name } : { name, on };
}
const testRule: BoxRule = {
  ...functionRule,
  kind: 'function',
  body: macroBlock,
  signature: (node, read) => read.flat(node).replace(/;$/, ''),
};
const statement: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const block = read.isInFunction ? undefined : macroBlock(node);
    const test = block && testOf(node, read);
    if (!block || !test) return read.walkAll(node.children);
    const whole: CodeNode = { ...node, end: block.end, children: [...node.children, block] };
    read.box(whole, test.name, 'function', testRule, block);
  },
  {
    rule: {
      ...testRule,
      name: (node: CodeNode, read: Reader) => macroBlock(node) && testOf(node, read)?.name,
    },
  },
);

// Names

/** `Cart cart(owner, 2)` looks like a function that takes an `owner`. In a function it hardly ever is one. */
const isMaking = (params: CodeNode | undefined) => {
  const all = real(params);
  return (
    all.length > 0 &&
    all.every(
      (child) =>
        child.type !== 'parameter_declaration' ||
        (!child.children.some((one) => one.type === 'type_qualifier') &&
          /^(type_identifier|qualified_identifier)$/.test(field(child, 'type')?.type ?? '') &&
          /^(|abstract_function_declarator)$/.test(field(child, 'declarator')?.type ?? '')),
    )
  );
};
const namesIn = (node: CodeNode | undefined): CodeNode[] =>
  node?.type === 'structured_binding_declarator'
    ? node.children.filter((child) => child.type === 'identifier')
    : (node?.children ?? []).flatMap((child) => (/declarator$/.test(child.type) ? namesIn(child) : []));

function local(node: CodeNode, at: CodeNode, typeNode: CodeNode | undefined, read: Reader) {
  const base = typeNode && read.type(typeNode);
  const value = at.type === 'init_declarator' ? field(at, 'value') : field(node, 'value');
  const names = namesIn(at.type === 'init_declarator' ? at : node);
  if (names.length > 0) {
    const comes = read.ex(value);
    return read.bind(names, comes);
  }
  const is = declared(at, read);
  if (!is.name) return read.walk(value);
  const ty = typeOf(base, is);
  const name = (what: Ex) => is.name && read.name(read.say(is.name), what);
  const typed: Ex = ty ? { k: 'typed', type: ty } : UNKNOWN;
  const make = (rest: CodeNode[]) => {
    if (is.isPointer || is.isList || isPlain(base)) read.walkAll(rest);
    else read.made(base, rest, lastName(typeNode ?? at));
  };
  if (is.isFunction) {
    if (!base || !isMaking(is.params)) return undefined;
    make(real(is.params));
    return name(typed);
  }
  if (!value) make([]);
  else if (/_list$/.test(value.type)) {
    if (value.type === 'initializer_list' && (is.isList || isPlain(base))) filled(value, typed, read);
    else make([value]);
  } else {
    const comes = read.ex(value);
    return name(ty ? typed : comes);
  }
  return name(typed);
}
function declaration(node: CodeNode, read: Reader) {
  if (node.parent?.type === 'field_declaration_list') return member(node, read);
  const typeNode = field(node, 'type');
  if (typeNode && field(typeNode, 'body')) read.walk(typeNode);
  const all = fields(node, 'declarator');
  if (read.isInFunction) {
    for (const at of all) local(node, at, typeNode, read);
    return undefined;
  }
  const base = typeNode && read.type(typeNode);
  for (const at of all) {
    const is = declared(at, read);
    const value = at.type === 'init_declarator' ? field(at, 'value') : undefined;
    const ty = typeOf(base, is);
    if (!is.name) read.walk(value);
    else if (is.isFunction) announced(node, is, read);
    // `int Shop::count = 0;` only finds a place for what the class has told about already.
    else if (is.path.length > 0) read.walk(value);
    else if (has(node, read, 'extern') && !value) read.announce(is.name, 'value', { gives: ty });
    else {
      const rule: BoxRule = {
        kind: 'value',
        type: () => undefined,
        ty: () => ty,
        isHidden: () => isHidden(node, read),
        signature: () => read.flat(node).replace(/\s*(=|\{).*$|;$/, ''),
        inside: () => {
          const isMade = !is.isPointer && !is.isList && !isPlain(base);
          const typed: Ex = ty ? { k: 'typed', type: ty } : UNKNOWN;
          if (isMade && (!value || /_list$/.test(value.type)))
            read.made(base, value ? [value] : [], lastName(typeNode ?? at));
          else if (value?.type === 'initializer_list') filled(value, typed, read);
          else read.walk(value);
        },
      };
      read.box(all.length === 1 ? node : at, is.name, 'value', rule, value);
    }
  }
  return undefined;
}

// Expressions

const MAKERS =
  list(`make_unique make_shared make_optional allocate_shared make_intrusive MakeUnique MakeShared
  MakeShareable NewObject CreateDefaultSubobject SpawnActor CreateWidget createObject`);
const CASTS =
  list(`static_cast dynamic_cast const_cast reinterpret_cast static_pointer_cast dynamic_pointer_cast
  const_pointer_cast any_cast bit_cast get get_if qobject_cast qSharedPointerCast qSharedPointerDynamicCast Cast CastChecked
  StaticCastSharedPtr cast dyn_cast cast_or_null dyn_cast_or_null down_cast narrow_cast implicit_cast`);
const PASSES = list('move forward ref cref as_const addressof to_address MoveTemp Forward');

/** `connect(cart, &Cart::changed, this, &Window::show)`: whoever sends the first runs the second. */
function connected(args: CodeNode[], read: Reader) {
  const names = args.map((arg) =>
    arg.type === 'pointer_expression' ? pathOf(field(arg, 'argument'), read) : [],
  );
  const from = names.findIndex((path) => path.length > 1);
  const to = names.findIndex((path, index) => index > from && path.length > 0);
  if (from < 0 || to < 0) return;
  const signal = names[from] ?? [];
  read.fill({ k: 'typed', type: { path: signal.slice(0, -1) } }, signal[signal.length - 1] ?? '', {
    k: 'name',
    path: names[to] ?? [],
  });
}

function call(node: CodeNode, read: Reader): Ex {
  const fn = field(node, 'function');
  const argList = field(node, 'arguments');
  const args = real(argList);
  if (!fn || fn.type === 'primitive_type') {
    read.walkAll(args);
    return UNKNOWN;
  }
  const isMember = fn.type === 'field_expression';
  const path = pathOf(isMember ? field(fn, 'field') : fn, read);
  const name = path[path.length - 1] ?? '';
  const [made] = templateOf(fn) ? typesIn(fn, read) : [];
  if (templateOf(fn) && (MAKERS.has(name) || (CASTS.has(name) && !isMember))) {
    if (isMember) read.walk(field(fn, 'argument'));
    if (MAKERS.has(name)) return read.made(made, args, lastName(templateOf(fn) ?? fn));
    read.walkAll(args);
    return made ? { k: 'typed', type: made } : UNKNOWN;
  }
  if (!isMember && PASSES.has(name) && args.length > 0 && (path.length > 1 || /^[A-Z]/.test(name))) {
    const [first, ...rest] = args;
    const is = read.ex(first);
    read.walkAll(rest);
    return is;
  }
  if (name === 'connect') connected(args, read);
  // From the library, whatever a project of the same name has.
  if (!isMember && path[0] === 'std') {
    read.called(UNKNOWN, argList, fn);
    return UNKNOWN;
  }
  return read.call(fn, argList);
}

/** `Cart cart(make(), owner)`: what looks like types there are values. */
function asValue(node: CodeNode, read: Reader): Ex {
  const typeNode = field(node, 'type');
  if (!typeNode || !/identifier$/.test(typeNode.type)) return UNKNOWN;
  const name: CodeNode = typeNode.type === 'type_identifier' ? { ...typeNode, type: 'identifier' } : typeNode;
  const args = field(field(node, 'declarator'), 'parameters');
  return args ? read.call(name, args) : read.ex(name);
}

const lambda = (node: CodeNode, read: Reader): Ex => {
  read.within(() => {
    for (const one of real(field(node, 'captures')))
      if (one.type === 'lambda_capture_initializer')
        read.name(read.say(field(one, 'left')), read.ex(field(one, 'right')));
    const params = field(field(node, 'declarator'), 'parameters');
    const names = real(params).flatMap((child) => {
      const is = declared(field(child, 'declarator'), read);
      return is.name ? [{ name: read.say(is.name), ty: typeOf(read.type(field(child, 'type')), is) }] : [];
    });
    read.closure(names, field(node, 'body'));
  });
  return UNKNOWN;
};

export const cppSpec: Spec = {
  ...cSpec,
  id: 'cpp',
  joiner: '::',
  self: ['this'],
  hasBareMembers: true,
  scopes: [
    'compound_statement',
    'for_statement',
    'for_range_loop',
    'if_statement',
    'while_statement',
    'catch_clause',
  ],
  skip: [
    'preproc_def',
    'string_literal',
    'raw_string_literal',
    'system_lib_string',
    'attribute_declaration',
    'attribute_specifier',
    'field_identifier',
    'type_identifier',
    'namespace_identifier',
    'primitive_type',
    'type_descriptor',
    'template_type',
    'template_argument_list',
    'template_parameter_list',
    'trailing_return_type',
    'base_class_clause',
    'requires_clause',
    'requires_expression',
    'template_instantiation',
    'abstract_function_declarator',
    'access_specifier',
  ],
  outer,
  type,
  generics: (node, read) => {
    const names: Record<string, Ty | undefined> = {};
    for (let at = node.parent; at?.type === 'template_declaration'; at = at.parent) {
      for (const child of real(field(at, 'parameters'))) {
        const name = child.children.find((one) => one.type === 'type_identifier');
        if (name && /type_parameter/.test(child.type)) names[read.say(name)] = undefined;
      }
    }
    return names;
  },
  boxes: {
    template_declaration: { kind: 'inside' },
    namespace_definition: {
      kind: 'space',
      // What's in an inline namespace is called as if there were none.
      name: (node, read) => (/^inline\b/.test(read.say(node).slice(0, 7)) ? undefined : field(node, 'name')),
    },
    class_specifier: typeBox,
    struct_specifier: typeBox,
    union_specifier: typeBox,
    enum_specifier: {
      kind: (node) => (field(node, 'body') && field(node, 'name') ? 'type' : 'inside'),
      name: (node, read) => declared(field(node, 'name'), read).name,
      isExported: (node, read) => !isPrivate(node, read),
    },
    concept_definition: { kind: 'type', body: () => undefined, inside: () => {} },
    type_definition: cSpec.boxes.type_definition!,
    alias_declaration: (node, read) => {
      const name = field(node, 'name');
      if (name) read.announce(name, 'type', { gives: read.type(field(node, 'type')), isAlias: true });
    },
    function_definition: functionRule,
    field_declaration: memberRule,
    friend_declaration: (node, read) =>
      read.walkAll(node.children.filter((child) => child.type === 'function_definition')),
    declaration: Object.assign(declaration, {
      rule: {
        kind: (node: CodeNode, read: Reader) =>
          declared(field(node, 'declarator'), read).isFunction ? undefined : ('value' as const),
        name: (node: CodeNode, read: Reader) => declared(field(node, 'declarator'), read).name,
      },
    }),
    preproc_function_def: {
      ...(cSpec.boxes.preproc_function_def as BoxRule),
      isExported: (_, read) => /\.(h\w*|h\+\+|inl|ipp|tpp)$/.test(read.path),
    },
    expression_statement: statement,
  },
  imports: {
    ...cSpec.imports,
    using_declaration: (node, read) => {
      const text = read.flat(node);
      const path = node.children.flatMap((child) => pathOf(child, read));
      if (path.length === 0 || path[0] === 'std') return [];
      const all = /^using (namespace|enum)\b/.test(text);
      return all || path.length > 1 ? [{ path, all, isPublic: true }] : [];
    },
    namespace_alias_definition: (node, read) => {
      const name = field(node, 'name');
      const path = node.children.filter((child) => child !== name).flatMap((child) => pathOf(child, read));
      return name && path.length > 0 ? [{ path, as: read.say(name) }] : [];
    },
  },
  packageOf: (item) => {
    const { file = '', isSystem } = item;
    if (isSystem && /^Q(t[A-Z]\w*\/)?\w+$/.test(file)) return 'Qt';
    return isSystem && !/[./]/.test(file) ? undefined : cSpec.packageOf?.(item);
  },
  params: (at, read) => {
    if (at.type === 'preproc_params') return cSpec.params(at, read);
    return real(at).flatMap((child): ReturnType<Spec['params']> => {
      if (/^variadic_/.test(child.type) || read.say(child) === '...') {
        const name = declared(field(child, 'declarator'), read).name;
        return [{ name: name ? read.say(name) : '...', many: true }];
      }
      const is = declared(field(child, 'declarator'), read);
      if (!is.name) return [];
      const value = field(child, 'default_value');
      const shown = value ? { ...child, end: field(child, 'declarator')?.end ?? child.end } : child;
      return [
        {
          name: read.say(is.name),
          type: withoutName(shown, is.name, read),
          optional: child.type === 'optional_parameter_declaration' ? true : undefined,
          ty: typeOf(read.type(field(child, 'type')), is),
        },
      ];
    });
  },
  ex: {
    ...cSpec.ex,
    this: (node, read) => read.named(['this'], node),
    qualified_identifier: (node, read) => {
      const path = pathOf(node, read);
      return path[0] === 'std' ? UNKNOWN : read.named(path, lastName(node));
    },
    template_function: (node, read) => read.named(pathOf(node, read), lastName(node)),
    parameter_declaration: asValue,
    call_expression: call,
    field_expression: (node, read) => {
      const of = field(node, 'argument');
      const at = field(node, 'field');
      const path = pathOf(at, read);
      if (path.length > 1) {
        // `cart.Base::add()` says itself which one is meant.
        read.walk(of);
        return read.named(path, lastName(at ?? node));
      }
      if (at?.type === 'destructor_name') return read.ex(of);
      return read.member(of, at && (at.children.length > 0 ? lastName(at) : at));
    },
    subscript_expression: (node, read) => {
      const of = read.ex(field(node, 'argument'));
      read.walkAll(node.children.filter((child) => child.field !== 'argument'));
      return of.k === 'unknown' ? UNKNOWN : { k: 'member', of, name: '[]' };
    },
    pointer_expression: inner,
    new_expression: (node, read) => {
      const made = field(node, 'type');
      const rest = node.children.filter((child) => child !== made);
      const ty = made && read.type(made);
      if (made && !isPlain(ty)) return read.made(ty, rest, lastName(made));
      read.walkAll(rest);
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    compound_literal_expression: (node, read) => {
      const made = field(node, 'type');
      const value = field(node, 'value');
      const ty = made && read.type(made);
      if (made && !isPlain(ty)) return read.made(ty, value ? [value] : [], lastName(made));
      read.walk(value);
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    assignment_expression: (node, read) => {
      const left = read.ex(field(node, 'left'));
      const right = read.ex(field(node, 'right'));
      if (left.k === 'member') read.fill(left.of, left.name, right);
      const { on } = read.scope;
      if (left.k === 'name' && left.path.length === 1 && on)
        read.fill({ k: 'typed', type: on }, left.path[0] ?? '', right);
      return UNKNOWN;
    },
    co_await_expression: (node, read) => read.ex(field(node, 'argument') ?? node.children[0]),
    lambda_expression: lambda,
    field_initializer: (node, read) => {
      read.walkAll(node.children.filter((child) => /_list$/.test(child.type)));
      return UNKNOWN;
    },
    for_range_loop: (node, read) => {
      const typeNode = field(node, 'type');
      const right = field(node, 'right');
      read.within(() => {
        read.walk(field(node, 'initializer'));
        const of = read.ex(right);
        const is = declared(field(node, 'declarator'), read);
        const names = is.name ? [is.name] : namesIn(node);
        const ty = typeNode && read.type(typeNode);
        read.bind(names, ty ? { k: 'typed', type: ty } : { k: 'each', of }, true);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    catch_clause: (node, read) => {
      const [param] = real(field(node, 'parameters'));
      const name = declared(field(param, 'declarator'), read).name;
      const ty = read.type(field(param, 'type'));
      read.within(() => {
        if (name) read.name(read.say(name), ty ? { k: 'typed', type: ty } : UNKNOWN);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
  },
  wrappers:
    list(`unique_ptr shared_ptr weak_ptr optional reference_wrapper atomic future shared_future expected not_null
    observer_ptr intrusive_ptr scoped_refptr RefPtr ComPtr QPointer QSharedPointer QScopedPointer QWeakPointer
    TSharedPtr TSharedRef TWeakPtr TUniquePtr TWeakObjectPtr TObjectPtr TSoftObjectPtr TSubclassOf TOptional
    task Task awaitable Awaitable StatusOr Result`),
  same: list('get value value_or lock load release data second Get Pin GetValue ToSharedRef ToSharedPtr'),
  one: list(`[] front back at begin end cbegin cend rbegin rend find top lower_bound upper_bound first last constFirst
    constLast takeFirst takeLast Last Top Pop Find FindRef emplace_back`),
  common: new Set([
    ...(cSpec.common ?? []),
    ...list(`begin end cbegin cend rbegin rend size empty length capacity reserve resize insert erase emplace emplace_back
      push_back push_front pop_back pop_front front back at swap clear count contains assign append substr c_str data str
      value has_value lock unlock try_lock join detach wait notify_one notify_all what release exchange store load
      top flush good eof fail width height name id type key update render draw execute process apply handle parse format
      toString to_string print create destroy build check connect disconnect emit show hide isEmpty append prepend at
      setValue text setText Num Add Remove Empty IsEmpty Contains Reset Get Set Init Tick BeginPlay GetName`),
  ]),
  steps: cppSteps,
};

/** What PHP looks like to the common reader. */
import type { BoxRule, Ex, Import, OwnRule, Reader, Spec, Ty } from '../common';
import { START_OF, UNKNOWN } from '../common';
import { type CodeNode, field } from '../tree';
import { commentOf, tagged, typeIn } from './doc';
import { absolute, nameParts, TOP } from './names';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const kind = (node: CodeNode | undefined, type: string) =>
  node?.children.find((child) => child.type === type);
const isName = (node: CodeNode | undefined) => node?.type === 'name' || node?.type === 'qualified_name';
const typed = (type: Ty | undefined): Ex => (type ? { k: 'typed', type } : UNKNOWN);
/** What stands in a text, when it's nothing but text. */
const textOf = (node: CodeNode | undefined, read: Reader): string | undefined =>
  node?.type === 'string' || (node?.type === 'encapsed_string' && node.children.length < 2)
    ? read.say(node).slice(1, -1).replaceAll('\\\\', '\\')
    : undefined;
/** The value of an argument, without its name. */
const valueIn = (argument: CodeNode | undefined) =>
  argument?.type === 'argument' || argument?.type === 'array_element_initializer'
    ? argument.children[argument.children.length - 1]
    : argument;

// Types

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'name':
    case 'qualified_name': {
      const said = read.say(node);
      if (/^(static|self)$/i.test(said)) return read.known(['self']);
      return said.toLowerCase() === 'parent' ? baseAround(node, read) : { path: nameParts(said) };
    }
    case 'relative_scope':
      return read.say(node) === 'parent' ? baseAround(node, read) : read.known(['self']);
    case 'primitive_type':
      return /^(string|int|float|bool|void|null|false|true|never)$/.test(read.say(node))
        ? { path: [read.say(node)] }
        : undefined;
    case 'union_type':
    case 'intersection_type':
    case 'disjunctive_normal_form_type': {
      const all = real(node).flatMap((child) => read.type(child) ?? []);
      return all.find((one) => !/^[a-z]+$/.test(one.path[0] ?? '')) ?? all[0];
    }
    default:
      return real(node).flatMap((child) => read.type(child) ?? [])[0];
  }
}
/** What `parent` is. */
function baseAround(node: CodeNode, read: Reader): Ty | undefined {
  let at: CodeNode | undefined = node;
  while (at && !/^(class_declaration|anonymous_class)$/.test(at.type)) at = at.parent;
  const [base] = real(kind(at, 'base_clause'));
  return base && read.type(base);
}
/** What's written in the code, unless the comment says more: `array` with `@param Item[] $items`. */
function said(written: CodeNode | undefined, comment: string | undefined, read: Reader): Ty | undefined {
  const code = written && read.type(written);
  const inComment = typeIn(comment, read);
  return inComment && (!code || (inComment.args && !code.args)) ? inComment : code;
}

// Boxes

const isOpen = (node: CodeNode, read: Reader) =>
  !/^(private|protected)/.test(read.say(kind(node, 'visibility_modifier')));
/** Without the attributes in front of it. */
const signature =
  (bodyOf: (node: CodeNode) => CodeNode | undefined = (node) => field(node, 'body')) =>
  (node: CodeNode, read: Reader) => {
    const attributes = field(node, 'attributes');
    return read.tree.text
      .slice(attributes?.end ?? node.start, bodyOf(node)?.start ?? node.end)
      .slice(0, START_OF)
      .replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, ' ')
      .replace(/\s+/g, ' ')
      .replace(/([([]) /g, '$1')
      .replace(/,? ([)\]])/g, '$1')
      .replace(/[\s;{]+$/, '')
      .trim();
  };

/** Laravel's and Doctrine's ways to say that a model has others: `return $this->hasMany(Item::class)`. */
const MANY = /->\s*(hasMany|belongsToMany|morphMany|morphToMany|morphedByMany|hasManyThrough)\s*\(/;
const ONE = /->\s*(hasOne|belongsTo|morphOne|hasOneThrough)\s*\(/;
function related(node: CodeNode, read: Reader): Ty | undefined {
  const body = field(node, 'body');
  if (!body || body.children.length > 2 || body.end - body.start > 600) return undefined;
  const text = read.say(body);
  const other = /\(\s*(\\?[\w\\]+)::class/.exec(text)?.[1];
  if (!other) return undefined;
  const one: Ty =
    other === 'self' || other === 'static'
      ? (read.known(['self']) ?? { path: [] })
      : { path: nameParts(other) };
  return MANY.test(text) ? { path: ['[]'], args: [one] } : ONE.test(text) ? one : undefined;
}

const functionRule: BoxRule = {
  kind: 'function',
  signature: signature(),
  isExported: isOpen,
  ty: (node, read) =>
    related(node, read) ?? said(field(node, 'return_type'), tagged(commentOf(node, read), 'return'), read),
};
/** `$cart->items` runs the method `items()` in Laravel, when it says what belongs to a cart. */
const method: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = field(node, 'name');
    if (!name) return;
    read.box(node, name, 'function', functionRule, field(node, 'body'));
    const { decls } = read.module;
    const other = related(node, read);
    // What's in the method was added behind it.
    const own = other && decls.findLast((one) => one.name === read.say(name) && one.id);
    if (own) decls.push({ ...own, name: `$${own.name}`, kind: 'value', gives: other });
    // `Cart::open()` runs `scopeOpen()`, and what comes after it is still about carts.
    const [, first = '', rest = ''] = /^scope([A-Z])(\w*)$/.exec(read.say(name)) ?? [];
    const scope = first && decls.findLast((one) => one.name === read.say(name) && one.id);
    if (scope)
      decls.push({
        ...scope,
        name: first.toLowerCase() + rest,
        gives: scope.on,
        takes: scope.takes && [Math.max(0, scope.takes[0] - 1), Math.max(0, scope.takes[1] - 1)],
      });
  },
  { rule: functionRule },
);

function classFields(node: CodeNode, read: Reader) {
  const found: Array<{ name: CodeNode; ty?: Ty }> = [];
  for (const child of real(field(node, 'body'))) {
    if (child.type === 'property_declaration') {
      const written = field(child, 'type');
      const comment = commentOf(child, read);
      for (const one of child.children.filter((at) => at.type === 'property_element')) {
        const name = field(one, 'name');
        if (name) found.push({ name, ty: said(written, tagged(comment, 'var'), read) });
      }
    }
    if (child.type !== 'method_declaration' || !/^__construct$/i.test(read.say(field(child, 'name'))))
      continue;
    const comment = commentOf(child, read);
    const given = new Map<string, Ty | undefined>();
    for (const param of real(field(child, 'parameters'))) {
      const name = field(param, 'name');
      if (!name) continue;
      const ty = said(field(param, 'type'), tagged(comment, 'param', read.say(name)), read);
      given.set(read.say(name), ty);
      if (param.type === 'property_promotion_parameter') found.push({ name, ty });
    }
    // `$this->gateway = $gateway;`, as it was written before types could stand at the property.
    for (const line of real(field(child, 'body'))) {
      const set = line.type === 'expression_statement' ? line.children[0] : undefined;
      if (set?.type !== 'assignment_expression') continue;
      const to = /^\$this->(\w+)$/.exec(read.say(field(set, 'left')))?.[1];
      const value = field(set, 'right');
      const made = value?.type === 'object_creation_expression' ? value.children[0] : undefined;
      const ty = made && isName(made) ? read.type(made) : given.get(read.say(value));
      const own = found.find(({ name }) => read.say(name) === `$${to}`);
      if (own && !own.ty) own.ty = ty;
    }
  }
  return found;
}
const classRule: BoxRule = {
  kind: 'class',
  signature: signature(),
  fields: classFields,
  bases: (node) => [
    ...real(kind(node, 'base_clause')),
    ...real(kind(node, 'class_interface_clause')),
    ...real(field(node, 'body'))
      .filter((child) => child.type === 'use_declaration')
      .flatMap((child) => child.children.filter(isName)),
  ],
};

// Expressions

/** The things in the parentheses, each once. */
const argumentsOf = (node: CodeNode) => kind(node, 'arguments');
/** `Cart::class` */
function classIn(node: CodeNode | undefined, read: Reader): Ty | undefined {
  const [scope, name] = node?.type === 'class_constant_access_expression' ? real(node) : [];
  return scope && read.say(name) === 'class' ? read.type(scope) : undefined;
}
const owner = (scope: CodeNode | undefined, read: Reader): Ex => {
  if (!scope) return UNKNOWN;
  if (scope.type === 'relative_scope') return typed(read.type(scope));
  return isName(scope) ? { k: 'name', path: nameParts(read.say(scope)) } : read.ex(scope);
};
/** Functions that are given the name of another one, and in which place. */
const TAKES_NAMES: Record<string, number> = {
  add_action: 1,
  add_filter: 1,
  add_shortcode: 1,
  add_menu_page: 4,
  add_submenu_page: 5,
  add_meta_box: 2,
  add_settings_section: 2,
  add_settings_field: 2,
  register_activation_hook: 1,
  register_deactivation_hook: 1,
  register_uninstall_hook: 1,
  register_shutdown_function: 0,
  spl_autoload_register: 0,
  set_error_handler: 0,
  set_exception_handler: 0,
  call_user_func: 0,
  call_user_func_array: 0,
  array_map: 0,
  array_filter: 1,
  array_walk: 1,
  array_reduce: 1,
  usort: 1,
  uasort: 1,
  uksort: 1,
  preg_replace_callback: 1,
};
/** `'price_of'` and `'Cart::price'`, where a function is asked for. */
function named(node: CodeNode | undefined, read: Reader) {
  const text = textOf(node, read);
  const [, type, name = ''] = /^(?:(\\?[\w\\]+)::)?(\\?[\w\\]+)$/.exec(text ?? '') ?? [];
  if (!node || !name) return;
  const top = (path: string) => [TOP, ...path.split('\\').filter(Boolean)];
  read.use(
    type ? { k: 'member', of: { k: 'name', path: top(type) }, name } : { k: 'name', path: top(name) },
    'uses',
    node,
  );
}
/** `[$this, 'save']` and `[CartController::class, 'show']` */
function pair(node: CodeNode, read: Reader): boolean {
  const [on, name, ...more] = real(node).map(valueIn);
  const member = textOf(name, read);
  if (!on || !name || more.length > 0 || !member || !/^\w+$/.test(member)) return false;
  const type = classIn(on, read);
  const of = type ? typed(type) : read.say(on) === '$this' ? read.localNamed('$this') : undefined;
  if (of) read.use({ k: 'member', of, name: member }, 'uses', name);
  return of !== undefined;
}
const RESOURCE = ['index', 'create', 'store', 'show', 'edit', 'update', 'destroy'];

function call(node: CodeNode, read: Reader): Ex {
  const fn = field(node, 'function');
  const args = argumentsOf(node);
  if (!fn || !isName(fn)) {
    read.walk(fn);
    read.walk(args);
    return UNKNOWN;
  }
  const said = read.say(fn);
  const place = TAKES_NAMES[said.replace(/^\\/, '')];
  if (place !== undefined) named(valueIn(real(args)[place]), read);
  const ex = read.called({ k: 'name', path: nameParts(said) }, args, last(fn));
  const type = /^\\?(app|resolve|make)$/.test(said) ? classIn(valueIn(real(args)[0]), read) : undefined;
  return type ? typed(type) : ex;
}
const last = (node: CodeNode): CodeNode => node.children[node.children.length - 1] ?? node;

function methodCall(node: CodeNode, read: Reader): Ex {
  const args = argumentsOf(node);
  const scope = field(node, 'scope');
  const of = scope ? owner(scope, read) : read.ex(field(node, 'object'));
  const name = field(node, 'name');
  if (name?.type !== 'name') {
    read.walk(name);
    read.walk(args);
    return UNKNOWN;
  }
  const said = read.say(name);
  if (scope && read.say(scope) === 'Route') routed(said, args, read);
  // `$this->hasMany(Item::class)` is a wire to `Item`.
  const [first] = real(args).map(valueIn);
  const [other] = MANY.test(`->${said}(`) || ONE.test(`->${said}(`) ? real(first) : [];
  if (first && other && isName(other) && classIn(first, read))
    read.use(
      { k: 'member', of: { k: 'name', path: nameParts(read.say(other)) }, name: '::class' },
      'calls',
      other,
    );
  const ex = read.called({ k: 'member', of, name: said }, args, name);
  // What a container, a factory or a test makes is what it was asked for.
  const type = /^(make|get|resolve|create|createMock|createStub|mock|find)$/.test(said)
    ? classIn(valueIn(real(args)[0]), read)
    : undefined;
  return type ? typed(type) : (factory(node, said, read) ?? ex);
}
/** Laravel's `Cart::factory()->open()->create()`: a `CartFactory` until it makes one. */
function factory(node: CodeNode, name: string, read: Reader): Ex | undefined {
  if (!/^(factory|count|create|createOne|createQuietly|make|makeOne)$/.test(name)) return undefined;
  let at: CodeNode | undefined = node;
  let isMany = false;
  while (at?.type === 'member_call_expression') {
    isMany ||= read.say(field(at, 'name')) === 'count';
    at = field(at, 'object');
  }
  const scope = field(at, 'scope');
  if (at?.type !== 'scoped_call_expression' || !isName(scope) || read.say(field(at, 'name')) !== 'factory')
    return undefined;
  const type = scope && read.type(scope);
  if (!type) return undefined;
  if (!/^(factory|count)$/.test(name)) return typed(isMany ? { path: ['[]'], args: [type] } : type);
  return typed({ path: [TOP, 'Database', 'Factories', `${type.path[type.path.length - 1]}Factory`] });
}
/** Laravel's `Route::resource('carts', CartController::class)` leads to all of these methods. */
function routed(how: string, args: CodeNode | undefined, read: Reader) {
  const node = valueIn(real(args)[1]);
  const type = classIn(node, read);
  if (!type || !node) return;
  const names = /^(api)?[rR]esource$/.test(how) ? RESOURCE : ['__invoke'];
  for (const name of names) read.use({ k: 'member', of: typed(type), name }, 'uses', node);
}

const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};
/** Either of two. The one that's known says what it is. */
const either = (a: CodeNode | undefined, b: CodeNode | undefined, read: Reader): Ex => {
  const [first, second] = [read.ex(a), read.ex(b)];
  return first.k === 'unknown' ? second : first;
};
/** `$a`, `[$a, 'b' => $b]`. */
function namesIn(node: CodeNode | undefined): CodeNode[] {
  if (!node) return [];
  if (node.type === 'variable_name') return [node];
  return /^(list_literal|by_ref|pair|array_creation_expression|array_element_initializer)$/.test(node.type)
    ? node.children.flatMap(namesIn)
    : [];
}
function assign(node: CodeNode, read: Reader): Ex {
  const left = field(node, 'left');
  const value = read.ex(field(node, 'right'));
  if (left?.type === 'variable_name') {
    const comment = node.parent?.type === 'expression_statement' ? commentOf(node.parent, read) : '';
    const told = comment
      ? typeIn(tagged(comment, 'var', read.say(left)) ?? tagged(comment, 'var'), read)
      : undefined;
    const before = read.localNamed(read.say(left));
    // `$cart ??= new Cart()` and `$text .= 'more'` leave what was known.
    const isKept = node.type === 'augmented_assignment_expression' && before && before.k !== 'unknown';
    if (!isKept) read.name(read.say(left), told ? typed(told) : value);
  } else if (left && /^(list_literal|array_creation_expression)$/.test(left.type)) {
    for (const name of namesIn(left)) read.name(read.say(name), UNKNOWN);
  } else if (left?.type !== 'member_access_expression' || field(left, 'name')?.type !== 'name')
    read.walk(left);
  else read.walk(field(left, 'object'));
  return value;
}
function paramsIn(at: CodeNode | undefined, read: Reader) {
  const comment = commentOf(at?.parent, read);
  return real(at).flatMap((child) => {
    const name = field(child, 'name');
    if (!name || !/_parameter$/.test(child.type)) return [];
    const written = field(child, 'type');
    const text = tagged(comment, 'param', read.say(name));
    const many = child.type === 'variadic_parameter';
    const ty = said(written, text, read);
    return [
      {
        name: read.say(name),
        type: written ? read.flat(written) : text,
        ty: many && ty && !ty.args ? { path: ['[]'], args: [ty] } : ty,
        optional: field(child, 'default_value') !== undefined,
        many,
      },
    ];
  });
}
const closure = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = paramsIn(field(node, 'parameters'), read).map(({ name, ty }) => ({ name, ty }));
  // The thing itself comes first, and its place in the list after it.
  return read.closure(first ? [...rest, first] : [], field(node, 'body'));
};
const access = (node: CodeNode, read: Reader): Ex => {
  const name = field(node, 'name');
  const scope = field(node, 'scope');
  const of = scope ? owner(scope, read) : read.ex(field(node, 'object'));
  if (!name || (name.type !== 'name' && !scope)) {
    read.walk(name);
    return UNKNOWN;
  }
  // Properties and methods can have the same name, so properties keep their sign.
  const ex: Ex = { k: 'member', of, name: `$${read.say(name).replace(/^\$/, '')}` };
  if (of.k !== 'unknown') read.use(ex, 'uses', name);
  return ex;
};

/** `use App\{Cart, Item as Thing};` as one line each. */
function brought(node: CodeNode, read: Reader): Array<Omit<Import, 'scope'>> {
  const before = nameParts(read.say(kind(node, 'namespace_name')));
  const clauses = [...real(node), ...real(field(node, 'body'))];
  return clauses.flatMap((clause) => {
    if (clause.type !== 'namespace_use_clause') return [];
    const as = field(clause, 'alias');
    const name = clause.children.find((child) => child !== as && /name$/.test(child.type));
    const path = [TOP, ...before, ...nameParts(read.say(name)).filter((part) => part !== TOP)];
    return [{ path, ...(as ? { as: read.say(as) } : {}) }];
  });
}
/** `require __DIR__ . '/cart.php'` */
const included = (node: CodeNode, read: Reader): Array<Omit<Import, 'scope'>> => {
  const file = /(['"])([^'"$]+\.(?:php|phtml))\1[\s)]*$/.exec(read.say(node))?.[2];
  return file ? [{ file: file.replace(/^\//, './'), all: true, isPublic: true }] : [];
};

export const spec: Spec = {
  id: 'php',
  joiner: '::',
  self: ['$this'],
  selfType: 'self',
  isScript: true,
  scopes: [],
  skip: [
    'attribute_list',
    'text',
    'php_tag',
    'php_end_tag',
    'use_declaration',
    'anonymous_function_use_clause',
    'global_declaration',
  ],
  type,
  absolute,
  packageOf: ({ path }) => {
    const [, first = '', ...rest] = path ?? [];
    // `Exception` and the like come with PHP itself.
    return rest.length > 0 ? first : undefined;
  },
  boxes: {
    namespace_definition: (node, read) => {
      const path = nameParts(read.say(field(node, 'name')));
      const body = field(node, 'body');
      if (body) read.space(path, body.children, true);
      else read.scope = { path, wall: path.length };
    },
    function_definition: functionRule,
    method_declaration: method,
    class_declaration: classRule,
    trait_declaration: classRule,
    interface_declaration: { ...classRule, kind: 'type' },
    enum_declaration: { ...classRule, kind: 'type' },
    const_element: {
      kind: (node, read) =>
        node.parent?.parent?.type === 'declaration_list' || read.isInFunction ? undefined : 'value',
      name: (node) => node.children[0],
      signature: (node, read) => `const ${read.flat(node)}`,
    },
    // `define('MOST', 5)`
    function_call_expression: {
      kind: (node, read) =>
        !read.isInFunction &&
        read.say(field(node, 'function')) === 'define' &&
        textOf(valueIn(real(argumentsOf(node))[0]), read)
          ? 'value'
          : undefined,
      name: (node) => valueIn(real(argumentsOf(node))[0])?.children[0],
      signature: (node, read) => read.flat(node),
      type: () => undefined,
    },
  },
  imports: {
    namespace_use_declaration: brought,
    require_expression: included,
    require_once_expression: included,
    include_expression: included,
    include_once_expression: included,
  },
  params: paramsIn,
  ex: {
    variable_name: (node, read) => read.localNamed(read.say(node)) ?? UNKNOWN,
    name: (node, read) => read.named([read.say(node)], node),
    qualified_name: (node, read) => read.named(nameParts(read.say(node)), last(node)),
    function_call_expression: call,
    member_call_expression: methodCall,
    nullsafe_member_call_expression: methodCall,
    scoped_call_expression: methodCall,
    member_access_expression: access,
    nullsafe_member_access_expression: access,
    scoped_property_access_expression: access,
    class_constant_access_expression: (node, read) => {
      const [scope, name] = real(node);
      return { k: 'member', of: owner(scope, read), name: read.say(name) };
    },
    argument: (node, read) => read.ex(valueIn(node)),
    array_creation_expression: (node, read) => {
      if (!pair(node, read)) read.walkAll(node.children);
      return UNKNOWN;
    },
    object_creation_expression: (node, read) => {
      const [made] = real(node).filter((child) => child.type !== 'arguments');
      const args = argumentsOf(node);
      if (made && isName(made)) return read.made(read.type(made), args ? [args] : [], last(made));
      read.walk(made);
      read.walk(args);
      return UNKNOWN;
    },
    // Its methods have an own `$this`.
    anonymous_class: (node, read) => {
      const { scope } = read;
      const base = baseAround(node, read);
      read.walk(argumentsOf(node));
      read.scope = { path: scope.path, wall: scope.wall };
      read.within(() => {
        read.name('$this', typed(base));
        read.walk(field(node, 'body'));
      });
      read.scope = scope;
      return typed(base);
    },
    assignment_expression: assign,
    augmented_assignment_expression: assign,
    reference_assignment_expression: assign,
    static_variable_declaration: (node, read) => {
      read.name(read.say(field(node, 'name')), read.ex(field(node, 'value')));
      return UNKNOWN;
    },
    binary_expression: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const sign = left && right ? read.tree.text.slice(left.end, right.start) : '';
      if (/\binstanceof\b/i.test(sign)) {
        read.walk(left);
        if (left?.type === 'variable_name' && isName(right))
          read.name(read.say(left), typed(right && read.type(right)));
        return UNKNOWN;
      }
      const ex = either(left, right, read);
      return sign.includes('??') ? ex : UNKNOWN;
    },
    conditional_expression: (node, read) => {
      const cond = read.ex(field(node, 'condition'));
      const yes = field(node, 'body');
      const ex = either(yes, field(node, 'alternative'), read);
      return yes ? ex : cond;
    },
    foreach_statement: (node, read) => {
      const [of, as] = real(node);
      const value = read.ex(of);
      const names = namesIn(as);
      const is: Ex = { k: 'each', of: value };
      const comment = commentOf(node, read);
      const name = names[names.length - 1];
      if (as?.type === 'list_literal') for (const one of names) read.name(read.say(one), UNKNOWN);
      else if (name) {
        const told = comment ? typeIn(tagged(comment, 'var', read.say(name)), read) : undefined;
        read.name(read.say(name), told ? typed(told) : is);
      }
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    catch_clause: (node, read) => {
      const written = field(node, 'type');
      read.name(read.say(field(node, 'name')), typed(written && read.type(written)));
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    subscript_expression: (node, read) => ({ k: 'each', of: inner(node, read) }),
    anonymous_function: closure,
    arrow_function: closure,
    parenthesized_expression: inner,
    clone_expression: inner,
    error_suppression_expression: inner,
    cast_expression: (node, read) => {
      read.walk(field(node, 'value'));
      return UNKNOWN;
    },
  },
  makers: list(
    `create make firstOrCreate firstOrNew updateOrCreate forceCreate createMany factory newInstance`,
  ),
  same: list(`where whereIn whereNot whereNull whereNotNull whereHas whereBetween orWhere orderBy orderByDesc latest
    oldest with without withCount withTrashed onlyTrashed has limit take skip offset query newQuery select distinct
    lockForUpdate groupBy having join leftJoin get all filter reject sortBy sortByDesc values unique reverse slice
    merge concat push prepend each tap fresh refresh load loadMissing toArray paginate simplePaginate cursor lazy
    replicate shuffle when unless sort diff intersect keyBy getIterator getQuery active scoped`),
  one: list(`first firstOrFail firstWhere find findOrFail findOneBy findOneOrFail firstOr last pop shift random sole
    current reduce max min search`),
  common:
    list(`get set add put has all run handle save load init index show store update delete create make build
    render boot register up down name id key value data type count size length first last find where with to from
    toArray toString jsonSerialize __construct __invoke __get __set __call __toString map filter each reduce push pop
    send open close read write start stop execute process call apply reset clear next current rewind valid test check
    validate getName getId getValue setName getData setData getType getMessage getCode format parse not is exists
    remove insert select query fetch prepare bind join merge sort view response request json redirect log info error
    debug warning message path url route config env auth user session cache assertEquals assertSame assertTrue toBe
    contains greeting subject artisan pluck implode values keys flatten match when diff
    addAction addColumn setUp tearDown configure describe option argument table line text title label`),
  steps,
};

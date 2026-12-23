/** What Kotlin looks like to the common reader. */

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
import { type CodeNode, field } from '../tree';
import { kid, pieces, real, TYPE } from './nodes';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
const typed = (type: Ty | undefined): Ex => (type ? { k: 'typed', type } : UNKNOWN);
const isCapital = (name: string) => /^\p{Lu}/u.test(name);

// Types

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'user_type': {
      const path = real(node)
        .filter((child) => child.type === 'identifier')
        .map((child) => read.say(child));
      if (path.length === 0) return undefined;
      const args = real(kid(node, /^type_arguments$/)).flatMap((child) => type(child, read) ?? []);
      const base = read.known(path);
      return base && args.length > 0 ? { ...base, args } : base;
    }
    case 'type_projection':
    case 'nullable_type':
    case 'parenthesized_type':
    case 'not_nullable_type':
    case 'non_nullable_type': {
      const inner = kid(node, TYPE);
      return inner && type(inner, read);
    }
    case 'function_type': {
      const last = real(node)
        .filter((child) => TYPE.test(child.type))
        .pop();
      const gives = last && type(last, read);
      return { path: ['fn'], calls: true, args: gives ? [gives] : [] };
    }
    default:
      return undefined;
  }
}
/** `List<Item>` in front of a name the grammar only knows as one word. */
function typeIn(text: string, read: Reader): Ty | undefined {
  const found = /^([\w.]+)\s*(?:<(.*)>)?\??$/s.exec(text.trim());
  if (!found?.[1]) return undefined;
  const args = (found[2] ?? '')
    .split(/,(?![^<]*>)/)
    .flatMap((one) => typeIn(one.replace(/^\s*(in|out)\s+/, ''), read) ?? []);
  const base = read.known(found[1].split('.'));
  return base && args.length > 0 ? { ...base, args } : base;
}

/** Calls whose brackets say what comes out: `inject<Store>()`, `response.body<Cart>()`. */
const HANDS_OUT =
  /^(inject|get|getOrNull|(\w*V|v)iewModels?|activityViewModels|koinInject|body|receive|receiveNullable|decodeFromString|decodeFromStream|fromJson|instance|mockk|mock|navArgs|toRoute)$/;
/** What's made for what's put in it: `mutableStateOf(Cart())`, `lazy { Store() }`. */
const HOLDS =
  /^(lazy|remember\w*|(mutable)?StateOf|(mutable)?(List|Set)Of|arrayOf|flowOf|atomic|derivedStateOf|async)$/i;

/** The type of a value that nobody wrote down, when it's plain to see. */
function plainly(node: CodeNode | undefined, read: Reader): Ty | undefined {
  if (!node) return undefined;
  if (node.type === 'as_expression') {
    const right = field(node, 'right');
    return right && type(right, read);
  }
  if (node.type !== 'call_expression') return undefined;
  const { fn, args, types } = pieces(node);
  const name = read.say(nameOf(fn));
  const [first] = args;
  if (HANDS_OUT.test(name) && types[0]) return type(types[0], read);
  const inner = () => {
    const at = first?.type === 'value_argument' ? real(first).pop() : undefined;
    return plainly(at ?? real(kid(first, /^lambda_literal$/)).pop(), read);
  };
  if (fn?.type === 'identifier' && isCapital(name)) {
    const given = types[0]
      ? types.flatMap((one) => type(one, read) ?? [])
      : [inner()].flatMap((one) => one ?? []);
    return { path: [name], ...(given.length > 0 ? { args: given } : {}) };
  }
  if (!HOLDS.test(name)) return undefined;
  const held = types[0] ? type(types[0], read) : inner();
  return (
    held && {
      path: [/lazy|remember/.test(name) ? 'Lazy' : /state|flow/i.test(name) ? 'State' : '[]'],
      args: [held],
    }
  );
}

// Boxes

/** Everything in front of its name: `@Composable private fun`. */
const head = (node: CodeNode, read: Reader) => {
  const name = nameNode(node, read) ?? kid(node, /^(class_body|identifier)$/);
  return read.tree.text.slice(node.start, name?.start ?? node.end);
};
const HIDDEN = /\bprivate\b/;
const isHidden = (node: CodeNode, read: Reader) => HIDDEN.test(head(node, read).replace(/"[^"\n]*"/g, ''));
const seen = {
  isHidden,
  isExported: (node: CodeNode, read: Reader) => !isHidden(node, read),
  isAsync: (node: CodeNode, read: Reader) => /\bsuspend\b/.test(head(node, read)),
};
const written = (node: CodeNode) =>
  node.type === 'property_declaration'
    ? kid(kid(node, /^variable_declaration$/), /^identifier$/)
    : field(node, 'name');

/** In `fun Cart.total()` the grammar takes both for the name. */
function nameNode(node: CodeNode, read: Reader): CodeNode | undefined {
  const whole = written(node);
  if (!whole) return undefined;
  const dot = read.say(whole).lastIndexOf('.');
  if (dot === -1) return whole;
  return { type: 'identifier', start: whole.start + dot + 1, end: whole.end, children: [], parent: node };
}
function addedTo(node: CodeNode, read: Reader): Ty | undefined {
  const whole = written(node);
  const text = read.say(whole);
  const dot = text.lastIndexOf('.');
  if (dot === -1) return undefined;
  const on = typeIn(text.slice(0, dot).replace(/^@[\w:]+\s+/, ''), read);
  // What's added to the companion can be asked of the type itself.
  return on && on.path.length > 1 && on.path[on.path.length - 1] === 'Companion'
    ? { path: on.path.slice(0, -1) }
    : on;
}
/** Without the notes above it and what it gives. */
const signature = (body: (node: CodeNode) => CodeNode | undefined) => (node: CodeNode, read: Reader) =>
  read.tree.text
    .slice(node.start, body(node)?.start ?? node.end)
    .slice(0, START_OF)
    .replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, ' ')
    .replace(/(?<![\w])@(?:\w+:)?[A-Z][\w.]*(?:\((?:[^()]|\([^()]*\))*\))?/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/,? ([)\]])/g, '$1')
    .replace(/\s*[={]?\s*$/, '')
    .trim();

/** `= total / 2` is the whole function. A node of its own says so to the steps. */
function bodyOf(node: CodeNode): CodeNode | undefined {
  const body = kid(node, /^function_body$/);
  const [only] = real(body);
  if (!body || !only || only.type === 'block') return only ?? body;
  return { type: 'given_back', start: only.start, end: only.end, children: [only], parent: body };
}
const taken = (node: CodeNode) => kid(node, /^function_value_parameters$/);
const gives = (node: CodeNode) => {
  const at = node.children.indexOf(taken(node) as CodeNode);
  return node.children.slice(at + 1).find((child) => TYPE.test(child.type));
};
const isScreen = (node: CodeNode, read: Reader) =>
  /@Composable\b/.test(head(node, read)) && isCapital(read.say(nameNode(node, read)));
const callable: BoxRule = {
  kind: (node, read) => (isScreen(node, read) ? 'component' : 'function'),
  name: nameNode,
  body: (node, read) => {
    const body = bodyOf(node);
    // What a composable calls is what it shows.
    return body && isScreen(node, read) ? { ...body, type: 'shown' } : body;
  },
  params: taken,
  returns: gives,
  ty: (node, read) => {
    const said = gives(node);
    if (said) return type(said, read);
    const body = bodyOf(node);
    return body?.type === 'given_back' ? plainly(real(body)[0], read) : undefined;
  },
  on: addedTo,
  signature: signature(bodyOf),
  ...seen,
  // A function in a function can only be seen from there.
  isHidden: (node, read) => isHidden(node, read) || read.isInFunction,
};

const getter = (node: CodeNode) => {
  // The grammar puts `get()` on the next line behind the property, not in it.
  const own = kid(node, /^getter$/);
  return own && bodyOf(own);
};
const typeOfProperty = (node: CodeNode, read: Reader): Ty | undefined => {
  const said = kid(kid(node, /^variable_declaration$/), TYPE);
  return said ? type(said, read) : plainly(givenValue(node), read);
};
const givenValue = (node: CodeNode) =>
  real(kid(node, /^property_delegate$/))[0] ??
  real(node).find(
    (child) =>
      !/^(modifiers|variable_declaration|multi_variable_declaration|getter|setter|type_parameters|type_constraints|property_delegate)$/.test(
        child.type,
      ),
  );
const property: BoxRule = {
  kind: (node) => (getter(node) ? 'function' : 'value'),
  name: nameNode,
  body: getter,
  params: () => undefined,
  returns: (node) => kid(kid(node, /^variable_declaration$/), TYPE),
  ty: typeOfProperty,
  type: (node) => kid(kid(node, /^variable_declaration$/), TYPE),
  on: addedTo,
  signature: signature((node) => getter(node) ?? givenValue(node)),
  ...seen,
};
const isConstant = (node: CodeNode, read: Reader) =>
  /\bconst\b/.test(head(node, read)) && !isHidden(node, read);
const isMember = (node: CodeNode) => /^(class|enum_class)_body$/.test(node.parent?.type ?? '');
const properties: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    if (read.isInFunction) {
      declare(node, read);
      return;
    }
    const name = nameNode(node, read);
    const value = givenValue(node);
    const body = getter(node);
    if (name && body) read.box(node, name, 'function', { ...property, isRead: true }, body);
    else if (name && (!isMember(node) || isConstant(node, read))) {
      read.box(node, name, 'value', { ...property, inside: () => read.within(() => read.walk(value)) });
      return;
    }
    read.within(() => {
      read.walk(value);
      const setter = kid(node, /^setter$/);
      read.walk(setter && bodyOf(setter));
    });
  },
  { rule: property },
);
/** `val cart = Cart()` in the middle of a function. */
function declare(node: CodeNode, read: Reader) {
  const value = read.ex(givenValue(node));
  const one = kid(node, /^variable_declaration$/);
  const said = kid(one, TYPE);
  const name = kid(one, /^identifier$/);
  if (name) {
    const plain = said ? type(said, read) : plainly(givenValue(node), read);
    read.name(read.say(name), plain ? typed(plain) : value);
  }
  for (const part of real(kid(node, /^multi_variable_declaration$/)))
    read.name(read.say(kid(part, /^identifier$/)), UNKNOWN);
}

const bodyOfType = (node: CodeNode) => kid(node, /^(class|enum_class)_body$/);
function kept(node: CodeNode, read: Reader): Array<{ name: CodeNode; ty?: Ty }> {
  const found: Array<{ name: CodeNode; ty?: Ty }> = [];
  for (const one of real(kid(kid(node, /^primary_constructor$/), /^class_parameters$/))) {
    const name = kid(one, /^identifier$/);
    const said = kid(one, TYPE);
    if (name) found.push({ name, ty: said && type(said, read) });
  }
  for (const one of real(bodyOfType(node))) {
    if (one.type !== 'property_declaration' || getter(one) || isConstant(one, read)) continue;
    const name = nameNode(one, read);
    if (name) found.push({ name, ty: typeOfProperty(one, read) });
  }
  return found;
}
const holder: BoxRule = {
  kind: (node, read) => {
    const said = head(node, read).replace(/@\w+(\([^)]*\))?/g, '');
    return /\b(interface|enum)\b/.test(said) ? 'type' : 'class';
  },
  body: bodyOfType,
  bases: (node) =>
    real(kid(node, /^delegation_specifiers$/)).flatMap((one) => {
      const at = real(one)[0];
      return (at?.type === 'user_type' ? at : kid(at, /^user_type$/)) ?? [];
    }),
  fields: kept,
  signature: signature(bodyOfType),
  ...seen,
};
/** `constructor(owner: String) : this(owner, 1) { ... }` */
const maker: BoxRule = {
  kind: 'function',
  called: 'constructor',
  name: (node, read) => {
    const at = node.start + Math.max(0, read.say(node).search(/\bconstructor\b/));
    return { type: 'word', start: at, end: at + 'constructor'.length, children: [], parent: node };
  },
  body: (node) => kid(node, /^block$/),
  params: taken,
  returns: () => undefined,
  signature: signature((node) => kid(node, /^block$/)),
  ...seen,
};
const makers: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const body = maker.body?.(node, read);
    const name = maker.name?.(node, read);
    if (body && name) read.box(node, name, 'function', maker, body);
  },
  { rule: maker },
);

function params(at: CodeNode, read: Reader): ReturnType<Spec['params']> {
  const found: ReturnType<Spec['params']> = [];
  const all = real(at);
  let isMany = false;
  for (const [i, child] of all.entries()) {
    if (child.type === 'parameter_modifiers') isMany = /\bvararg\b/.test(read.say(child));
    if (child.type !== 'parameter' && child.type !== 'class_parameter') continue;
    const name = kid(child, /^identifier$/);
    const said = kid(child, TYPE);
    const next = all[i + 1];
    if (!name) continue;
    found.push({
      name: read.say(name),
      type: read.flat(said) || undefined,
      ty: said && type(said, read),
      at: name,
      ...(next && !/^parameter/.test(next.type) ? { optional: true } : {}),
      ...(isMany ? { many: true } : {}),
    });
    isMany = false;
  }
  return found;
}

// Expressions

const nameOf = (fn: CodeNode | undefined) => (fn?.type === 'navigation_expression' ? real(fn).pop() : fn);
/** `this` in `store.apply { load() }`, from the outside in. */
let inside: Ex[] = [];
function within(of: Ex, work: () => void) {
  inside = [...inside, of];
  work();
  inside = inside.slice(0, -1);
}
/** A name could belong to what the code around it was opened for. */
function named(node: CodeNode, read: Reader): Ex {
  const name = read.say(node).replace(/`/g, '');
  if (/^(null|true|false|field)$/.test(name)) return UNKNOWN;
  const ex = read.named([name], node);
  if (ex.k !== 'name' || inside.length === 0) return ex;
  return inside.reduce<Ex>((b, of) => ({ k: 'either', a: { k: 'member', of, name }, b }), ex);
}

function call(node: CodeNode, read: Reader): Ex {
  const { fn, args, types } = pieces(node);
  if (!fn) return UNKNOWN;
  const name = nameOf(fn) ?? fn;
  const said = read.say(name);
  const [target] = fn.type === 'navigation_expression' ? real(fn) : [];
  const rest: CodeNode = { type: 'value_arguments', start: node.start, end: node.end, children: args };
  if (/^(let|also|takeIf|takeUnless|apply|run|with|buildList|buildString)$/.test(said) && args.length > 0) {
    const block = args[args.length - 1];
    const of = target ? read.ex(target) : args.length > 1 ? read.ex(args[0]) : UNKNOWN;
    if (/^(apply|run|with)$/.test(said) && of.k !== 'unknown') within(of, () => read.handed(block, of));
    else read.handed(block, of);
    return /^(also|apply|takeIf|takeUnless)$/.test(said) ? of : UNKNOWN;
  }
  // `onAdd?.invoke(cart)`
  if (said === 'invoke' && target) return read.called(read.ex(target, true), rest, lastName(target));
  if (said === 'Intent') opened(rest, read);
  const ex = read.called(read.ex(fn, true), rest, name);
  if (HANDS_OUT.test(said) && types[0]) return typed(type(types[0], read));
  return ex;
}
/** `Intent(this, CartActivity::class.java)` opens that one. */
function opened(node: CodeNode, read: Reader) {
  for (const arg of node.children) {
    const found = /^(\w+)::class(\.java)?$/.exec(read.say(arg));
    if (found?.[1])
      read.use({ k: 'name', path: [found[1]] }, 'creates', { ...arg, end: arg.start + found[1].length });
  }
}
const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};
/** The type around it, or the one that's named: `this@Cart`. */
function itself(node: CodeNode, read: Reader): Ex {
  const { on } = read.scope;
  const label = read.say(real(node)[0]);
  const at = label ? (on?.path.indexOf(label) ?? -1) : -1;
  if (label && at === -1) return UNKNOWN;
  if (!label && inside.length > 0) return inside[inside.length - 1] ?? UNKNOWN;
  return typed(on && at !== -1 ? { path: on.path.slice(0, at + 1) } : on);
}
function above(node: CodeNode, read: Reader): Ex {
  let at: CodeNode | undefined = node;
  while (at && !/^(class|object)_declaration$/.test(at.type)) at = at.parent;
  const [first] = at && holder.bases ? holder.bases(at, read) : [];
  return typed(first && type(first, read));
}

export const spec: Spec = {
  id: 'kotlin',
  joiner: '.',
  hasBareMembers: true,
  hasAdded: true,
  keepsImports: true,
  hidesSpaces: true,
  type,
  params,
  scopes: ['block', 'catch_block', 'anonymous_initializer'],
  skip: [
    'modifiers',
    'annotation',
    'file_annotation',
    'type_arguments',
    'type_parameters',
    'type_constraints',
    'label',
    'user_type',
    'nullable_type',
    'function_type',
  ],
  packageOf: ({ path, all }) => {
    const parts = path ?? [];
    // `androidx.compose.ui.Modifier` comes from `androidx.compose.ui`.
    const from = all
      ? parts
      : parts.slice(
          0,
          parts.findIndex((part, i) => i > 0 && (isCapital(part) || i === parts.length - 1)),
        );
    const name = from.slice(0, 4).join('.');
    return name === '' || /^(kotlin|java)(\.|$)/.test(name) ? undefined : name;
  },
  boxes: {
    package_header: { kind: 'rest', name: (node) => kid(node, /^qualified_identifier$|^identifier$/) },
    class_declaration: holder,
    object_declaration: holder,
    // What's in it is asked of the type around it.
    companion_object: (node, read) => read.walkAll(real(bodyOfType(node))),
    function_declaration: callable,
    property_declaration: properties,
    secondary_constructor: makers,
    type_alias: {
      kind: 'type',
      name: (node) => field(node, 'type'),
      type: (node) => kid(node, TYPE),
      ty: (node, read) => {
        const is = kid(node, TYPE);
        return is && type(is, read);
      },
      body: () => undefined,
      signature: signature(() => undefined),
      ...seen,
    },
  },
  imports: {
    import: (node, read): Array<Omit<Import, 'scope'>> => {
      const path = real(kid(node, /^qualified_identifier$/)).map((child) => read.say(child));
      const as = node.children.find((child) => child.type === 'identifier');
      if (path.length === 0) return [];
      return [
        { path, ...(as ? { as: read.say(as) } : /\.\*\s*$/.test(read.say(node)) ? { all: true } : {}) },
      ];
    },
  },
  generics: (node, read) => {
    const found: Record<string, Ty | undefined> = {};
    for (const one of real(kid(node, /^type_parameters$/))) {
      const name = kid(one, /^identifier$/);
      const limit = kid(one, TYPE);
      if (name) found[read.say(name)] = limit && type(limit, read);
    }
    for (const one of real(kid(node, /^type_constraints$/))) {
      const limit = kid(one, TYPE);
      if (limit) found[read.say(kid(one, /^identifier$/))] ??= type(limit, read);
    }
    return found;
  },
  ex: {
    identifier: named,
    string_literal: (node, read) => {
      read.walkAll(real(node));
      return typed({ path: ['String'] });
    },
    this_expression: itself,
    super_expression: above,
    navigation_expression: (node, read) => {
      const [of, ...rest] = real(node);
      const name = rest.pop();
      // `Cart::class` is only the name of it.
      if (name && read.say(name) === 'class') return read.ex(of);
      return read.member(of, name);
    },
    callable_reference: (node, read) => {
      const name = real(node).pop();
      const said = read.say(name);
      if (!name || said === 'class') return UNKNOWN;
      // `singleOf(::FileStore)` makes one.
      if (isCapital(said)) {
        read.use({ k: 'name', path: [said] }, 'creates', name);
        return UNKNOWN;
      }
      return read.named([said], name);
    },
    call_expression: call,
    value_argument: (node, read) => read.ex(real(node).pop()),
    annotated_lambda: (node, read) => read.ex(kid(node, /^lambda_literal$/)),
    lambda_literal: (node, read) => {
      const taken = kid(node, /^lambda_parameters$/);
      const names = real(taken).flatMap((one) => {
        const said = kid(one, TYPE);
        const name = one.type === 'variable_declaration' ? kid(one, /^identifier$/) : undefined;
        if (name) return [{ name: read.say(name), ty: said && type(said, read) }];
        // `(id, cart)` out of a map.
        return real(one).map((part) => ({ name: read.say(kid(part, /^identifier$/)) }));
      });
      const children = node.children.filter((child) => child !== taken);
      return read.closure(taken ? names : [{ name: 'it' }], { ...node, type: 'lambda_body', children });
    },
    anonymous_function: (node, read) => {
      const list = taken(node);
      return read.closure(
        (list ? params(list, read) : []).map(({ name, ty }) => ({ name, ty })),
        bodyOf(node),
      );
    },
    binary_expression: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const [a, b] = [read.ex(left), read.ex(right)];
      const isEither = left && right && read.tree.text.slice(left.end, right.start).includes('?:');
      return isEither ? (a.k === 'unknown' ? b : a) : UNKNOWN;
    },
    infix_expression: (node, read) => {
      const [a, name, b] = real(node);
      const of = read.ex(a);
      if (name && b && !/^(to|until|downTo|step|and|or|xor|shl|shr|in|is)$/.test(read.say(name)))
        read.use({ k: 'member', of, name: read.say(name) }, 'calls', name, 1);
      read.walk(b);
      return UNKNOWN;
    },
    unary_expression: (node, read) => read.ex(field(node, 'argument') ?? real(node)[0]),
    parenthesized_expression: inner,
    index_expression: (node, read) => ({ k: 'each', of: inner(node, read) }),
    as_expression: (node, read) => {
      read.walk(field(node, 'left'));
      const right = field(node, 'right');
      return typed(right && type(right, read));
    },
    is_expression: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      read.walk(left);
      const isNot = left && right && /!is/.test(read.tree.text.slice(left.end, right.start));
      if (left?.type === 'identifier' && right && !isNot) read.name(read.say(left), typed(type(right, read)));
      return UNKNOWN;
    },
    if_expression: (node, read) => {
      let gives: Ex = UNKNOWN;
      // `if (card is Gold)` counts until the end of it.
      read.within(() => {
        const cond = field(node, 'condition');
        read.walk(cond);
        for (const child of real(node)) {
          if (child === cond) continue;
          const ex = read.ex(child);
          if (gives.k === 'unknown') gives = ex;
        }
      });
      return gives;
    },
    when_expression: (node, read) => {
      read.within(() => {
        const subject = kid(node, /^when_subject$/);
        const parts = real(subject);
        const made = parts.find((child) => child.type === 'variable_declaration');
        const on = parts[parts.length - 1];
        const value = read.ex(on);
        const name = made
          ? read.say(kid(made, /^identifier$/))
          : on?.type === 'identifier'
            ? read.say(on)
            : '';
        if (made) read.name(name, value);
        for (const entry of real(node)) {
          if (entry === subject) continue;
          read.within(() => {
            for (const child of real(entry)) {
              const is = child.type === 'type_test' ? kid(child, TYPE) : undefined;
              if (is && name) read.name(name, typed(type(is, read)));
              if (!is) read.walk(child);
            }
          });
        }
      });
      return UNKNOWN;
    },
    for_statement: (node, read) => {
      const parts = real(node).filter((child) => child.type !== 'label');
      const [names, of, ...body] = parts;
      const value = read.ex(of);
      read.within(() => {
        const said = kid(names, TYPE);
        if (names?.type === 'variable_declaration')
          read.name(
            read.say(kid(names, /^identifier$/)),
            said ? typed(type(said, read)) : { k: 'each', of: value },
          );
        else for (const one of real(names)) read.name(read.say(kid(one, /^identifier$/)), UNKNOWN);
        // The last of `(id, cart)` is what a map holds.
        const last = names?.type === 'multi_variable_declaration' ? real(names).pop() : undefined;
        if (last) read.name(read.say(kid(last, /^identifier$/)), { k: 'each', of: value });
        read.walkAll(body);
      });
      return UNKNOWN;
    },
    catch_block: (node, read) => {
      read.within(() => {
        const said = kid(node, TYPE);
        read.name(read.say(kid(node, /^identifier$/)), typed(said && type(said, read)));
        read.walk(kid(node, /^block$/));
      });
      return UNKNOWN;
    },
    assignment: (node, read) => {
      const to = read.ex(field(node, 'left'));
      const is = read.ex(field(node, 'right'));
      // `button.onAdd = ::changed`
      if (to.k === 'member') read.fill(to.of, to.name, is);
      return UNKNOWN;
    },
    return_expression: (node, read) => read.ex(real(node).find((child) => child.field !== 'label')),
    labeled_expression: () => UNKNOWN,
    // `object : Listener { override fun onClick() { ... } }` is part of the code around it.
    object_literal: (node, read) => {
      for (const base of holder.bases?.(node, read) ?? []) {
        const is = type(base, read);
        if (is) read.use({ k: 'name', path: is.path }, 'creates', lastName(base));
      }
      for (const one of real(kid(node, /^class_body$/))) {
        read.within(() => {
          const list = taken(one);
          for (const { name, ty } of list ? params(list, read) : []) read.name(name, typed(ty));
          read.walk(
            one.type === 'function_declaration'
              ? bodyOf(one)
              : one.type === 'property_declaration'
                ? givenValue(one)
                : one,
          );
        });
      }
      return UNKNOWN;
    },
    enum_entry: (node, read) => {
      read.walk(kid(node, /^value_arguments$/));
      for (const one of real(kid(node, /^class_body$/))) read.within(() => read.walk(bodyOf(one)));
      return UNKNOWN;
    },
  },
  wrappers:
    list(`State MutableState StateFlow MutableStateFlow SharedFlow MutableSharedFlow LiveData MutableLiveData Lazy
    Deferred Result Provider SnapshotStateList WeakReference Optional`),
  same: list(`value filter filterNot filterNotNull sortedBy sortedByDescending sortedWith sorted reversed take takeLast drop
    dropLast takeWhile dropWhile distinct distinctBy toList toMutableList toSet toMutableSet asSequence asReversed asFlow
    asStateFlow asSharedFlow asLiveData onEach shuffled plus minus copy orEmpty await getOrThrow getOrNull stateIn shareIn
    collectAsState collectAsStateWithLifecycle observeAsState flowOn distinctUntilChanged debounce catch values onStart
    requireNotNull checkNotNull withIndex ifEmpty`),
  one: list(`first firstOrNull last lastOrNull single singleOrNull find findLast get getOrElse getValue getOrPut
    elementAt minBy maxBy minByOrNull maxByOrNull random randomOrNull removeAt removeFirst removeLast`),
  common:
    list(`add remove get set put clear contains isEmpty isNotEmpty size map mapNotNull flatMap forEach fold reduce any
    all none count sum sumOf associate associateBy groupBy joinToString toString equals hashCode compareTo invoke close
    open read write start stop run launch async collect emit update apply let also with use println print format replace
    split trim lowercase uppercase startsWith endsWith substring parse post send receive handle execute build create init
    load save delete insert onCreate onStart onResume onPause onStop onDestroy onClick onBind show hide next name id key
    text state data item index height width padding main test before after setUp tearDown exists iterator not plus minus
    times div`),
  steps,
};

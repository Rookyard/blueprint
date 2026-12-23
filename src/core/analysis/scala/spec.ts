/** What Scala looks like to the common reader. */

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
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const kid = (node: CodeNode | undefined, kind: RegExp) =>
  node?.children.find((child) => kind.test(child.type));
const typed = (type: Ty | undefined): Ex => (type ? { k: 'typed', type } : UNKNOWN);
const isCapital = (name: string) => /^\p{Lu}/u.test(name);

// Types

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'type_identifier':
    case 'identifier':
      return read.known([read.say(node)]);
    case 'stable_type_identifier':
    case 'stable_identifier':
      return read.known(
        real(node).flatMap((child) => (child.type === node.type ? pathOf(child, read) : [read.say(child)])),
      );
    case 'generic_type': {
      const base = read.type(field(node, 'type'));
      const args = real(field(node, 'type_arguments')).flatMap((child) => type(child, read) ?? []);
      return base && { ...base, args };
    }
    case 'function_type': {
      const gives = read.type(field(node, 'return_type'));
      return { path: ['fn'], calls: true, args: gives ? [gives] : [] };
    }
    case 'compound_type':
    case 'annotated_type':
    case 'lazy_parameter_type':
    case 'repeated_parameter_type':
      return real(node).flatMap((child) => type(child, read) ?? [])[0];
    default:
      return undefined;
  }
}
const pathOf = (node: CodeNode | undefined, read: Reader): string[] =>
  !node
    ? []
    : node.children.length === 0
      ? [read.say(node)]
      : real(node).flatMap((child) => pathOf(child, read));

/** `new Cart(1)`, `Cart(1)`, `List(Cart(1))`: what a value is when nobody wrote it down. */
function plainly(node: CodeNode | undefined, read: Reader): Ty | undefined {
  if (node?.type === 'instance_expression') {
    const [first] = real(node);
    return first && type(first, read);
  }
  if (node?.type !== 'call_expression') return undefined;
  const called = field(node, 'function');
  // `ListBuffer[Tin]()` says what's in it.
  const given = called?.type === 'generic_function' ? field(called, 'type_arguments') : undefined;
  const fn = given ? field(called, 'function') : called;
  const name = read.say(fn);
  if (fn?.type !== 'identifier' || !isCapital(name)) return undefined;
  if (given) return { path: [name], args: real(given).flatMap((child) => type(child, read) ?? []) };
  const inner = plainly(real(field(node, 'arguments'))[0], read);
  return { path: [name], ...(inner ? { args: [inner] } : {}) };
}

// Boxes

const head = (node: CodeNode, read: Reader) =>
  read.tree.text.slice(node.start, (field(node, 'name') ?? field(node, 'pattern'))?.start ?? node.end);
const isHidden = (node: CodeNode, read: Reader) => /\bprivate\b/.test(head(node, read));
const seen = { isHidden, isExported: (node: CodeNode, read: Reader) => !isHidden(node, read) };
const bodyOf = (node: CodeNode) => field(node, 'body');
const signature = (body: (node: CodeNode) => CodeNode | undefined) => (node: CodeNode, read: Reader) => {
  const notes = node.children.filter((child) => child.type === 'annotation');
  const [last] = notes.filter((note) => note.start < (field(node, 'name')?.start ?? 0)).slice(-1);
  return read.tree.text
    .slice(last?.end ?? node.start, body(node)?.start ?? node.end)
    .slice(0, START_OF)
    .replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, ' ')
    .replace(/\s+/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/,? ([)\]])/g, '$1')
    .replace(/\s*[={:]?\s*$/, '')
    .trim();
};
/** `def pay(amount: Int)(implicit ec: Context)`: what's given without being asked for isn't taken. */
const taken = (node: CodeNode): CodeNode | undefined => {
  const all = fields(node, 'parameters');
  const [first, last] = [all[0], all[all.length - 1]];
  if (!first || !last || all.length === 1) return first;
  return {
    type: 'parameters',
    start: first.start,
    end: last.end,
    children: all.flatMap((one) => one.children),
    parent: node,
  };
};
const callable: BoxRule = {
  kind: 'function',
  params: taken,
  ty: (node, read) => read.type(field(node, 'return_type')) ?? plainly(bodyOf(node), read),
  signature: signature(bodyOf),
  ...seen,
  isHidden: (node, read) => isHidden(node, read) || read.isInFunction,
};
const callables: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = field(node, 'name');
    if (!name) return;
    // `cart.total` runs it, although it looks like something that's kept.
    const isRead = fields(node, 'parameters').length === 0;
    read.box(node, name, 'function', isRead ? { ...callable, isRead } : callable, bodyOf(node));
  },
  { rule: callable },
);

const isKept = (node: CodeNode) => /^(val|var)_(definition|declaration)$/.test(node.type);
const inObject = (node: CodeNode) => node.parent?.parent?.type === 'object_definition';
/** `val Most = 20` in an object is for everyone. */
const isConstant = (node: CodeNode, read: Reader) => {
  const name = field(node, 'pattern');
  return inObject(node) && name?.type === 'identifier' && isCapital(read.say(name)) && !isHidden(node, read);
};
const value: BoxRule = {
  kind: 'value',
  name: (node) => field(node, 'pattern'),
  type: (node) => field(node, 'type'),
  ty: (node, read) => read.type(field(node, 'type')) ?? plainly(field(node, 'value'), read),
  signature: signature((node) => field(node, 'value')),
  ...seen,
};
const values: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = field(node, 'pattern');
    const what = field(node, 'value');
    if (read.isInFunction) {
      const is = read.ex(what);
      const said = read.type(field(node, 'type')) ?? plainly(what, read);
      if (name?.type === 'identifier') read.name(read.say(name), said ? typed(said) : is);
      else bindPattern(name, UNKNOWN, read);
      return;
    }
    const isTop = !/body$/.test(node.parent?.type ?? '');
    if (name?.type === 'identifier' && (isTop || isConstant(node, read)))
      read.box(node, name, 'value', { ...value, inside: () => read.within(() => read.walk(what)) });
    else read.within(() => read.walk(what));
  },
  { rule: value },
);

function kept(node: CodeNode, read: Reader): Array<{ name: CodeNode; ty?: Ty }> {
  const found: Array<{ name: CodeNode; ty?: Ty }> = [];
  for (const group of fields(node, 'class_parameters')) {
    for (const one of real(group)) {
      const name = field(one, 'name');
      if (name) found.push({ name, ty: read.type(field(one, 'type')) });
    }
  }
  for (const one of real(bodyOf(node))) {
    // `case Red, Green` in an enum: each of them is one.
    for (const each of one.type === 'enum_case_definitions' ? real(one) : []) {
      const name = field(each, 'name');
      if (name) found.push({ name, ty: { path: [read.say(field(node, 'name'))] } });
    }
    const name = field(one, 'pattern');
    if (!isKept(one) || name?.type !== 'identifier' || isConstant(one, read)) continue;
    found.push({ name, ty: read.type(field(one, 'type')) ?? plainly(field(one, 'value'), read) });
  }
  return found;
}
/** `object Order` beside `class Order` is the same thing to whoever uses it. */
const isBeside = (node: CodeNode, read: Reader) => {
  const name = read.say(field(node, 'name'));
  return (node.parent?.children ?? []).some(
    (one) =>
      one !== node &&
      /^(class|trait|enum)_definition$/.test(one.type) &&
      read.say(field(one, 'name')) === name,
  );
};
const holder = (kind: 'class' | 'type'): BoxRule => ({
  kind,
  bases: (node) =>
    fields(node.children.find((child) => child.type === 'extends_clause') ?? node, 'type').filter(
      (one) => one.parent !== node,
    ),
  fields: kept,
  signature: signature(bodyOf),
  ...seen,
});

function params(at: CodeNode, read: Reader): ReturnType<Spec['params']> {
  return real(at).flatMap((child) => {
    const name = field(child, 'name');
    if (child.type !== 'parameter' || !name) return [];
    const said = field(child, 'type');
    const list = child.parent && read.say(child.parent);
    return [
      {
        name: read.say(name),
        type: read.flat(said) || undefined,
        ty: read.type(said),
        at: name,
        ...(field(child, 'default_value') || /^\(\s*(implicit|using)\b/.test(list ?? '')
          ? { optional: true }
          : {}),
        ...(said?.type === 'repeated_parameter_type' ? { many: true } : {}),
      },
    ];
  });
}

// Expressions

/** Names in front of an arrow, with what they stand for. */
function bindPattern(node: CodeNode | undefined, is: Ex, read: Reader) {
  if (!node) return;
  switch (node.type) {
    case 'identifier':
      if (!isCapital(read.say(node))) read.name(read.say(node), is);
      else read.walk(node);
      return;
    case 'typed_pattern': {
      const name = field(node, 'pattern');
      if (name) read.name(read.say(name), typed(read.type(field(node, 'type'))));
      return;
    }
    case 'capture_pattern':
      bindPattern(field(node, 'name'), is, read);
      bindPattern(field(node, 'pattern'), is, read);
      return;
    case 'case_class_pattern': {
      const opened = /^(Some|Right|Success|Left|Seq|List)$/.test(read.say(field(node, 'type')));
      for (const one of fields(node, 'pattern')) bindPattern(one, opened ? is : UNKNOWN, read);
      return;
    }
    case 'tuple_pattern': {
      const parts = real(node);
      // The last of `(id, cart)` is what a map holds.
      for (const [i, one] of parts.entries()) bindPattern(one, i === parts.length - 1 ? is : UNKNOWN, read);
      return;
    }
    case 'stable_identifier':
    case 'wildcard':
      return;
    default:
      for (const child of real(node)) bindPattern(child, UNKNOWN, read);
  }
}
function arms(block: CodeNode | undefined, is: Ex, read: Reader): Ex {
  let gives: Ex = UNKNOWN;
  for (const arm of real(block)) {
    if (arm.type !== 'case_clause') continue;
    read.within(() => {
      bindPattern(field(arm, 'pattern'), is, read);
      read.walk(kid(arm, /^guard$/));
      const ex = read.ex(field(arm, 'body'));
      if (gives.k === 'unknown') gives = ex;
    });
  }
  return gives;
}
const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};
function above(node: CodeNode, read: Reader): Ex {
  let at: CodeNode | undefined = node;
  while (at && !/^(class|object|trait|enum)_definition$/.test(at.type)) at = at.parent;
  const first = field(kid(at, /^extends_clause$/), 'type');
  return typed(first && type(first, read));
}

export const spec: Spec = {
  id: 'scala',
  joiner: '.',
  hasBareMembers: true,
  hasAdded: true,
  keepsImports: true,
  hidesSpaces: true,
  hasOnlyMembers: true,
  type,
  params,
  scopes: ['block', 'indented_block'],
  skip: ['modifiers', 'annotation', 'type_arguments', 'type_parameters', 'using_directive'],
  packageOf: ({ path, all }) => {
    const parts = path ?? [];
    const cut = parts.findIndex((part, i) => i > 0 && isCapital(part));
    const from = all && cut === -1 ? parts : parts.slice(0, cut === -1 ? -1 : cut);
    const name = from.slice(0, 3).join('.');
    return name === '' || /^(scala|java)(\.|$)/.test(name) ? undefined : name;
  },
  boxes: {
    // `package com.shop` and then `package carts` is in `com.shop.carts`.
    package_clause: (node, read) => {
      const names = real(field(node, 'name')).map((child) => read.say(child));
      const body = bodyOf(node);
      if (body) read.space(names, body.children);
      else read.rest([...read.scope.path, ...names]);
    },
    class_definition: holder('class'),
    trait_definition: holder('type'),
    enum_definition: holder('type'),
    object_definition: {
      ...holder('class'),
      kind: (node, read) => (isBeside(node, read) ? 'more' : 'class'),
      on: (node, read) => (isBeside(node, read) ? { path: [read.say(field(node, 'name'))] } : undefined),
    },
    package_object: holder('class'),
    function_definition: callables,
    function_declaration: callable,
    val_definition: values,
    var_definition: values,
    val_declaration: () => {},
    var_declaration: () => {},
    type_definition: {
      kind: (node) => (/body$/.test(node.parent?.type ?? '') ? undefined : 'type'),
      type: (node) => field(node, 'type'),
      body: () => undefined,
      signature: signature(() => undefined),
      ...seen,
    },
    // What's added to a cart belongs to the cart.
    extension_definition: {
      kind: 'more',
      on: (node, read) => read.type(field(kid(field(node, 'parameters'), /^parameter$/), 'type')),
      body: (node) => {
        const own = node.children.filter(
          (child) => child.field !== 'parameters' && child.type !== 'type_parameters',
        );
        const [only] = own;
        return only && /body|block/.test(only.type) ? only : { ...node, children: own };
      },
    },
  },
  imports: {
    import_declaration: (node, read): Array<Omit<Import, 'scope'>> => {
      const path = fields(node, 'path').map((child) => read.say(child));
      const chosen = kid(node, /^namespace_selectors$/);
      const one = (child: CodeNode): Array<Omit<Import, 'scope'>> => {
        if (child.type === 'identifier') return [{ path: [...path, read.say(child)] }];
        if (/wildcard/.test(child.type)) return [{ path, all: true }];
        const [name, as] = [field(child, 'name'), field(child, 'alias')];
        return name && as?.type === 'identifier'
          ? [{ path: [...path, read.say(name)], as: read.say(as) }]
          : [];
      };
      if (path.length === 0) return [];
      if (chosen) return real(chosen).flatMap(one);
      const last = node.children.find((child) => child.field !== 'path');
      return last ? one(last) : [{ path }];
    },
  },
  generics: (node, read) => {
    const found: Record<string, Ty | undefined> = {};
    for (const one of real(kid(node, /^type_parameters$/))) {
      const name = one.type === 'identifier' ? one : field(one, 'name');
      const limit = field(kid(one, /^upper_bound$/) ?? one, 'type');
      if (name) found[read.say(name).replace(/^[+-]/, '')] = read.type(limit);
    }
    return found;
  },
  ex: {
    identifier: (node, read) => {
      const name = read.say(node);
      if (name === 'this') return typed(read.scope.on);
      return name === 'super' ? above(node, read) : read.named([name], node);
    },
    // `_.price` in `items.map(_.price)`
    wildcard: (_, read) => read.handing,
    field_expression: (node, read) => read.member(field(node, 'value'), field(node, 'field')),
    generic_function: (node, read) => read.ex(field(node, 'function')),
    call_expression: (node, read) => {
      const fn = field(node, 'function');
      const args = field(node, 'arguments');
      const name = fn?.type === 'generic_function' ? field(fn, 'function') : fn;
      const named = field(name, 'field') ?? name;
      const said = read.say(named);
      const [given] = fn?.type === 'generic_function' ? real(field(fn, 'type_arguments')) : [];
      // `Some(cart)` and `Future.successful(cart)` are still the cart.
      if (/^(Some|Option|Right|Success|successful|pure)$/.test(said) && real(args).length === 1)
        return read.ex(real(args)[0]);
      const ex = read.call(fn, args, named);
      if (given && /^(asInstanceOf|as|instanceOf|get|inject|getInstance|read|decode)$/.test(said))
        return typed(type(given, read));
      return ex;
    },
    infix_expression: (node, read) => {
      const [left, sign, right] = [field(node, 'left'), field(node, 'operator'), field(node, 'right')];
      const of = read.ex(left);
      // `cart pay 1`
      if (sign?.type === 'identifier') {
        const args = right && /^(arguments|block)$/.test(right.type) ? right : undefined;
        const ex = read.called(
          { k: 'member', of, name: read.say(sign) },
          args ?? (right && { ...node, children: [right] }),
          sign,
        );
        return ex;
      }
      read.walk(right);
      return UNKNOWN;
    },
    instance_expression: (node, read) => {
      const [first, ...rest] = real(node);
      const is = first && type(first, read);
      const body = kid(node, /^template_body$/);
      const ex = read.made(
        is,
        rest.filter((child) => child !== body),
        first ? lastName(first) : node,
      );
      // `new Listener { def onClick() = go() }` is part of the code around it.
      for (const one of real(body)) {
        read.within(() => {
          const at = taken(one);
          for (const { name, ty } of at ? params(at, read) : []) read.name(name, typed(ty));
          read.walk(
            one.type === 'function_definition' ? bodyOf(one) : isKept(one) ? field(one, 'value') : one,
          );
        });
      }
      return ex;
    },
    lambda_expression: (node, read) => {
      const at = field(node, 'parameters');
      const parts = at?.type === 'identifier' ? [at] : real(at);
      const names = parts.map((one) => ({
        name: read.say(field(one, 'name') ?? one),
        ty: read.type(field(one, 'type')),
      }));
      const body = real(node).filter((child) => child !== at);
      return read.closure(names, { ...node, type: 'lambda_body', children: body });
    },
    // `.map { case (id, cart) => ... }`
    case_block: (node, read) => arms(node, read.handing, read),
    case_clause: (node, read) => arms({ ...node, children: [node] }, read.handing, read),
    match_expression: (node, read) => arms(field(node, 'body'), read.ex(field(node, 'value')), read),
    catch_clause: (node, read) => arms(kid(node, /^case_block$/), UNKNOWN, read),
    if_expression: (node, read) => {
      read.walk(field(node, 'condition'));
      const [yes, no] = [read.ex(field(node, 'consequence')), read.ex(field(node, 'alternative'))];
      return yes.k === 'unknown' ? no : yes;
    },
    for_expression: (node, read) => {
      read.within(() => {
        for (const one of real(field(node, 'enumerators'))) {
          const [name, of, ...more] = real(one);
          if (!of) {
            read.walk(name);
            continue;
          }
          const is = read.ex(of);
          const isEach = name !== undefined && read.tree.text.slice(name.end, of.start).includes('<-');
          bindPattern(name, isEach ? { k: 'each', of: is } : is, read);
          read.walkAll(more);
        }
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    assignment_expression: (node, read) => {
      const to = read.ex(field(node, 'left'));
      const is = read.ex(field(node, 'right'));
      if (to.k === 'member') read.fill(to.of, to.name, is);
      return UNKNOWN;
    },
    ascription_expression: (node, read) => {
      const [first, said] = real(node);
      read.walk(first);
      return typed(said && type(said, read));
    },
    string: () => typed({ path: ['String'] }),
    parenthesized_expression: inner,
    postfix_expression: inner,
    prefix_expression: inner,
    return_expression: inner,
  },
  wrappers: list(
    'Option Some Future Try Either IO Task Ref Promise AtomicReference EitherT OptionT Resource Kleisli F',
  ),
  same: list(`filter filterNot withFilter sortBy sortWith sorted reverse take takeRight drop dropRight takeWhile dropWhile
    distinct distinctBy toList toSeq toVector toSet toArray toIndexedSeq iterator view getOrElse orElse get values
    withTimeout recover recoverWith concat prepended appended updated tap copy flatten toOption toRight`),
  one: list('head headOption last lastOption find minBy maxBy min max reduce apply'),
  common:
    list(`apply unapply add remove get put clear contains isEmpty nonEmpty isDefined size length map flatMap foreach
    code html fold foldLeft foldRight reduce exists forall count sum mkString toString equals hashCode compare collect groupBy zip
    zipWithIndex append update insert delete find create run start stop close open read write send receive ask tell parse
    format print println split trim replace startsWith endsWith name id value key data state execute handle build init load
    save index show log info warn error debug pure unit liftA traverse sequence attempt void as main test should in must
    when describe it before after`),
  steps,
};

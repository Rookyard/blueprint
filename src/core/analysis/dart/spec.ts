/** What Dart looks like to the common reader, after `ready` and `shape` had it. Flutter's widgets are components. */
import {
  type BoxRule,
  type CommonSteps,
  type Ex,
  type Import,
  NOTHING,
  type Reader,
  type Spec,
  type Ty,
  UNKNOWN,
} from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';
import { libraryOf, locate, wholeOf } from './libraries';
import { widgetTag } from './widgets';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const TYPE = /^(type_identifier|scoped_type_identifier|generic_type|function_type|void_type|record_type)$/;
const isName = (text: string) => /^_*\p{Lu}/u.test(text);

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'type_identifier':
    case 'scoped_type_identifier': {
      const path = read.pathIn(read.say(node));
      return path && read.known(path);
    }
    case 'generic_type': {
      const base = read.type(field(node, 'type'));
      const args = real(node.children.find((child) => child.type === 'type_arguments'));
      return base && { ...base, args: args.flatMap((child) => read.type(child) ?? []) };
    }
    case 'function_type': {
      const gives =
        node.children[0] && TYPE.test(node.children[0].type) ? read.type(node.children[0]) : undefined;
      return { path: ['Function'], calls: true, args: gives ? [gives] : [] };
    }
    default:
      return undefined;
  }
}

/** `Cart()` and `Cart.empty()` say themselves what they give. */
function madeBy(value: CodeNode | undefined, read: Reader): Ty | undefined {
  if (value?.type === 'object_creation_expression') return read.type(field(value, 'type'));
  if (value?.type === 'list_literal') {
    const of = value.children.find((child) => child.type === 'type_arguments');
    const inner = of && real(of).flatMap((child) => read.type(child) ?? []);
    return inner && { path: ['List'], args: inner };
  }
  if (value?.type !== 'call_expression') return undefined;
  const path = read.pathIn(read.say(field(value, 'function')));
  const at = path?.findIndex(isName) ?? -1;
  if (!path || at < 0 || at > 1) return undefined;
  const args = real(field(value, 'type_arguments')).flatMap((child) => read.type(child) ?? []);
  // `Cart.of(context)` may give anything.
  return path.length - at <= 1 ? { path, ...(args.length > 0 ? { args } : {}) } : undefined;
}

const declared = (node: CodeNode | undefined) =>
  real(node).filter((child) => child.type === 'variable_declaration');
const superNodes = (node: CodeNode): CodeNode[] => {
  const mixed = node.children.find((child) => child.type === 'mixin_application_class');
  const of = (at: CodeNode | undefined): CodeNode[] =>
    real(at).flatMap((child) =>
      TYPE.test(child.type)
        ? [child]
        : /^(mixins|mixin_application|interfaces)$/.test(child.type)
          ? of(child)
          : [],
    );
  return mixed ? of(mixed) : [...of(field(node, 'superclass')), ...of(field(node, 'interfaces'))];
};
const buildOf = (node: CodeNode, read: Reader) =>
  real(field(node, 'body')).filter(
    (child) => child.type === 'function_declaration' && read.say(field(child, 'name')) === 'build',
  );
/** Made to be seen: it says it's a widget, or it builds one. */
const isWidget = (node: CodeNode, read: Reader): boolean =>
  /^(extends|with)\s+(\w+\.)?\w*Widget\b|^extends\s+GetView\b/.test(read.say(field(node, 'superclass'))) ||
  buildOf(node, read).some((build) => /^\(\s*BuildContext\b/.test(read.say(field(build, 'parameters'))));

const hidden = (node: CodeNode, read: Reader): boolean =>
  read.say(field(node, 'name')).startsWith('_') &&
  !read.module.imports.some((item) => /^part/.test(item.as ?? ''));
const shownName = (node: CodeNode, read: Reader) => !read.say(field(node, 'name')).startsWith('_');

const typeRule: BoxRule = {
  kind: 'class',
  name: (node) =>
    field(node, 'name') ??
    firstName(node.children.find((child) => child.type === 'mixin_application_class') ?? node),
  body: (node) => field(node, 'body') ?? node.children.find((child) => child.type === 'class_body'),
  bases: superNodes,
  fields: (node, read) =>
    declared(field(node, 'body') ?? node.children.find((child) => child.type === 'class_body')).flatMap(
      (line) => {
        const written = field(line, 'type');
        return line.children
          .filter((child) => child.type === 'variable_declarator')
          .flatMap((one) => {
            const name = field(one, 'name');
            const ty = written ? read.type(written) : madeBy(field(one, 'value'), read);
            return name ? [{ name, ty }] : [];
          });
      },
    ),
  isHidden: hidden,
  isExported: shownName,
  isShown: isWidget,
  shows: (node, read) => field(buildOf(node, read)[0], 'body'),
};
const firstName = (node: CodeNode) => node.children.find((child) => child.type === 'identifier');

const functionRule: BoxRule = {
  kind: 'function',
  isHidden: hidden,
  isExported: shownName,
  isAsync: (node, read) =>
    /\)\s*(async|sync)\b/.test(
      `${read.tree.text.slice(node.start, field(node, 'body')?.start ?? node.end)} `,
    ),
};
/** Without a body it only fills in fields, and there's nothing in it to look at. */
const constructorRule: BoxRule = {
  ...functionRule,
  kind: 'function',
  body: (node) => {
    const body = field(node, 'body');
    const inits = node.children.find((child) => child.type === 'initializers');
    return body && inits
      ? { ...body, start: inits.start, children: [inits, ...body.children] }
      : (body ?? inits);
  },
};

/** The receiver of `..add(tea)`, from the outside in. */
const cascades: Ex[] = [];
const said: Say[] = [];

const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node).filter((child) => !/_operator$|_builtin$/.test(child.type));
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};
/** `Cart.of`, `money.Cart`: names that lead to one, not what a value holds. */
function pathOf(node: CodeNode, read: Reader): string[] | undefined {
  const path = /^[\w$.\s]+$/.test(read.say(node)) ? read.pathIn(read.say(node)) : undefined;
  const [first = ''] = path ?? [];
  if (!path || path.length < 2) return undefined;
  return isName(first) || read.module.imports.some((item) => item.as === first && !item.isQuiet)
    ? path
    : undefined;
}
const lookedUp =
  /^(read|watch|select|of|get|find|put|resolve|maybeOf|maybeRead|dependOnInheritedWidgetOfExactType)$/;

export const spec: Spec = {
  id: 'dart',
  joiner: '.',
  self: ['this', 'widget'],
  hasBareMembers: true,
  isExact: true,
  before: ['marker_annotation', 'annotation'],
  skip: ['marker_annotation', 'type_arguments', 'type_parameters', 'label', 'library_name'],
  scopes: ['block', 'for_statement', 'for_element', 'switch_case', 'catch_block'],
  type,
  spaceOf: libraryOf,
  locate,
  borrows: wholeOf,
  packageOf: ({ file = '' }) => /^package:([^/]+)\//.exec(file)?.[1],
  boxes: {
    class_definition: typeRule,
    mixin_declaration: {
      ...typeRule,
      name: firstName,
      body: (node) => node.children.find((child) => child.type === 'class_body'),
      bases: (node) =>
        node.children.flatMap((child) =>
          TYPE.test(child.type) ? [child] : child.type === 'interfaces' ? real(child) : [],
        ),
      isHidden: undefined,
      isExported: (node, read) => !read.say(firstName(node)).startsWith('_'),
      isShown: undefined,
      shows: undefined,
    },
    enum_declaration: { ...typeRule, kind: 'type', isShown: undefined, shows: undefined },
    extension_declaration: {
      kind: 'more',
      on: (node, read) => {
        const of = field(node, 'class');
        return of ? read.type(of) : { path: [read.say(field(node, 'name'))] };
      },
    },
    type_alias: {
      kind: 'type',
      name: (node) => real(node).find((child) => /identifier$/.test(child.type)),
      type: (node) =>
        real(node)
          .filter((child) => child !== real(node)[0] && TYPE.test(child.type))
          .pop(),
      isExported: (node, read) => !/typedef\s+_/.test(read.say(node)),
    },
    function_declaration: Object.assign(
      (node: CodeNode, read: Reader) => {
        const name = field(node, 'name');
        const said = read.say(name);
        const body = field(node, 'body');
        const around = node.parent?.parent;
        if (!name) return;
        // What a widget shows belongs to the widget itself.
        if (said === 'build' && body && around?.type === 'class_definition' && isWidget(around, read)) {
          read.own(node, said);
          return;
        }
        // It only names the state, which is part of the widget already.
        if (said === 'createState' && body?.type !== 'block' && around && isWidget(around, read)) return;
        read.box(node, name, 'function', functionRule, body);
      },
      { rule: functionRule },
    ),
    getter_declaration: { ...functionRule, isRead: () => true },
    // Read under the one name and set under the other: `count=`.
    setter_declaration: Object.assign(
      (node: CodeNode, read: Reader) => {
        const name = field(node, 'name');
        const at = read.module.decls.length;
        if (name) read.box(node, name, 'function', functionRule, field(node, 'body'));
        const decl = read.module.decls[at];
        if (decl) decl.name += '=';
      },
      { rule: functionRule },
    ),
    constructor_declaration: Object.assign(
      (node: CodeNode, read: Reader) => {
        const name = field(node, 'name');
        const body = field(node, 'body');
        const code = constructorRule.body?.(node, read);
        if (name && code) read.box(node, name, 'function', constructorRule, code);
        else if (code)
          read.own(
            {
              ...node,
              children: [...node.children.filter((child) => child !== body), { ...code, field: 'body' }],
            },
            'new',
          );
      },
      { rule: constructorRule },
    ),
    // At the top of a file, others may use it. In a class it's one of the fields.
    variable_declaration: Object.assign(
      (node: CodeNode, read: Reader) => {
        const written = field(node, 'type');
        const ty = written && read.type(written);
        for (const one of node.children.filter((child) => child.type === 'variable_declarator')) {
          const name = field(one, 'name');
          const value = field(one, 'value');
          if (!name) continue;
          if (node.parent?.type === 'program') {
            const alone = {
              ...node,
              start:
                node.children.filter((c) => c.type === 'variable_declarator').length > 1
                  ? one.start
                  : node.start,
              end: one.end,
            };
            read.box({ ...alone, children: value ? [value] : [] }, name, 'value', {
              kind: 'value',
              ty: () => ty ?? madeBy(value, read),
              isHidden: () => read.say(name).startsWith('_'),
              isExported: () => !read.say(name).startsWith('_'),
            });
            continue;
          }
          const comes = read.ex(value);
          if (read.isInFunction) read.name(read.say(name), ty ? { k: 'typed', type: ty } : comes);
        }
      },
      {
        rule: {
          kind: 'value' as const,
          name: (node: CodeNode) =>
            field(
              node.children.find((child) => child.type === 'variable_declarator'),
              'name',
            ),
        },
      },
    ),
  },
  imports: {
    import_or_export: (node, read) => {
      const text = read.say(node);
      const file = /['"]([^'"]+)['"]/.exec(text)?.[1];
      if (!file) return [];
      const isPublic = text.startsWith('export');
      const rest = text.slice(text.indexOf(file) + file.length);
      const as = /\bas\s+([\w$]+)/.exec(rest)?.[1];
      const base: Omit<Import, 'scope'> = { file, isSystem: file.startsWith('dart:') };
      return [{ ...base, ...(as ? { as } : { all: true }), ...(isPublic ? { isPublic } : {}) }];
    },
    part_directive: (node, read) => {
      const file = /['"]([^'"]+)['"]/.exec(read.say(node))?.[1];
      return file ? [{ file, as: 'part', all: true }] : [];
    },
    part_of_directive: (node, read) => {
      const file = /['"]([^'"]+)['"]/.exec(read.say(node))?.[1];
      return [{ file: file ?? 'dart:part', as: 'part of', isQuiet: true }];
    },
  },
  params: (at, read) => {
    const found: ReturnType<Spec['params']> = [];
    const add = (nodes: CodeNode[], isOptional: boolean) => {
      for (const child of nodes) {
        if (child.type === 'optional_formal_parameters') add(child.children, true);
        if (child.type !== 'formal_parameter') continue;
        const own = child.children.find((one) =>
          /^(constructor_param|super_formal_parameter)$/.test(one.type),
        );
        const names = (own ?? child).children.filter((one) => one.type === 'identifier');
        const name = field(child, 'name') ?? names[names.length - 1];
        const written =
          child.children.find((one) => TYPE.test(one.type)) ??
          own?.children.find((one) => TYPE.test(one.type));
        const lead = read.tree.text.slice(Math.max(0, child.start - 12), child.start);
        if (!name) continue;
        const ty = written && read.type(written);
        const optional = isOptional && !/\brequired\s+$/.test(lead);
        found.push({ name: read.say(name), type: written && read.flat(written), ty, optional });
      }
    };
    add(real(at), false);
    return found;
  },
  generics: (node, read) => {
    const found: Record<string, Ty | undefined> = {};
    for (const child of real(node.children.find((one) => one.type === 'type_parameters'))) {
      const name = child.children[0];
      if (name)
        found[read.say(name)] = read.type(
          child.children.find((one) => one.type === 'type_bound')?.children[0],
        );
    }
    return found;
  },
  ex: {
    identifier: (node, read) => read.named([read.say(node)], node),
    this: (node, read) => read.named(['this'], node),
    super: () => UNKNOWN,
    shorthand: () => UNKNOWN,
    cascade_target: () => cascades[cascades.length - 1] ?? UNKNOWN,
    member_expression: (node, read) => {
      const path = pathOf(node, read);
      const property = field(node, 'property');
      return path ? read.named(path, property ?? node) : read.member(field(node, 'object'), property);
    },
    index_expression: (node, read) => {
      const of = read.ex(field(node, 'object'));
      read.walk(field(node, 'index'));
      return { k: 'each', of };
    },
    call_expression: (node, read) => {
      const fn = field(node, 'function');
      const args = field(node, 'arguments');
      const name = fn?.type === 'member_expression' ? field(fn, 'property') : fn;
      const ex = read.call(fn, args, name);
      // `context.read<Cart>()` and `Provider.of<Cart>(context)` give what they're asked for.
      const [asked] = real(field(node, 'type_arguments')).flatMap((child) => read.type(child) ?? []);
      return asked && lookedUp.test(read.say(name)) ? { k: 'typed', type: asked } : ex;
    },
    object_creation_expression: (node, read) => {
      const [made, name] = [field(node, 'type'), field(node, 'name')];
      const ty = made && read.type(made);
      if (!ty || !made) return UNKNOWN;
      if (name)
        return read.called({ k: 'name', path: [...ty.path, read.say(name)] }, field(node, 'arguments'), name);
      return read.made(
        ty,
        real(field(node, 'arguments')),
        made.type === 'generic_type' ? (field(made, 'type') ?? made) : made,
      );
    },
    named_argument: (node, read) => read.ex(field(node, 'value')),
    cascade_expression: (node, read) => {
      const of = read.ex(field(node, 'object'));
      cascades.push(of);
      for (const child of real(node)) if (child.field !== 'object') read.walk(child);
      cascades.pop();
      return of;
    },
    function_expression: (node, read) => {
      const params = field(node, 'parameters');
      const names = (params ? read.spec.params(params, read) : []).map(({ name, ty }) => ({ name, ty }));
      return read.closure(names, field(node, 'body'));
    },
    for_statement: loop,
    for_element: loop,
    switch_expression: (node, read) => {
      read.walk(field(node, 'value'));
      for (const one of real(field(node, 'body')))
        read.within(() => {
          const names = field(one, 'parameters');
          for (const { name, ty } of names ? read.spec.params(names, read) : [])
            read.name(name, ty ? { k: 'typed', type: ty } : UNKNOWN);
          read.walk(field(one, 'body'));
        });
      return UNKNOWN;
    },
    catch_block: (node, read) => {
      read.within(() => {
        const ty = read.type(field(node, 'type'));
        const [error, ...rest] = fields(node, 'name');
        if (error) read.name(read.say(error), ty ? { k: 'typed', type: ty } : UNKNOWN);
        for (const name of rest) read.name(read.say(name), UNKNOWN);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    type_cast_expression: (node, read) => {
      read.walk(node.children[0]);
      const ty = read.type(node.children[1]?.children.find((child) => TYPE.test(child.type)));
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    type_test_expression: (node, read) => {
      read.walk(node.children[0]);
      return UNKNOWN;
    },
    conditional_expression: (node, read) => {
      const [when, yes, no] = real(node);
      read.walk(when);
      const is = read.ex(yes);
      const other = read.ex(no);
      return is.k === 'unknown' ? other : is;
    },
    assignment_expression: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const isSet = left && right && read.tree.text.slice(left.end, right.start).trim() === '=';
      if (isSet && left.type === 'member_expression') {
        const name = field(left, 'property');
        const of = read.ex(field(left, 'object'));
        if (name && of.k !== 'unknown')
          read.use({ k: 'member', of, name: `${read.say(name)}=` }, 'uses', name);
      } else {
        if (isSet && left.type === 'identifier' && read.scope.on)
          read.use({ k: 'name', path: [`${read.say(left)}=`] }, 'uses', left);
        read.walk(left);
      }
      return read.ex(right);
    },
    initializer_list_entry: (node, read) => {
      const [only] = real(node);
      read.walkAll(
        only?.type === 'field_initializer'
          ? only.children.slice(only.children[0]?.type === 'this' ? 2 : 1)
          : real(node),
      );
      return UNKNOWN;
    },
    parenthesized_expression: inner,
    await_expression: inner,
    throw_expression: inner,
    template_substitution: inner,
    pattern: () => UNKNOWN,
  },
  wrappers: list('Future FutureOr Rx Rxn ValueNotifier AsyncValue AsyncSnapshot'),
  same: list(`where toList toSet skip take reversed followedBy whereType cast expand sorted sublist then catchError whenComplete
    timeout asStream value data requireValue values obs state asBroadcastStream distinct listen forEach`),
  one: list(
    'first last single firstOrNull lastOrNull singleOrNull firstWhere lastWhere elementAt removeAt removeLast firstWhereOrNull',
  ),
  common:
    list(`add addAll remove removeWhere clear contains containsKey map where fold reduce join split trim replaceAll substring
    toString toList toSet any every sort insert length isEmpty isNotEmpty first last call build dispose initState close cancel
    listen then catchError push pop of read watch get set put post delete update save load fetch open run start stop init copyWith
    toJson fromJson toMap fromMap value values key keys entries format parse compareTo hashCode send complete done emit on
    noSuchMethod exists path data name type id index size state execute request response show hide next previous reset refresh find create test group expect setUp tearDown`),
  steps: {
    givesLast: true,
    step,
    say,
    known: (name) => {
      if (name === 'setState') return undefined;
      if (/^(print|debugPrint|log)$/.test(name)) return { t: 'phrase', words: 'Print a message' };
      if (name === 'notifyListeners') return { t: 'phrase', words: 'Tell who listens' };
      return undefined;
    },
  },
};

function loop(node: CodeNode, read: Reader): Ex {
  read.within(() => {
    const [left, right] = [field(node, 'left'), field(node, 'right')];
    if (left && right) read.name(read.say(left), { k: 'each', of: read.ex(right) });
    const start = field(node, 'initializer');
    const name = start && field(start, 'name');
    if (name) read.name(read.say(name), read.ex(field(start, 'value')));
    read.walk(field(node, 'condition'));
    read.walk(field(node, 'update'));
    read.walk(field(node, 'body'));
  });
  return UNKNOWN;
}

function step(node: CodeNode, steps: CommonSteps): Step[] | undefined {
  const base = steps.base(node);
  switch (node.type) {
    case 'variable_declaration':
      return node.children
        .filter((child) => child.type === 'variable_declarator')
        .flatMap((one): Step[] => {
          const value = field(one, 'value');
          const names = [steps.code(field(one, 'name'))];
          return [{ ...base, s: 'make', names, from: value && steps.say(value), taken: false }];
        });
    case 'call_expression': {
      const fn = steps.code(field(node, 'function'));
      const [only] = real(field(node, 'arguments'));
      // What's inside is what happens.
      if (
        /^(setState|emit\.forEach|WidgetsBinding\.instance\.addPostFrameCallback)$/.test(fn) &&
        only?.type === 'function_expression'
      )
        return steps.body(field(only, 'body'));
      return undefined;
    }
    case 'cascade_expression': {
      const of = field(node, 'object');
      said.push(of ? steps.say(of) : NOTHING);
      const all = real(node).flatMap((child) => (child === of ? [] : steps.own(child)));
      said.pop();
      return of && /call|creation/.test(of.type) ? [...steps.does(of), ...all] : all;
    }
    case 'throw_expression':
      return [{ ...base, s: 'throw', what: node.children[0] && steps.say(node.children[0]) }];
    case 'return_statement': {
      const value = real(node)[0];
      if (value?.type === 'switch_expression') return steps.own(value);
      const tag = value && widgetTag(value, steps);
      return tag ? [{ ...base, s: 'return', what: { t: 'markup', root: tag } }] : undefined;
    }
    case 'assert_statement':
      return [];
    case 'yield_statement':
    case 'yield_each_statement':
      return steps.does(node, {
        t: 'call',
        fn: { t: 'name', name: 'send' },
        args: real(node).map((child) => steps.say(child)),
      });
    case 'switch_expression': {
      const made = steps.switch(node);
      if (made.s === 'switch')
        for (const one of made.cases)
          one.body = one.body.map((each) => (each.s === 'do' ? { ...each, s: 'return', brief: true } : each));
      return [made];
    }
    default: {
      const tag = widgetTag(node, steps);
      return tag ? [{ ...base, s: 'do', what: { t: 'markup', root: tag } }] : undefined;
    }
  }
}
function say(node: CodeNode, steps: CommonSteps): Say | undefined {
  switch (node.type) {
    case 'cascade_target':
      return said[said.length - 1] ?? NOTHING;
    case 'cascade_expression': {
      const of = field(node, 'object');
      return of && steps.say(of);
    }
    // `Kind.green` in front of `=>`, and `Loose(:final name)`, which is about the kind of thing.
    case 'pattern': {
      const code = steps.code(node).replace(/\s+when\s.*$/s, '');
      if (/^(['"]).*\1$/s.test(code)) return { t: 'text', value: code.slice(1, -1) };
      const name = /^\.?((?:[\w$]+\.)*[\w$]+)/.exec(code)?.[1];
      return name ? { t: 'name', name: name.split('.').pop() ?? name } : undefined;
    }
    case 'named_argument': {
      const value = field(node, 'value');
      return value && steps.say(value);
    }
    case 'type_cast_expression':
      return node.children[0] && steps.say(node.children[0]);
    case 'type_test_expression': {
      const [of, test] = node.children;
      const kind = test?.children.find((child) => TYPE.test(child.type));
      if (!of || !kind) return undefined;
      return {
        t: 'type',
        of: steps.say(of),
        name: steps.code(kind),
        ...(/is!/.test(steps.code(test)) ? { not: true } : {}),
      };
    }
    case 'call_expression': {
      const fn = field(node, 'function');
      const args = real(field(node, 'arguments'));
      const name = steps.code(fn);
      const [head = '', ...rest] = name.split('.');
      if (isName(head) && rest.length < 2 && /^[\w$.]+$/.test(name))
        return {
          t: 'call',
          fn: { t: 'name', name: head },
          args: args.map((arg) => steps.say(arg)),
          made: true,
        };
      if (fn?.type === 'member_expression') {
        const of = field(fn, 'object');
        if (of && /^(toList|toSet|cast)$/.test(steps.code(field(fn, 'property')))) return steps.say(of);
      }
      return undefined;
    }
    case 'member_expression': {
      const of = field(node, 'object');
      const name = steps.code(field(node, 'property'));
      if (!of) return undefined;
      if (of.type === 'super') return { t: 'name', name };
      if (name === 'isEmpty' || name === 'isNotEmpty')
        return {
          t: 'pair',
          op: name === 'isEmpty' ? '==' : '!=',
          a: { t: 'member', of: steps.say(of), name: 'length' },
          b: { t: 'number', value: '0' },
        };
      return undefined;
    }
    case 'set_or_map_literal': {
      const keys = real(node)
        .filter((child) => child.type === 'pair')
        .map((child) => steps.code(field(child, 'key')).replace(/^['"]|['"]$/g, ''));
      return keys.length > 0 || real(node).length === 0
        ? { t: 'object', keys }
        : { t: 'list', items: real(node).map((child) => steps.say(child)) };
    }
    default:
      return undefined;
  }
}

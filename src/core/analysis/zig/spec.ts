/** What Zig looks like to the common reader, after `shape` had it. */
import {
  type BoxRule,
  type CommonSteps,
  type Ex,
  NOTHING,
  type Reader,
  type Spec,
  type Ty,
  UNKNOWN,
} from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field } from '../tree';
import { absolute, homeOf, plainFile } from './files';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const lead = (node: CodeNode, read: Reader) => read.tree.text.slice(node.start, node.start + 60);
const isPublic = (node: CodeNode, read: Reader) => /^(pub|export)\b/.test(lead(node, read));

/** `a.b.c`, where it may start with `@import("b.zig")`. */
function pathOf(
  node: CodeNode | undefined,
  say: (node: CodeNode | undefined) => string,
): string[] | undefined {
  if (!node) return undefined;
  if (node.type === 'identifier') return [say(node)];
  if (node.type === 'field_expression') {
    const path = field(node, 'object') && pathOf(field(node, 'object'), say);
    return path && [...path, say(field(node, 'property'))];
  }
  const file = /^@import\(\s*"([^"]+)"\s*\)$/.exec(node.type === 'builtin_function' ? say(node) : '')?.[1];
  return file ? [`@${file}`] : undefined;
}
const saying = (read: Reader) => (node: CodeNode | undefined) => read.say(node);

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'identifier':
    case 'field_expression': {
      const path = pathOf(node, saying(read));
      return path && read.known(path);
    }
    case 'builtin_function':
      return read.say(node) === '@This()'
        ? (read.scope.on ?? { path: ['@this'] })
        : pathOf(node, saying(read)) && { path: pathOf(node, saying(read)) ?? [] };
    case 'call_expression': {
      const path = pathOf(field(node, 'function'), saying(read));
      const args = real(field(node, 'arguments')).flatMap((child) => read.type(child) ?? []);
      return path && { path, args };
    }
    case 'slice_type':
    case 'array_type': {
      const inner = read.type(real(node).pop());
      return { path: ['[]'], args: inner ? [inner] : [] };
    }
    case 'pointer_type':
    case 'nullable_type':
      return read.type(real(node).pop());
    case 'error_union_type':
      return read.type(field(node, 'ok') ?? real(node).pop());
    case 'function_type':
    case 'function_signature': {
      const gives = read.type(field(node, 'type') ?? field(node, 'return_type'));
      return { path: ['fn'], calls: true, args: gives ? [gives] : [] };
    }
    default:
      return undefined;
  }
}

const isImport = (value: CodeNode | undefined, read: Reader) =>
  pathOf(value, saying(read))?.[0]?.startsWith('@') === true;
/** A file that is a type, and calls itself `Self`, is called what the file is called. */
const nameOfType = (node: CodeNode, read: Reader) =>
  node.parent === read.tree.root &&
  node.start === 0 &&
  node.end === read.tree.text.length &&
  read.say(field(node, 'name')) === 'Self'
    ? plainFile(read.path)
    : undefined;
const typeRule: BoxRule = {
  kind: (node) => (/^(enum|error_set)_/.test(field(node, 'body')?.type ?? '') ? 'type' : 'class'),
  called: nameOfType,
  isExported: isPublic,
  fields: (node) =>
    real(field(node, 'body')).flatMap((child) => {
      const name = child.type === 'container_field' ? field(child, 'name') : undefined;
      return name ? [{ name, type: field(child, 'type') }] : [];
    }),
  signature: (node, read) => {
    const body = field(node, 'body');
    const isWhole = node.start === 0 && node.end === read.tree.text.length;
    return isWhole
      ? `const ${read.say(field(node, 'name'))} = @This()`
      : `${read.tree.text.slice(node.start, body?.start ?? node.end)}${/^\w+(\([^)]*\))?/.exec(read.say(body))?.[0] ?? ''}`
          .replace(/\s+/g, ' ')
          .replace(/\{ return /, '');
  },
};
const functionRule: BoxRule = {
  kind: 'function',
  // `fn @"text/open"()`
  called: (node, read) => /^@"(.+)"$/.exec(read.say(field(node, 'name')))?.[1],
  isExported: isPublic,
  returns: (node) => field(node, 'type'),
};

/** `if (next) |n|`, `for (teas) |tea, i|`. */
function given(payload: CodeNode | undefined, is: Ex, read: Reader) {
  const [first, ...rest] = real(payload);
  if (first) read.name(read.say(first).replace(/^\*/, ''), is);
  for (const name of rest) read.name(read.say(name), UNKNOWN);
}
const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};

export const spec: Spec = {
  id: 'zig',
  joiner: '.',
  self: ['self'],
  selfType: 'Self',
  hasBareMembers: true,
  isExact: true,
  hasOnlyMembers: true,
  skip: ['payload', 'block_label', 'break_label', 'error_type', 'multiline_string'],
  scopes: ['block', 'test_declaration'],
  type,
  spaceOf: homeOf,
  absolute,
  packageOf: ({ path = [] }) => {
    const [first = ''] = path;
    return first.startsWith('@') &&
      !/^@(std|builtin|build_options|root)$/.test(first) &&
      !first.endsWith('.zig')
      ? first.slice(1)
      : undefined;
  },
  boxes: {
    type_declaration: Object.assign(
      (node: CodeNode, read: Reader) => {
        const name = field(node, 'name');
        const kind = typeof typeRule.kind === 'function' ? typeRule.kind(node, read) : undefined;
        if (!name || (kind !== 'class' && kind !== 'type')) return;
        if (read.isInFunction) read.name(read.say(name), UNKNOWN);
        // Others get to a file that is a type by its place, and not by its name.
        if (node.parent === read.tree.root && node.start === 0 && node.end === read.tree.text.length)
          read.module.decls.push({
            name: '@file',
            kind: 'type',
            scope: read.scope,
            isAlias: true,
            gives: { path: [nameOfType(node, read) ?? read.say(name)] },
          });
        read.box(node, name, kind, typeRule, field(node, 'body'));
      },
      { rule: typeRule },
    ),
    function_declaration: functionRule,
    constant_declaration: Object.assign(
      (node: CodeNode, read: Reader) => {
        const [name, value, written] = [field(node, 'name'), field(node, 'value'), field(node, 'type')];
        if (!name) return;
        const said = read.say(name);
        const path = pathOf(value, saying(read));
        if (read.isInFunction) {
          const ty = written && read.type(written);
          const comes = isImport(value, read) && path ? UNKNOWN : read.ex(value);
          read.name(said, ty ? { k: 'typed', type: ty } : comes);
          if (isImport(value, read) && path) read.module.imports.push({ path, as: said, scope: read.scope });
          return;
        }
        // `const Me = @This();`
        if (read.say(value) === '@This()') {
          if (read.scope.on) read.announce(name, 'type', { isAlias: true, gives: read.scope.on });
          return;
        }
        // Another name for something that's somewhere else.
        if (path && path.length > 0 && (path.length > 1 || isImport(value, read) || /^\p{Lu}/u.test(said))) {
          read.module.imports.push({ path, as: said, scope: read.scope });
          return;
        }
        read.box(node, name, 'value', {
          kind: 'value',
          isExported: isPublic,
          ty: () => (written ? read.type(written) : madeBy(value, read)),
        });
      },
      { rule: { kind: 'value' as const } },
    ),
  },
  params: (at, read) =>
    real(at).flatMap((child, index) => {
      const name = field(child, 'name');
      if (index === 0 && read.say(name) === 'self') return [];
      const written = field(child, 'type');
      return child.type === 'parameter' && name
        ? [{ name: read.say(name), type: read.flat(written) || undefined, ty: written && read.type(written) }]
        : [];
    }),
  ex: {
    identifier: (node, read) => read.named([read.say(node)], node),
    field_expression: (node, read) => {
      const path = pathOf(node, saying(read));
      const property = field(node, 'property');
      // `.green` is one of a type that isn't said here.
      if (!field(node, 'object')) return UNKNOWN;
      return path ? read.named(path, property ?? node) : read.member(field(node, 'object'), property);
    },
    call_expression: (node, read) => {
      const fn = field(node, 'function');
      return read.call(
        fn,
        field(node, 'arguments'),
        fn?.type === 'field_expression' ? field(fn, 'property') : fn,
      );
    },
    builtin_function: (node, read) => {
      const args = field(node, 'arguments');
      read.walk(args);
      return read.say(node) === '@This()' && read.scope.on ? { k: 'typed', type: read.scope.on } : UNKNOWN;
    },
    object_creation_expression: (node, read) => {
      const made = field(node, 'type');
      return read.made(
        made && read.type(made),
        real(field(node, 'arguments')),
        made?.type === 'field_expression' ? (field(made, 'property') ?? made) : (made ?? node),
      );
    },
    assignment_expression: (node, read) => {
      const left = field(node, 'left');
      // `.teas = all` in something that's being made only fills it in.
      if (!(left?.type === 'field_expression' && !field(left, 'object'))) read.walk(left);
      return read.ex(field(node, 'right'));
    },
    index_expression: (node, read) => {
      const of = read.ex(field(node, 'object'));
      read.walk(field(node, 'index'));
      return { k: 'each', of };
    },
    if_statement: (node, read) => {
      const is = read.ex(field(node, 'condition'));
      let value: Ex = UNKNOWN;
      read.within(() => {
        given(field(node, 'payload'), is, read);
        value = read.ex(field(node, 'consequence'));
      });
      read.within(() => {
        given(field(node, 'error'), UNKNOWN, read);
        const other = read.ex(field(node, 'alternative'));
        if (value.k === 'unknown') value = other;
      });
      return value;
    },
    while_statement: (node, read) => {
      const is = read.ex(field(node, 'condition'));
      read.within(() => {
        given(field(node, 'payload'), is, read);
        read.walk(field(node, 'update'));
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    for_statement: (node, read) => {
      const is = read.ex(field(node, 'right'));
      read.walkAll(node.children.filter((child) => !child.field));
      read.within(() => {
        given(field(node, 'left'), { k: 'each', of: is }, read);
        read.walk(field(node, 'body'));
      });
      read.walk(field(node, 'alternative'));
      return UNKNOWN;
    },
    switch_expression: (node, read) => {
      read.walk(field(node, 'value'));
      let value: Ex = UNKNOWN;
      for (const one of real(field(node, 'body')))
        read.within(() => {
          given(field(one, 'payload'), UNKNOWN, read);
          const is = read.ex(field(one, 'body'));
          if (value.k === 'unknown') value = is;
        });
      return value;
    },
    catch_expression: (node, read) => {
      const [first, ...rest] = real(node).filter((child) => child.type !== 'payload');
      const is = read.ex(first);
      read.within(() => {
        given(
          node.children.find((child) => child.type === 'payload'),
          UNKNOWN,
          read,
        );
        read.walkAll(rest);
      });
      return is;
    },
    // `maybe orelse other`
    binary_expression: inner,
    try_expression: inner,
    unary_expression: inner,
    dereference_expression: inner,
    parenthesized_expression: inner,
    comptime_expression: inner,
    nullable_expression: inner,
    unused: inner,
  },
  same: list('items slice toOwnedSlice allocatedSlice values keys unmanaged iterator dupe clone'),
  one: list('pop getLast getLastOrNull popOrNull orderedRemove swapRemove next first last addOne create'),
  common:
    list(`init deinit get put add append remove next free alloc create destroy print write read format eql hash len items
    count clear reset open close run start stop writeAll writeByte writer reader print flush dump name kind lessThan stringify send wait lock unlock signal update render push pop insert contains expect find dupe clone deinitialize parse`),
  steps: { step, say, known },
};

function madeBy(value: CodeNode | undefined, read: Reader): Ty | undefined {
  if (value?.type === 'object_creation_expression') return read.type(field(value, 'type'));
  return undefined;
}

function step(node: CodeNode, steps: CommonSteps): Step[] | undefined {
  const base = steps.base(node);
  switch (node.type) {
    case 'constant_declaration': {
      const value = field(node, 'value');
      return [
        {
          ...base,
          s: 'make',
          names: [steps.code(field(node, 'name'))],
          from: value && steps.say(value),
          taken: false,
        },
      ];
    }
    case 'type_declaration':
      return [];
    case 'unused': {
      const [only] = real(node);
      return only && /call|try|catch/.test(only.type) ? steps.own(only) : [];
    }
    case 'return_expression': {
      const [value] = real(node);
      if (value?.type === 'error_type') return [{ ...base, s: 'throw', what: steps.say(value) }];
      if (value?.type === 'switch_expression') return [steps.answers(value)];
      return undefined;
    }
    case 'catch_expression': {
      const [first, ...rest] = real(node).filter((child) => child.type !== 'payload');
      const last = rest.pop();
      if (!first || !last) return undefined;
      return [
        {
          ...base,
          s: 'try',
          body: steps.own(first),
          caught: { range: steps.range(last), body: steps.body(last) },
        },
      ];
    }
    case 'defer_statement':
    case 'errdefer_statement': {
      const body = real(node)
        .filter((child) => child.type !== 'payload')
        .flatMap((child) => steps.own(child));
      return [{ ...base, s: 'try', body: [], last: { range: steps.range(node), body } }];
    }
    case 'for_statement': {
      const right = field(node, 'right');
      const names = steps
        .namesIn(field(node, 'left'))
        .filter((name) => name !== '_' && !/^(i|j|idx|index)$/.test(name));
      if (right?.type !== 'range_expression')
        return [
          {
            ...base,
            s: 'each',
            names,
            of: right ? steps.say(right) : NOTHING,
            body: steps.body(field(node, 'body')),
          },
        ];
      const [from, to] = [field(right, 'left'), field(right, 'right')];
      if (!from || !to) return undefined;
      const name = steps.namesIn(field(node, 'left'))[0] ?? 'index';
      return [
        {
          ...base,
          s: 'count',
          name,
          from: steps.say(from),
          to: steps.say(to),
          body: steps.body(field(node, 'body')),
        },
      ];
    }
    case 'comptime_statement':
    case 'comptime_declaration':
      return real(node).flatMap((child) => steps.own(child));
    default:
      return undefined;
  }
}
function say(node: CodeNode, steps: CommonSteps): Say | undefined {
  switch (node.type) {
    case 'field_expression': {
      const [of, name] = [field(node, 'object'), steps.code(field(node, 'property'))];
      if (!of) return { t: 'name', name };
      if (name === 'len') return { t: 'member', of: steps.say(of), name: 'length' };
      // `teas.items` is what's in the list.
      return name === 'items' ? steps.say(of) : { t: 'member', of: steps.say(of), name };
    }
    case 'error_type':
      return {
        t: 'call',
        fn: { t: 'name', name: steps.code(node).replace(/^error\./, '') },
        args: [],
        made: true,
      };
    case 'object_creation_expression': {
      const made = field(node, 'type');
      const name = pathOf(made, (at) => steps.code(at))?.pop() ?? '';
      return name
        ? {
            t: 'call',
            fn: { t: 'name', name: name === 'Self' ? steps.selfName : name },
            args: [],
            made: true,
          }
        : { t: 'list', items: [] };
    }
    case 'anonymous_struct_initializer': {
      const keys = real(real(node)[0]).flatMap((child) =>
        child.type === 'assignment_expression' ? [steps.code(field(child, 'left')).slice(1)] : [],
      );
      return keys.length > 0
        ? { t: 'object', keys }
        : { t: 'list', items: real(real(node)[0]).map((child) => steps.say(child)) };
    }
    case 'catch_expression':
    case 'comptime_expression':
    case 'dereference_expression':
    case 'nullable_expression':
      return node.children[0] && steps.say(node.children[0]);
    case 'binary_expression': {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      if (!left || !right || !/\borelse\b/.test(steps.signOf(node, left, right))) return undefined;
      return /^(return|break|continue)/.test(right.type)
        ? steps.say(left)
        : { t: 'pair', op: '??', a: steps.say(left), b: steps.say(right) };
    }
    case 'builtin_function': {
      const args = real(field(node, 'arguments'));
      const last = args[args.length - 1];
      return last &&
        /^@(as|\w+Cast|\w+From\w+|constCast|alignCast|truncate)$/.test(steps.code(field(node, 'function')))
        ? steps.say(last)
        : {
            t: 'call',
            fn: { t: 'name', name: steps.code(field(node, 'function')).slice(1) },
            args: args.map((arg) => steps.say(arg)),
          };
    }
    default:
      return undefined;
  }
}
function known(name: string, args: CodeNode[], steps: CommonSteps): Say | undefined {
  if (/^std\.debug\.print$|(^|\.)print$/.test(name)) return { t: 'phrase', words: 'Print a message' };
  const level = /^(?:std\.)?log(?:\.scoped\(.*\))?\.(\w+)$/.exec(name)?.[1];
  if (level)
    return {
      t: 'phrase',
      words: level === 'err' ? 'Log an error' : level === 'warn' ? 'Log a warning' : 'Log a message',
    };
  if (/^(std\.)?debug\.assert$|^assert$|testing\.expect/.test(name))
    return { t: 'phrase', words: 'Make sure it is right' };
  const made = /(?:^|\.)(\p{Lu}\w*)(?:\(.*\))?\.(init|create|new|empty)$/u.exec(name)?.[1];
  if (made)
    return /^(ArrayList\w*|MultiArrayList|BoundedArray)$/.test(made)
      ? { t: 'list', items: [] }
      : {
          t: 'call',
          fn: { t: 'name', name: made === 'Self' ? steps.selfName : made },
          args: args.filter((arg) => !/alloc|gpa|arena/.test(steps.code(arg))).map((arg) => steps.say(arg)),
          made: true,
        };
  return undefined;
}

/** What C looks like to the common reader. Most of it holds for C++ and Objective-C too. */
import {
  type BoxRule,
  type Ex,
  type Import,
  NOTHING,
  type OwnRule,
  type Reader,
  type Spec,
  type StepSpec,
  type Ty,
  UNKNOWN,
} from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';
import { buildOf, isOneProgram } from './build';

export const list = (text: string) => new Set(text.split(/\s+/));
export const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
export const has = (node: CodeNode, read: Reader, word: string) =>
  node.children.some((child) => /specifier|qualifier/.test(child.type) && read.say(child) === word);

/** C says what something is around its name: `int (*open)(struct dev *d)`. */
export interface Declared {
  name?: CodeNode;
  isFunction: boolean;
  /** A variable or a field that holds a function. */
  calls: boolean;
  params?: CodeNode;
}
export function declared(node: CodeNode | undefined): Declared {
  let at = node;
  let params: CodeNode | undefined;
  let isFunction = false;
  let calls = false;
  while (at) {
    if (at.type === 'function_declarator') {
      const inner: CodeNode | undefined = field(at, 'declarator') ?? at.children[0];
      if (inner?.type === 'parenthesized_declarator' && inner.children.some((c) => /pointer/.test(c.type)))
        calls = true;
      else if (!calls) isFunction = true;
      params ??= field(at, 'parameters');
      at = inner;
    } else if (/_declarator$/.test(at.type)) {
      at = field(at, 'declarator') ?? at.children.find((child) => /declarator|identifier/.test(child.type));
    } else break;
  }
  return {
    name: at && /identifier|_name$|^field_|operator/.test(at.type) ? at : undefined,
    isFunction,
    calls,
    params,
  };
}

function type(node: CodeNode, read: Reader): Ty | undefined {
  if (/^(struct|union|enum|class)_specifier$/.test(node.type)) {
    const name = field(node, 'name');
    return name && read.type(name);
  }
  if (/^(type_identifier|identifier|primitive_type|sized_type_specifier)$/.test(node.type))
    return read.known([read.flat(node)]);
  if (node.type === 'type_descriptor') return read.type(field(node, 'type'));
  return read.plainType(node);
}
/** The type of a name, with what's written around it. */
export function typeOf(base: Ty | undefined, { calls }: Declared): Ty | undefined {
  return calls ? { path: ['fn'], calls: true, args: base ? [base] : [] } : base;
}
export const withoutName = (whole: CodeNode, name: CodeNode | undefined, read: Reader) => {
  const { text } = read.tree;
  const said = name
    ? `${text.slice(whole.start, name.start)}${text.slice(name.end, whole.end)}`
    : read.say(whole);
  return said
    .replace(/\s+/g, ' ')
    .replace(/ ?(\*+) ?/g, ' $1')
    .trim();
};

/** `{ .open = file_open }` and `{ "add", cmd_add }` say what runs when `ops.open` is called. */
export function filled(values: CodeNode | undefined, of: Ex, read: Reader) {
  for (const [index, child] of real(values).entries()) {
    if (child.type === 'initializer_list') filled(child, of, read);
    else if (child.type === 'initializer_pair') {
      const name = field(child, 'designator');
      const value = field(child, 'value');
      if (value?.type === 'initializer_list')
        filled(value, name?.type === 'subscript_designator' ? of : UNKNOWN, read);
      else if (name?.type === 'field_designator') read.fill(of, read.say(name.children[0]), read.ex(value));
      else read.walk(value);
    } else read.fill(of, `#${index}`, read.ex(child));
  }
}
/** Names made by `struct cart a, *b = make();`. */
export function declaration(node: CodeNode, read: Reader) {
  const typeNode = field(node, 'type');
  const base = typeNode && read.type(typeNode);
  if (typeNode && field(typeNode, 'body')) read.walk(typeNode);
  const isExtern = has(node, read, 'extern');
  for (const at of fields(node, 'declarator')) {
    const is = declared(at);
    const value = at.type === 'init_declarator' ? field(at, 'value') : undefined;
    const ty = typeOf(base, is);
    if (read.isInFunction) {
      const comes = value && !/_list$/.test(value.type) ? read.ex(value) : UNKNOWN;
      if (value && /_list$/.test(value.type)) filled(value, ty ? { k: 'typed', type: ty } : UNKNOWN, read);
      if (is.name && !is.isFunction)
        read.name(read.say(is.name), ty && ty.path[0] !== 'auto' ? { k: 'typed', type: ty } : comes);
      continue;
    }
    if (!is.name) {
      read.walk(value);
      continue;
    }
    if (is.isFunction) {
      read.announce(is.name, 'function', { gives: base, isHidden: has(node, read, 'static') });
      continue;
    }
    if (isExtern && !value) {
      read.announce(is.name, 'value', { gives: ty });
      continue;
    }
    const single = fields(node, 'declarator').length === 1;
    const rule: BoxRule = {
      kind: 'value',
      type: () => undefined,
      ty: () => ty,
      isHidden: () => has(node, read, 'static'),
      signature: () => read.flat(node).replace(/\s*=.*$|;$/, ''),
      inside: () => {
        if (value && /_list$/.test(value.type)) filled(value, ty ? { k: 'typed', type: ty } : UNKNOWN, read);
        else read.walk(value);
      },
    };
    read.box(single ? node : at, is.name, 'value', rule, value);
  }
}

const fieldsOf = (node: CodeNode, read: Reader): Array<{ name: CodeNode; ty: Ty }> =>
  flatFields(field(node, 'body')).flatMap((child) => {
    const base = read.type(field(child, 'type')) ?? { path: ['?'] };
    return fields(child, 'declarator').flatMap((at) => {
      const is = declared(at);
      return is.name ? [{ name: is.name, ty: typeOf(base, is) ?? base }] : [];
    });
  });
/** Also the ones in `#ifdef` and in a struct without a name. */
const flatFields = (node: CodeNode | undefined): CodeNode[] =>
  real(node).flatMap((child) => {
    if (/^preproc_/.test(child.type)) return flatFields(child);
    if (child.type !== 'field_declaration') return [];
    const inner = field(child, 'type');
    return field(child, 'declarator') || !inner ? [child] : flatFields(field(inner, 'body'));
  });

const structRule: BoxRule = {
  kind: (node) => (field(node, 'body') ? 'class' : 'inside'),
  fields: fieldsOf,
  isHidden: () => false,
};

/** `typedef struct { int a; } point;` has its name at the end. */
const typedef: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const typeNode = field(node, 'type');
    const names = fields(node, 'declarator').map(declared);
    const [first] = names;
    const body = field(typeNode, 'body');
    const own = field(typeNode, 'name');
    if (typeNode && body && !own && first?.name && !first.calls) {
      const isEnum = typeNode.type === 'enum_specifier';
      const rule: BoxRule = {
        kind: 'class',
        fields: isEnum ? undefined : () => fieldsOf(typeNode, read),
        signature: () => `typedef ${typeNode.type.replace('_specifier', '')} ${read.say(first.name)}`,
      };
      read.box(node, first.name, isEnum ? 'type' : 'class', rule, body);
      return;
    }
    if (body) read.walk(typeNode);
    const base = typeNode && read.type(typeNode);
    for (const is of names) {
      if (!is.name || (base && !is.calls && base.path[0] === read.say(is.name))) continue;
      read.announce(is.name, 'type', { gives: typeOf(base, is), isAlias: true });
    }
  },
  {
    rule: {
      kind: 'class' as const,
      name: (node: CodeNode) =>
        field(field(node, 'type'), 'name') ? undefined : declared(field(node, 'declarator')).name,
      body: (node: CodeNode) => field(field(node, 'type'), 'body'),
      fields: (node: CodeNode, read: Reader) => {
        const inner = field(node, 'type');
        return inner && inner.type !== 'enum_specifier' ? fieldsOf(inner, read) : [];
      },
    },
  },
);

const NOT_CALLS =
  list(`if for while switch return sizeof defined do else typeof __typeof__ __attribute__ __asm__ asm
  _Generic alignof _Alignof offsetof int char void long short unsigned const struct static_cast reinterpret_cast`);
/** What's in a macro is only text until someone uses it. */
export function callsInText(node: CodeNode, not: Set<string>, read: Reader) {
  const text = read.say(node).replace(/"(\\.|[^"\\])*"|\/\*.*?\*\//gs, (all) => ' '.repeat(all.length));
  for (const match of text.matchAll(/([A-Za-z_]\w*)\s*(\()?/g)) {
    const [, name = '', isCalled] = match;
    if (NOT_CALLS.has(name) || not.has(name) || /(\.|->|#)\s*$/.test(text.slice(0, match.index))) continue;
    const start = node.start + match.index;
    const site: CodeNode = { type: 'identifier', start, end: start + name.length, children: [] };
    read.use({ k: 'name', path: [name] }, isCalled ? 'calls' : 'uses', site);
  }
}

/** `TEST(cart, adds) { ... }` is a function to everyone but the grammar. */
export const macroBlock = (node: CodeNode | undefined): CodeNode | undefined => {
  if (node?.type !== 'expression_statement' || node.children[0]?.type !== 'call_expression') return undefined;
  const around = node.parent?.children ?? [];
  const next = around[around.indexOf(node) + 1];
  return next?.type === 'compound_statement' ? next : undefined;
};

const functionRule: BoxRule = {
  kind: 'function',
  name: (node) => declared(field(node, 'declarator')).name,
  params: (node) => declared(field(node, 'declarator')).params,
  returns: (node) => field(node, 'type'),
  isHidden: (node, read) => has(node, read, 'static'),
};

export const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};

const SYSTEM = /^(sys|linux|asm|bits|net|netinet|arpa|mach|gnu|machine|libkern|std\w+)\//;
const STANDARD =
  list(`assert ctype errno fenv float inttypes iso646 limits locale math setjmp signal stdalign stdarg
  stdatomic stdbool stddef stdint stdio stdlib stdnoreturn string tgmath threads time uchar wchar wctype unistd fcntl
  pthread dirent dlfcn getopt poll sched semaphore termios syslog netdb pwd grp glob fnmatch regex libgen strings memory
  malloc alloca execinfo ucontext utime wait windows winsock2 ws2tcpip io direct process conio tchar`);

export const cSteps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'declaration':
        return fields(node, 'declarator').flatMap((at): Step[] => {
          const value = at.type === 'init_declarator' ? field(at, 'value') : undefined;
          const { name } = declared(at);
          if (!value || !name) return [];
          return [{ ...base, s: 'make', names: [steps.code(name)], from: steps.say(value), taken: false }];
        });
      case 'goto_statement': {
        const to = steps.code(field(node, 'label'));
        return [{ ...base, s: 'do', what: { t: 'phrase', words: `Go on at ${to}` } }];
      }
      case 'call_expression':
        if (/^(exit|abort|_exit|err|errx|panic|BUG)$/.test(steps.code(field(node, 'function')))) {
          const isFine = /\(\s*(0|EXIT_SUCCESS)\s*\)$/.test(steps.code(node));
          return isFine
            ? [{ ...base, s: 'do', what: { t: 'phrase', words: 'Close the program' } }]
            : [{ ...base, s: 'throw' }];
        }
        return undefined;
      default:
        return /^preproc_(if|ifdef|else|elif)/.test(node.type)
          ? steps.steps({
              ...node,
              children: node.children.filter((c) => c.field !== 'name' && c.field !== 'condition'),
            })
          : /^preproc_/.test(node.type)
            ? []
            : undefined;
    }
  },
  say: (node, steps) => {
    if (node.type === 'cast_expression' || node.type === 'pointer_expression') {
      const value = field(node, 'value') ?? field(node, 'argument');
      return value && steps.say(value);
    }
    if (node.type === 'sizeof_expression') return { t: 'phrase', words: 'its size' };
    if (node.type === 'comma_expression') return node.children[0] && steps.say(node.children[0]);
    return undefined;
  },
  known: (name, args, steps) => {
    const said = (words: string): Say => ({ t: 'phrase', words });
    const [first, second] = args.map((arg) => steps.code(arg).replace(/^[&*(]+|\)$/g, ''));
    const plain = (text: string | undefined) =>
      text && /^[\w.>-]{1,30}$/.test(text) ? text.replace(/->|\./g, ' ').replace(/_/g, ' ') : 'it';
    if (/^(malloc|calloc|realloc|reallocarray|kmalloc|kzalloc|alloca)$/.test(name))
      return said('Make room in memory');
    if (/^(free|kfree)$/.test(name)) return said(`Give back the memory of ${plain(first)}`);
    if (/^(printf|puts|putchar|vprintf|perror)$/.test(name))
      return said(name === 'perror' ? 'Print the error' : 'Print a message');
    if (name === 'fprintf' || name === 'fputs')
      return said(
        /^stderr$/.test(name === 'fputs' ? (second ?? '') : (first ?? ''))
          ? 'Print an error'
          : 'Write a message',
      );
    if (/^v?sn?printf$/.test(name)) return said(`Write the text for ${plain(first)}`);
    if (/^(memcpy|memmove|strcpy|strncpy|strlcpy)$/.test(name))
      return said(`Copy ${plain(second)} to ${plain(first)}`);
    if (name === 'memset') return said(`Clear ${plain(first)}`);
    if (name === 'strlen' && args[0]) return { t: 'member', of: steps.say(args[0]), name: 'length' };
    if (/^str(n?case)?n?cmp$|^memcmp$/.test(name))
      return said(`compare ${plain(first)} with ${plain(second)}`);
    if (/^(strcat|strncat|strlcat)$/.test(name)) return said(`Add ${plain(second)} to ${plain(first)}`);
    if (/^fopen$/.test(name)) return said(`Open ${plain(first)}`);
    if (/^fclose$/.test(name)) return said(`Close ${plain(first)}`);
    if (name === 'qsort') return said(`Sort ${plain(first)}`);
    if (name === 'assert') return said('Make sure it is right');
    return first === undefined && name === 'NULL' ? NOTHING : undefined;
  },
};

export const cSpec: Spec = {
  id: 'c',
  joiner: '.',
  isGlobal: true,
  scopes: ['compound_statement', 'for_statement'],
  skip: [
    'preproc_def',
    'string_literal',
    'system_lib_string',
    'attribute_specifier',
    'field_identifier',
    'type_identifier',
    'primitive_type',
  ],
  type,
  boxes: {
    function_definition: functionRule,
    struct_specifier: structRule,
    union_specifier: structRule,
    enum_specifier: { kind: (node) => (field(node, 'body') ? 'type' : 'inside') },
    type_definition: typedef,
    declaration: Object.assign(declaration, {
      rule: { kind: 'value' as const, name: (node: CodeNode) => declared(field(node, 'declarator')).name },
    }),
    preproc_function_def: {
      kind: 'function',
      params: (node) => field(node, 'parameters'),
      body: (node) => field(node, 'value'),
      signature: (node, read) =>
        `#define ${read.say(field(node, 'name'))}${read.flat(field(node, 'parameters'))}`,
      // Only who brings in this file has it.
      isHidden: () => true,
      isExported: (_, read) => /\.h\w*$/.test(read.path),
    },
    expression_statement: Object.assign(
      (node: CodeNode, read: Reader) => {
        const block = read.isInFunction ? undefined : macroBlock(node);
        const args = real(field(node.children[0], 'arguments')).filter((arg) => arg.type === 'identifier');
        const name = args[args.length - 1];
        if (!block || !name) {
          read.walkAll(node.children);
          return;
        }
        const whole: CodeNode = { ...node, end: block.end, children: [...node.children, block] };
        read.box(
          whole,
          name,
          'function',
          {
            kind: 'function',
            params: () => undefined,
            signature: () => read.flat(node),
            isHidden: () => true,
          },
          block,
        );
      },
      {
        rule: {
          kind: 'function' as const,
          name: (node: CodeNode) => {
            const args = real(field(node.children[0], 'arguments')).filter(
              (arg) => arg.type === 'identifier',
            );
            return macroBlock(node) && args[args.length - 1];
          },
          body: macroBlock,
        },
      },
    ),
  },
  imports: {
    preproc_include: (node, read) => {
      const path = field(node, 'path');
      const file = read.say(path).replace(/^[<"]|[>"]$/g, '');
      const isSystem = path?.type === 'system_lib_string';
      return file && /^[\w./+-]+$/.test(file) ? [{ file, isSystem, all: true, isPublic: true }] : [];
    },
  },
  locate: (item: Import, from, project) => {
    const text = item.file ?? '';
    const isStandard = item.isSystem && (SYSTEM.test(text) || STANDARD.has(text.replace(/\.h$/, '')));
    const told = buildOf(project).headers.map((folder) => (folder ? `${folder}/${text}` : text));
    const found = told.filter((path) => project.modules.has(path));
    if (isStandard && found.length === 0) return [];
    const near = project.files.find(text, from);
    return near.length > 0 ? near : found.slice(0, 1);
  },
  isTogether: isOneProgram,
  packageOf: ({ file = '', isSystem }) => {
    const [first = ''] = file.replace(/\.\w+$/, '').split('/');
    return !isSystem || SYSTEM.test(file) || STANDARD.has(first) ? undefined : first;
  },
  params: (at, read) => {
    if (at.type === 'preproc_params') return real(at).map((child) => ({ name: read.say(child) }));
    // The old way: names in the brackets, types behind them.
    const later = new Map<string, CodeNode>();
    for (const child of at.parent?.parent?.children ?? []) {
      if (child.type !== 'declaration') continue;
      for (const one of fields(child, 'declarator')) {
        const { name } = declared(one);
        if (name) later.set(read.say(name), child);
      }
    }
    return real(at).flatMap((child): ReturnType<Spec['params']> => {
      if (child.type === 'variadic_parameter' || read.say(child) === '...')
        return [{ name: '...', many: true }];
      if (child.type === 'identifier') {
        const typed = later.get(read.say(child));
        const own =
          typed &&
          fields(typed, 'declarator').find((one) => read.say(declared(one).name) === read.say(child));
        const name = declared(own).name;
        const stars = own && name ? read.say(own).replace(read.say(name), '').trim() : '';
        const base = field(typed, 'type');
        return [
          {
            name: read.say(child),
            type: base && `${read.flat(base)}${stars ? ` ${stars}` : ''}`,
            ty: base && read.type(base),
          },
        ];
      }
      const is = declared(field(child, 'declarator'));
      if (!is.name) return [];
      const base = read.type(field(child, 'type'));
      return [{ name: read.say(is.name), type: withoutName(child, is.name, read), ty: typeOf(base, is) }];
    });
  },
  ex: {
    identifier: (node, read) => read.named([read.say(node)], node),
    field_expression: (node, read) => read.member(field(node, 'argument'), field(node, 'field')),
    call_expression: (node, read) => read.call(field(node, 'function'), field(node, 'arguments')),
    parenthesized_expression: inner,
    pointer_expression: inner,
    // One of many has the type that was written for all of them.
    subscript_expression: inner,
    cast_expression: (node, read) => {
      read.walk(field(node, 'value'));
      const ty = read.type(field(node, 'type'));
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    compound_literal_expression: (node, read) => {
      const ty = read.type(field(node, 'type'));
      const is: Ex = ty ? { k: 'typed', type: ty } : UNKNOWN;
      filled(field(node, 'value'), is, read);
      return is;
    },
    assignment_expression: (node, read) => {
      const left = read.ex(field(node, 'left'));
      const right = read.ex(field(node, 'right'));
      if (left.k === 'member') read.fill(left.of, left.name, right);
      return UNKNOWN;
    },
    conditional_expression: (node, read) => {
      read.walk(field(node, 'condition'));
      const yes = read.ex(field(node, 'consequence'));
      const no = read.ex(field(node, 'alternative'));
      return yes.k === 'unknown' ? no : yes;
    },
    sizeof_expression: (node, read) => {
      read.walk(field(node, 'value'));
      return UNKNOWN;
    },
    labeled_statement: (node, read) => {
      read.walkAll(node.children.filter((child) => child.field !== 'label'));
      return UNKNOWN;
    },
    preproc_ifdef: (node, read) => {
      read.walkAll(node.children.filter((child) => child.field !== 'name'));
      return UNKNOWN;
    },
    preproc_if: (node, read) => {
      read.walkAll(node.children.filter((child) => child.field !== 'condition'));
      return UNKNOWN;
    },
    preproc_elif: (node, read) => {
      read.walkAll(node.children.filter((child) => child.field !== 'condition'));
      return UNKNOWN;
    },
    preproc_arg: (node, read) => {
      const list = field(node.parent, 'parameters');
      callsInText(node, new Set(real(list).map((child) => read.say(child))), read);
      return UNKNOWN;
    },
    compound_statement: (node, read) => {
      const around = node.parent?.children ?? [];
      // Was read together with the macro in front of it.
      if (!read.isInFunction && macroBlock(around[around.indexOf(node) - 1])) return UNKNOWN;
      read.within(() => read.walkAll(node.children));
      return UNKNOWN;
    },
  },
  common:
    list(`main init open close read write print log usage error die help run start stop reset clear send recv get set
    add remove find push pop insert delete free copy compare hash next handler callback cb fn func test setup teardown`),
  steps: cSteps,
};

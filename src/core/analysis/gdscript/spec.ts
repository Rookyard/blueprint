/** What GDScript looks like to the common reader, after `shape` had it. */
import { type BoxRule, type CommonSteps, type Ex, type Reader, type Spec, type Ty, UNKNOWN } from '../common';
import type { Say, Step } from '../parts/model';
import { words } from '../parts/words';
import { type CodeNode, field } from '../tree';
import { absolute, nameOf, spaceOf } from './scripts';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');

function pathOf(node: CodeNode | undefined, read: Reader): string[] | undefined {
  if (node?.type === 'identifier' || node?.type === 'name') return [read.say(node)];
  if (node?.type !== 'member_expression') return undefined;
  const of = pathOf(field(node, 'object'), read);
  return of && [...of, read.say(field(node, 'property'))];
}
/** `preload("res://bullet.gd")` stands for the script itself. */
const fileIn = (node: CodeNode | undefined, read: Reader): string | undefined =>
  /^(?:pre)?load\(\s*["']([^"']+\.(?:gd|tscn))["']\s*\)$/.exec(
    node?.type === 'call_expression' ? read.say(node) : '',
  )?.[1];

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'type':
      return node.children[0] && read.type(node.children[0]);
    case 'string':
      return { path: [`@${read.say(node).slice(1, -1)}`] };
    case 'identifier':
    case 'name':
    case 'member_expression': {
      const path = pathOf(node, read);
      return path && read.known(path);
    }
    case 'index_expression': {
      const path = pathOf(field(node, 'object'), read);
      const args = real(field(node, 'index')).flatMap((child) => read.type(child) ?? []);
      return path && { path, args };
    }
    default:
      return undefined;
  }
}
/** What `:=` and a plain `=` say about it. */
function madeBy(value: CodeNode | undefined, read: Reader): Ty | undefined {
  if (value?.type === 'type_cast') return read.type(field(value, 'type'));
  const fn = value?.type === 'call_expression' ? field(value, 'function') : undefined;
  if (
    fn?.type !== 'member_expression' ||
    !/^(new|instantiate|instance)$/.test(read.say(field(fn, 'property')))
  )
    return undefined;
  const of = field(fn, 'object');
  const file = fileIn(of, read);
  return file ? { path: [`@${file}`] } : read.type(of);
}
const typeOf = (node: CodeNode, read: Reader): Ty | undefined => {
  const written = field(node, 'type');
  return written && written.type !== 'inferred_type'
    ? read.type(written)
    : madeBy(field(node, 'value'), read);
};
const isOwn = (node: CodeNode, read: Reader) => !read.say(field(node, 'name')).startsWith('_');

const classRule: BoxRule = {
  kind: 'class',
  called: (node, read) => {
    const first = real(field(node, 'body')).some((child) => child.type === 'class_name_statement');
    return node.type === 'script' && !first ? nameOf(read.path) : undefined;
  },
  bases: (node) => {
    const base = field(node, 'extends') ?? node.children.find((child) => child.type === 'extends_statement');
    return real(base).slice(0, 1);
  },
  fields: (node, read) =>
    real(field(node, 'body')).flatMap((child) => {
      const name = child.type === 'variable_statement' ? field(child, 'name') : undefined;
      return name ? [{ name, ty: typeOf(child, read) }] : [];
    }),
  doc: (node, read) => {
    if (node.type !== 'script') return undefined;
    // `##` at the top of the file, before or after its name.
    const lines = read.tree.text.split('\n');
    const at = lines.findIndex((line) => line.startsWith('##'));
    const before = lines.slice(0, at).every((line) => /^\s*$|^(class_name|extends|@tool|@icon|#)/.test(line));
    if (at < 0 || !before) return undefined;
    const end = lines.findIndex((line, i) => i > at && !line.startsWith('##'));
    return /^(func|static|signal|var|const|enum|@export|@onready)\b/.test(lines[end] ?? '')
      ? undefined
      : lines.slice(at, end < 0 ? undefined : end).join('\n');
  },
  signature: (node, read) =>
    `${node.type === 'script' ? 'class' : 'class'} ${read.say(field(node, 'name')) === read.say(real(field(node, 'extends'))[0]) ? nameOf(read.path) : read.say(field(node, 'name'))}${field(node, 'extends') ? ` ${read.flat(field(node, 'extends'))}` : ''}`,
};
const functionRule: BoxRule = {
  kind: 'function',
  isExported: isOwn,
  isAsync: (node, read) => /\bawait\b/.test(read.say(field(node, 'body'))),
};

const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node);
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};
const inThere = (node: CodeNode, read: Reader, bind: () => void): Ex => {
  read.within(() => {
    bind();
    read.walk(field(node, 'guard'));
    read.walk(field(node, 'body'));
  });
  return UNKNOWN;
};

export const spec: Spec = {
  id: 'gdscript',
  joiner: '.',
  self: ['self'],
  hasBareMembers: true,
  isExact: true,
  hasOnlyMembers: true,
  skip: [
    'annotation',
    'annotations',
    'static_keyword',
    'extends_statement',
    'get_node',
    'type',
    'inferred_type',
    'region_start',
    'region_end',
  ],
  scopes: ['body'],
  type,
  spaceOf,
  absolute,
  boxes: {
    script: classRule,
    class_definition: classRule,
    function_definition: functionRule,
    constructor_definition: {
      ...functionRule,
      name: (node) =>
        field(node, 'name') ?? node.children.find((child) => /name|identifier/.test(child.type)),
    },
    enum_definition: {
      kind: (node) => (field(node, 'name') ? 'type' : undefined),
      isExported: isOwn,
      inside: () => undefined,
    },
    signal_statement: {
      kind: 'value',
      isExported: isOwn,
      signature: (node, read) => read.flat(node),
    },
    const_statement: Object.assign(
      (node: CodeNode, read: Reader) => {
        const [name, value] = [field(node, 'name'), field(node, 'value')];
        const file = fileIn(value, read);
        if (!name) return;
        if (file) read.module.imports.push({ path: [`@${file}`], as: read.say(name), scope: read.scope });
        else if (read.isInFunction) read.name(read.say(name), read.ex(value));
        else
          read.box(node, name, 'value', {
            kind: 'value',
            isExported: isOwn,
            ty: () => typeOf(node, read),
            type: (at) => (field(at, 'type')?.type === 'type' ? field(at, 'type') : undefined),
          });
      },
      { rule: { kind: 'value' as const } },
    ),
    class_name_statement: (_node, read) => {
      read.module.imports.push({ path: [], as: 'class_name', isQuiet: true, scope: read.scope });
    },
    variable_statement: Object.assign(
      (node: CodeNode, read: Reader) => {
        const [name, value] = [field(node, 'name'), field(node, 'value')];
        if (!name) return;
        const file = fileIn(value, read);
        const ty = typeOf(node, read);
        const comes = file ? UNKNOWN : read.ex(value);
        if (read.isInFunction) read.name(read.say(name), ty ? { k: 'typed', type: ty } : comes);
        // `var Bullet = load("res://bullet.gd")`
        if (file) read.module.imports.push({ path: [`@${file}`], as: read.say(name), scope: read.scope });
        for (const code of real(field(node, 'setget')))
          if (field(code, 'body')) read.own(code, read.say(name));
      },
      { rule: undefined },
    ),
  },
  params: (at, read) =>
    real(at).flatMap((child) => {
      const name =
        child.type === 'identifier' ? child : child.children.find((one) => one.type === 'identifier');
      const written = field(child, 'type');
      return name
        ? [
            {
              name: read.say(name),
              type: written?.type === 'type' ? read.flat(written) : undefined,
              ty: written && read.type(written),
              optional: /default/.test(child.type),
            },
          ]
        : [];
    }),
  ex: {
    identifier: (node, read) => read.named([read.say(node)], node),
    member_expression: (node, read) => {
      const path = pathOf(node, read);
      const property = field(node, 'property');
      return path?.length === 2 && /^\p{Lu}/u.test(path[0] ?? '')
        ? read.named(path, property ?? node)
        : read.member(field(node, 'object'), property);
    },
    call_expression: (node, read) => {
      const [fn, args] = [field(node, 'function'), field(node, 'arguments')];
      const name = fn?.type === 'member_expression' ? field(fn, 'property') : fn;
      const said = read.say(name);
      const of = fn?.type === 'member_expression' ? field(fn, 'object') : undefined;
      if (of && /^(new|instantiate|instance)$/.test(said)) {
        const made = madeBy(node, read);
        if (made)
          return read.made(
            made,
            real(args),
            of.type === 'member_expression' ? (field(of, 'property') ?? of) : of,
          );
      }
      if (fn && of?.type === 'identifier' && read.say(of) === 'super') {
        // The one that this one stands in for. Which that is, isn't followed.
        read.walk(args);
        return UNKNOWN;
      }
      // `emit_signal("died")`, `call_deferred("free_all")`, `connect("pressed", self, "_on_pressed")`
      if (
        /^(emit_signal|call_deferred|call|callv|connect|disconnect|has_method|rpc|rpc_id|Callable)$/.test(
          said,
        )
      )
        for (const arg of real(args)) {
          const text = arg.type === 'string' ? /^["'](\w+)["']$/.exec(read.say(arg))?.[1] : undefined;
          if (text && !(of && read.say(of) !== 'self' && said !== 'connect'))
            read.use({ k: 'name', path: [text] }, 'uses', arg);
        }
      return read.call(fn, args, name);
    },
    index_expression: (node, read) => {
      const of = read.ex(field(node, 'object'));
      read.walk(field(node, 'index'));
      return { k: 'each', of };
    },
    type_cast: (node, read) => {
      read.walk(field(node, 'value'));
      const ty = read.type(field(node, 'type'));
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    type_test: (node, read) => {
      read.walk(field(node, 'value'));
      return UNKNOWN;
    },
    for_statement: (node, read) => {
      const is = read.ex(field(node, 'right'));
      const left = field(node, 'left');
      const ty = read.type(field(node, 'type'));
      return inThere(node, read, () =>
        read.name(read.say(left), ty ? { k: 'typed', type: ty } : { k: 'each', of: is }),
      );
    },
    switch_case: (node, read) =>
      inThere(node, read, () => {
        const visit = (at: CodeNode | undefined) => {
          if (at?.type === 'pattern_binding' || at?.type === 'variable_pattern')
            read.name(read.say(at).replace(/^var\s+/, ''), UNKNOWN);
          else if (at?.type === 'member_expression') read.walk(at);
          else for (const child of real(at)) visit(child);
        };
        visit(field(node, 'pattern'));
      }),
    lambda: (node, read) => {
      const params = field(node, 'parameters');
      return read.closure(
        (params ? read.spec.params(params, read) : []).map(({ name, ty }) => ({ name, ty })),
        field(node, 'body'),
      );
    },
    await_expression: inner,
    parenthesized_expression: inner,
  },
  same: list('duplicate filter slice values'),
  one: list('front back pop_front pop_back pick_random get find'),
  common:
    list(`new get set add remove clear size has append erase insert play stop start show hide update reset init connect emit
    call bind free queue_free add_child remove_child get_node get_parent get_children is_empty keys values print open close save load
    move look_at rotate translate name position scale process ready _ready _process _init _input _enter_tree _exit_tree _physics_process _draw
    _to_string _get _set _notification _gui_input _unhandled_input state data type id text value go run`),
  steps: { step, say, known },
};

function step(node: CodeNode, steps: CommonSteps): Step[] | undefined {
  const base = steps.base(node);
  switch (node.type) {
    case 'variable_statement':
    case 'const_statement': {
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
    case 'pass_statement':
    case 'annotation':
    case 'breakpoint_statement':
      return [];
    case 'match_statement':
      return [steps.switch(node)];
    case 'for_statement': {
      const right = field(node, 'right');
      const args =
        right?.type === 'call_expression' && steps.code(field(right, 'function')) === 'range'
          ? real(field(right, 'arguments'))
          : [];
      const [from, to] = args.length > 1 ? args : [undefined, args[0]];
      if (!to) return undefined;
      const start: Say = from ? steps.say(from) : { t: 'number', value: '0' };
      return [
        {
          ...base,
          s: 'count',
          name: steps.code(field(node, 'left')),
          from: start,
          to: steps.say(to),
          body: steps.body(field(node, 'body')),
        },
      ];
    }
    default:
      return undefined;
  }
}
function say(node: CodeNode, steps: CommonSteps): Say | undefined {
  switch (node.type) {
    case 'get_node': {
      const name =
        steps
          .code(node)
          .replace(/^[$%]+["']?|["']$/g, '')
          .split(/[/%]/)
          .pop() ?? '';
      return { t: 'name', name };
    }
    case 'await_expression': {
      const code = steps.code(node);
      const time = /create_timer\(\s*([\d.]+)\s*\)\.timeout$/.exec(code)?.[1];
      const [only] = real(node);
      if (time) return { t: 'phrase', words: `Wait ${Number(time)} s` };
      if (only?.type === 'member_expression')
        return { t: 'phrase', words: `Wait for ${words(lastOf(code))}` };
      return only && steps.say(only);
    }
    case 'type_cast': {
      const of = field(node, 'value');
      return of && steps.say(of);
    }
    case 'type_test': {
      const [of, kind] = [field(node, 'value'), field(node, 'type')];
      return of && kind
        ? {
            t: 'type',
            of: steps.say(of),
            name: steps.code(kind),
            ...(/\bis\s+not\b/.test(steps.code(node)) ? { not: true } : {}),
          }
        : undefined;
    }
    case 'dictionary':
      return {
        t: 'object',
        keys: real(node).map((pair) =>
          steps.code(field(pair, 'left') ?? pair.children[0]).replace(/^["']|["']$/g, ''),
        ),
      };
    case 'pattern_list': {
      const [only] = node.children;
      return node.children.length === 1 && only ? steps.say(only) : undefined;
    }
    case 'member_expression': {
      const of = field(node, 'object');
      // `State.IDLE` is said by what it is.
      const name = steps.code(field(node, 'property'));
      return of && /^[A-Z][A-Z0-9_]+$/.test(name) ? { t: 'name', name: name.toLowerCase() } : undefined;
    }
    default:
      return undefined;
  }
}
function known(name: string, args: CodeNode[], steps: CommonSteps): Say | undefined {
  const [first] = args;
  if (/^(print|prints|printt|print_rich|print_debug)$/.test(name))
    return { t: 'phrase', words: 'Print a message' };
  if (/^push_(error|warning)$|^printerr$/.test(name))
    return { t: 'phrase', words: name === 'push_warning' ? 'Log a warning' : 'Log an error' };
  if (name === 'assert') return { t: 'phrase', words: 'Make sure it is right' };
  if (name === 'queue_free' || name === 'free') return { t: 'phrase', words: 'Take it off the screen' };
  if (/\.queue_free$/.test(name))
    return { t: 'phrase', words: `Take ${words(lastOf(name.replace(/\.queue_free$/, '')))} off the screen` };
  const emitted =
    /^(?:self\.)?(?:.*\.)?(\w+)\.emit$/.exec(name)?.[1] ??
    (/(^|\.)emit_signal$/.test(name) && first ? steps.code(first).replace(/^&?["']|["']$/g, '') : undefined);
  if (emitted) return { t: 'phrase', words: `Tell everyone: ${words(emitted)}` };
  const heard = /(?:^|\.)(\w+)\.connect$/.exec(name)?.[1];
  if (heard && first) return { t: 'phrase', words: `Listen for ${words(heard)}` };
  const made = /(?:^|\.)(\w+)\.(new|instantiate|instance)$/.exec(name)?.[1];
  if (made)
    return {
      t: 'call',
      fn: { t: 'name', name: made.replace(/_?[Ss]cene$/, '') || made },
      args: args.map((arg) => steps.say(arg)),
      made: true,
    };
  if (/^(pre)?load$/.test(name) && first)
    return {
      t: 'call',
      fn: { t: 'name', name: 'load' },
      args: [
        {
          t: 'name',
          name: lastOf(
            steps
              .code(first)
              .replace(/^["']|["']$|\.\w+["']$/g, '')
              .replaceAll('/', '.'),
          ),
        },
      ],
    };
  return undefined;
}
const lastOf = (name: string) => name.replace(/^[$%]/, '').split(/[./]/).pop() ?? name;

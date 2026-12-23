/** What Elixir looks like to the common reader, after `shape` had it. */
import {
  type BoxRule,
  type CommonProject,
  type CommonSteps,
  type Ex,
  type Import,
  type Place,
  type Reader,
  type Spec,
  UNKNOWN,
} from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field } from '../tree';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');

/** `Shop.Tea.new`: which module that is, by the aliases of the file and the modules of the project. */
function absolute(path: string[], { module, scope }: Place, project: CommonProject): string[] | undefined {
  const names = path.flatMap((part) => part.split('.'));
  const [first = ''] = names;
  if (!/^\p{Lu}/u.test(first)) return undefined;
  let count = names.findIndex((name) => !/^\p{Lu}/u.test(name));
  if (count < 0) count = names.length;
  const [modules, rest] = [names.slice(0, count), names.slice(count)];
  const around = (scope.on?.path ?? []).flatMap((part) => part.split('.'));
  const other = module.imports.findLast(
    (item) => !item.all && item.path && (item.as ?? item.path[item.path.length - 1]) === first,
  );
  const ways = [
    ...(other?.path ? [[...other.path, ...modules.slice(1)]] : []),
    modules,
    [...around, ...modules],
  ];
  const found = ways.find((way) => project.isThere(way));
  // From a library, and nothing in the project is meant.
  return found ? [...found, ...rest] : [];
}

/** Names that a pattern makes: `{:ok, %Tea{name: name} = tea}` makes `name` and `tea`. */
function bind(node: CodeNode | undefined, read: Reader) {
  if (!node) return;
  if (node.type === 'identifier') read.name(read.say(node), UNKNOWN);
  else if (/^(pinned|struct|call_expression|attribute_name|member_expression|alias)$/.test(node.type)) {
    if (node.type === 'pinned') read.walk(node);
  } else if (node.type === 'binary_expression') {
    const [left, right] = [field(node, 'left'), field(node, 'right')];
    bind(left, read);
    // `size :: integer`, `opts \\ []`
    const sign = read.tree.text.slice(left?.end ?? 0, right?.start ?? 0).trim();
    if (sign === '\\\\') read.walk(right);
    else if (sign !== '::') bind(right, read);
  } else for (const child of real(node)) if (child.field !== 'key') bind(child, read);
}

/** What's in a `~H` text: `<.button>`, `<Shop.Icons.cup />`, `{price(@tea)}`. */
function template(node: CodeNode, read: Reader) {
  const text = read.say(node);
  const at = (from: number, length: number): CodeNode => ({
    type: 'identifier',
    start: node.start + from,
    end: node.start + from + length,
    children: [],
  });
  for (const found of text.matchAll(/<(?:([A-Z][\w.]*)\.|\.)([a-z_]\w*)/g)) {
    const [all, module, name = ''] = found;
    read.called(
      { k: 'name', path: [...(module?.split('.') ?? []), name] },
      undefined,
      at(found.index + all.length - name.length, name.length),
    );
  }
  for (const inside of text.matchAll(/<%=?((?:(?!<%).)*?)%>|\{([^{}]*)\}/gs)) {
    const code = inside[1] ?? inside[2] ?? '';
    const from = inside.index + inside[0].indexOf(code);
    for (const found of code.matchAll(/(?<![\w.:@])(?:([A-Z][\w.]*)\.)?([a-z_]\w*[?!]?)\(/g)) {
      const [all, module, name = ''] = found;
      if (/^(if|for|case|cond|unless|fn)$/.test(name)) continue;
      const site = at(from + found.index + all.length - 1 - name.length, name.length);
      read.use({ k: 'name', path: [...(module?.split('.') ?? []), name] }, 'calls', site);
    }
  }
}

const notesOf = (node: CodeNode, read: Reader, name: string): CodeNode | undefined => {
  const around = node.parent?.children ?? [];
  for (let i = around.indexOf(node) - 1; i >= 0; i--) {
    const before = around[i];
    if (before?.type !== 'note' && before?.type !== 'comment') return undefined;
    if (before.type === 'note' && read.say(field(before, 'name')) === name) return before;
  }
  return undefined;
};
/** The text of `@doc """..."""`. */
const words = (node: CodeNode | undefined, read: Reader): string | undefined => {
  const text = read.say(field(node, 'value'));
  return /^\(?\s*(~[sS])?"/.test(text)
    ? text.replace(/^\(?\s*(~[sS])?("""|")\s*/, '').replace(/("""|")\)?\s*$/, '')
    : undefined;
};
const isDefined = (node: CodeNode, read: Reader, ways: RegExp) =>
  ways.test(read.tree.text.slice(node.start, node.start + 14));

const functionRule: BoxRule = {
  // A function that gets `assigns` and gives a page is what Phoenix calls a component.
  kind: (node, read) =>
    /^\(\s*(%\{[^}]*\}\s*=\s*)?_?assigns\s*\)$/.test(read.say(field(node, 'parameters'))) &&
    /~H["'[({|/]/.test(read.say(field(node, 'body')))
      ? 'component'
      : 'function',
  doc: (node, read) => words(notesOf(node, read, 'doc'), read),
  isHidden: (node, read) => isDefined(node, read, /^def(macro|guard|n)?p\b/),
  isExported: (node, read) => !isDefined(node, read, /^def(macro|guard|n)?p\b/),
  signature: (node, read) => {
    const spec = notesOf(node, read, 'spec');
    const first = field(node, 'body')?.type === 'clauses' ? field(node, 'body')?.children[0] : undefined;
    const list = field(node, 'parameters');
    const guard = field(first ?? node, 'guard');
    const head = read.tree.text.slice(
      node.start,
      guard?.end ?? list?.end ?? field(node, 'name')?.end ?? node.end,
    );
    const gives = spec && /::\s*(.+)$/s.exec(read.say(spec))?.[1];
    return `${head}${gives && gives.length < 60 ? ` :: ${gives}` : ''}`.replace(/\s+/g, ' ');
  },
};
const moduleRule: BoxRule = {
  kind: 'class',
  doc: (node, read) => {
    const note = field(node, 'body')?.children.find(
      (child) => child.type === 'attribute' && read.say(field(child, 'name')) === 'moduledoc',
    );
    return words(note, read);
  },
  bases: (node, read) =>
    real(field(node, 'body')).flatMap((child) =>
      child.type === 'attribute' && read.say(field(child, 'name')) === 'behaviour'
        ? real(field(child, 'value')).slice(0, 1)
        : [],
    ),
  signature: (node, read) => `defmodule ${read.say(field(node, 'name'))}`,
};

const WAYS = /^(get|post|put|patch|delete|head|options|live|resources|forward)$/;
const scopes: string[][] = [];
const aliasIn = (nodes: CodeNode[], read: Reader) => {
  const found = nodes.find((child) => child.type === 'alias');
  return found && read.say(found).split('.');
};
/** `get "/teas", TeaController, :index` in a router leads there. */
function route(node: CodeNode, read: Reader): boolean {
  const args = real(field(node, 'arguments'));
  const word = read.say(field(node, 'function'));
  const block = field(node, 'block');
  if (word === 'scope' && block) {
    const pair = args
      .flatMap((child) => (child.type === 'keywords' ? real(child) : []))
      .find((one) => /^alias:/.test(read.say(field(one, 'key'))));
    scopes.push([
      ...(scopes[scopes.length - 1] ?? []),
      ...(aliasIn(args, read) ??
        (pair &&
          aliasIn(
            [field(pair, 'value')].flatMap((at) => at ?? []),
            read,
          )) ??
        []),
    ]);
    read.walk(block);
    scopes.pop();
    return true;
  }
  if (!WAYS.test(word) || args[0]?.type !== 'string') return false;
  const target = aliasIn(args, read);
  const site = args.find((child) => child.type === 'alias');
  if (!target || !site) return false;
  const action = args.find((child) => child.type === 'atom');
  const names =
    action && word !== 'live'
      ? [read.say(action).slice(1)]
      : word === 'live'
        ? ['mount']
        : word === 'resources'
          ? ['index', 'show', 'new', 'create', 'edit', 'update', 'delete']
          : ['call'];
  for (const name of names)
    read.use(
      { k: 'name', path: [...(scopes[scopes.length - 1] ?? []), ...target, name] },
      'calls',
      action && word !== 'live' ? action : site,
    );
  read.walk(block);
  return true;
}

export const spec: Spec = {
  id: 'elixir',
  joiner: '.',
  selfType: '__MODULE__',
  hasBareMembers: true,
  isExact: true,
  hasOnlyMembers: true,
  before: ['note'],
  skip: ['note', 'type_note', 'struct', 'alias', 'atom', 'keyword'],
  scopes: ['do_block', 'case_clause', 'for_statement', 'with_statement', 'clause', 'else_block'],
  absolute,
  packageOf: ({ path = [] }) => {
    const [first = ''] = path;
    return /^(Enum|Map|List|String|Logger|GenServer|Supervisor|Agent|Task|Application|Kernel|Bitwise|Integer|Mix|ExUnit|IEx|Record|DynamicSupervisor|Registry|Config|File|Path|IO|Process|System|Stream|Keyword|Access|Inspect|Enumerable|Collectable|Macro|Module|Protocol|Regex|Date|DateTime|Time|NaiveDateTime|Calendar|URI|Version|Exception|EEx)$/.test(
      first,
    )
      ? undefined
      : first;
  },
  boxes: {
    module_definition: moduleRule,
    protocol_definition: {
      ...moduleRule,
      kind: 'type',
      signature: (node, read) => `defprotocol ${read.say(field(node, 'name'))}`,
    },
    impl_definition: {
      kind: 'more',
      on: (node, read) => {
        const of = field(node, 'type');
        return of ? read.known(read.say(of).split('.')) : read.scope.on;
      },
      bases: (node) => [field(node, 'protocol')].flatMap((at) => at ?? []),
    },
    function_definition: Object.assign(
      (node: CodeNode, read: Reader) => {
        const name = field(node, 'name');
        if (!name) return;
        const kind = typeof functionRule.kind === 'function' ? functionRule.kind(node, read) : undefined;
        read.box(
          node,
          name,
          kind === 'component' ? 'component' : 'function',
          functionRule,
          field(node, 'body'),
        );
      },
      { rule: functionRule },
    ),
    callback: (node, read) => {
      const head = real(field(node, 'value'))[0];
      const left = head?.type === 'binary_expression' ? field(head, 'left') : head;
      const name = left?.type === 'call_expression' ? field(left, 'function') : undefined;
      const count = real(field(left, 'arguments')).length;
      if (name) read.announce(name, 'function', { takes: [count, count] });
    },
  },
  imports: {
    import_statement: (node, read) => {
      const word = /^\w+/.exec(read.say(node))?.[0];
      const [first] = real(node);
      if (!first || word === 'require') return [];
      const pair = node.children
        .flatMap((child) => (child.type === 'keywords' ? real(child) : []))
        .find((one) => /^as:/.test(read.say(field(one, 'key'))));
      const said = pair && read.say(field(pair, 'value'));
      const on = (read.scope.on?.path ?? []).join('.');
      const whole = (text: string) =>
        text
          .replace(/^__MODULE__/, on)
          .split('.')
          .filter(Boolean);
      if (first.type === 'dot') {
        const before = whole(read.say(field(first, 'left')));
        return real(field(first, 'right')).map((one) => ({ path: [...before, ...whole(read.say(one))] }));
      }
      const path = whole(read.say(first));
      const item: Omit<Import, 'scope'> = { path };
      if (word === 'alias') return [{ ...item, ...(said ? { as: said } : {}) }];
      if (word === 'use') {
        read.use({ k: 'name', path: [...path, '__using__'] }, 'calls', first);
        return [{ ...item, all: true }];
      }
      return [{ ...item, all: true }];
    },
  },
  params: (at, read) => paramsOf(at, read),
  ex: {
    identifier: (node, read) => read.localNamed(read.say(node)) ?? UNKNOWN,
    attribute: (node, read) => {
      read.walk(field(node, 'value'));
      return UNKNOWN;
    },
    attribute_name: () => UNKNOWN,
    member_expression: (node, read) => {
      read.walk(field(node, 'object'));
      return UNKNOWN;
    },
    call_expression: (node, read) => {
      const fn = field(node, 'function');
      const list = field(node, 'arguments');
      const block = field(node, 'block');
      if (!fn || (fn.type === 'identifier' && (scopes.length > 0 || !read.isInFunction) && route(node, read)))
        return UNKNOWN;
      // `test "adds" do ... end` hands over one thing more.
      const args = list && block ? { ...list, children: [...list.children, block] } : list;
      const of = fn.type === 'member_expression' ? field(fn, 'object') : undefined;
      const name = of ? field(fn, 'property') : fn;
      if (fn.type === 'identifier') {
        const said = read.say(fn);
        const isOwn = !/^(quote|unquote|assert|refute|is_\w+|test|describe|setup)$/.test(said);
        read.called(isOwn ? { k: 'name', path: [said] } : UNKNOWN, args, fn);
      } else if (
        of &&
        name &&
        /^(alias|identifier)$/.test(of.type) &&
        /^(\p{Lu}|__MODULE__)/u.test(read.say(of))
      )
        read.called({ k: 'name', path: moduleOf(read.say(of), read, read.say(name)) }, args, name);
      else {
        read.walk(of ?? fn);
        read.walk(args);
      }
      return UNKNOWN;
    },
    map: (node, read) => {
      const kind = node.children.find((child) => child.type === 'struct');
      const said = read.say(kind);
      if (kind && /^[A-Z_]/.test(said)) read.use({ k: 'name', path: moduleOf(said, read) }, 'creates', kind);
      read.walkAll(node.children.filter((child) => child !== kind));
      return UNKNOWN;
    },
    pair: (node, read) => {
      read.walk(field(node, 'value'));
      return UNKNOWN;
    },
    sigil: (node, read) => {
      if (/^~H/.test(read.say(node))) template(node, read);
      else read.walkAll(node.children);
      return UNKNOWN;
    },
    capture: (node, read) => {
      const body = field(node, 'body');
      const text = read.say(body);
      const [, module, name = '', count] =
        /^(?:([A-Z_][\w.]*)\.)?([a-z_]\w*[?!]?)\s*\/\s*(\d+)$/.exec(text) ?? [];
      if (body && name) {
        const from = body.start + (module ? module.length + 1 : 0);
        const site = { type: 'identifier', start: from, end: from + name.length, children: [] };
        read.use(
          { k: 'name', path: module ? moduleOf(module, read, name) : [name] },
          'uses',
          site,
          Number(count),
        );
      } else read.walk(body);
      return UNKNOWN;
    },
    match: (node, read) => {
      const value = field(node, 'right');
      const left = field(node, 'left');
      const is = read.ex(value);
      if (read.isInFunction) bind(left, read);
      return is;
    },
    arrow: (node, read) => {
      read.walk(field(node, 'right'));
      bind(field(node, 'left'), read);
      return UNKNOWN;
    },
    for_statement: (node, read) => {
      read.within(() => {
        read.walk(field(node, 'right'));
        bind(field(node, 'left'), read);
        for (const child of node.children) if (!child.field) read.walk(child);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    case_clause: (node, read) => {
      read.within(() => {
        const pattern = field(node, 'pattern');
        const guarded =
          pattern?.type === 'binary_expression' &&
          /^\s*when\b/.test(read.tree.text.slice(field(pattern, 'left')?.end ?? 0, pattern.end));
        bind(guarded ? field(pattern, 'left') : pattern, read);
        if (guarded) read.walk(field(pattern, 'right'));
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    catch_block: (node, read) => {
      read.within(() => {
        for (const child of node.children)
          if (child.field === 'pattern')
            bind(child.type === 'binary_expression' ? field(child, 'left') : child, read);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    clause: (node, read) => {
      read.within(() => {
        bind(field(node, 'parameters'), read);
        read.walk(field(node, 'guard'));
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    anonymous_function: (node, read) => {
      read.within(() => {
        bind(field(node, 'parameters'), read);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
  },
  common: list('new get put add init start call cast update delete create list run'),
  steps: { givesLast: true, step, say, known },
};

const moduleOf = (text: string, read: Reader, ...rest: string[]) => {
  const on = (read.scope.on?.path ?? []).join('.');
  return [...text.replace(/^__MODULE__/, on).split('.'), ...rest].filter(Boolean);
};
/** `%Tea{} = tea` is `tea`, `opts \\ []` may be left out. */
function paramsOf(at: CodeNode, read: Reader): ReturnType<Spec['params']> {
  const nameIn = (node: CodeNode | undefined): string | undefined => {
    if (!node || /^(struct|keyword|call_expression|attribute_name)$/.test(node.type)) return undefined;
    if (node.type === 'identifier') return read.say(node);
    if (node.type === 'match') return nameIn(field(node, 'right')) ?? nameIn(field(node, 'left'));
    for (const child of real(node)) {
      const name = nameIn(child);
      if (name) return name;
    }
    return undefined;
  };
  return real(at).map((child) => {
    const isOptional = child.type === 'binary_expression' && read.say(child).includes('\\\\');
    return {
      name: nameIn(child) ?? (/^:?(\w+)$/.exec(read.say(child))?.[1] || 'value'),
      optional: isOptional,
    };
  });
}

const ERROR: Say = { t: 'call', fn: { t: 'name', name: 'Error' }, args: [], made: true };

function step(node: CodeNode, steps: CommonSteps): Step[] | undefined {
  const base = steps.base(node);
  switch (node.type) {
    case 'match': {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const names = steps.namesIn(left).filter((name) => !name.startsWith('_'));
      if (names.length === 0) return right ? steps.does(node, steps.say(right)) : [];
      const isWhole = right && /^(switch|if|with|try|for)_statement$/.test(right.type);
      return [
        ...(isWhole ? steps.own(right) : []),
        { ...base, s: 'make', names, from: isWhole ? undefined : right && steps.say(right), taken: false },
      ].filter((one) => !isWhole || one.s !== 'make') as Step[];
    }
    case 'arrow': {
      const right = field(node, 'right');
      return [
        {
          ...base,
          s: 'make',
          names: steps.namesIn(field(node, 'left')).filter((name) => !name.startsWith('_')),
          from: right && steps.say(right),
          taken: false,
        },
      ];
    }
    case 'with_statement': {
      const other = field(node, 'alternative');
      const first = node.children.filter((child) => !child.field).flatMap((child) => steps.own(child));
      const then = steps.body(field(node, 'body'), true);
      if (!other) return [...first, ...then];
      const failed: Step = {
        ...steps.base(other),
        s: 'switch',
        on: { t: 'phrase', words: 'what went wrong' },
        cases: casesOf(other, steps),
      };
      return [
        {
          ...base,
          s: 'try',
          body: [...first, ...then],
          caught: { range: steps.range(other), body: [failed] },
        },
      ];
    }
    case 'switch_statement': {
      const on = field(node, 'value');
      return [
        { ...base, s: 'switch', on: on ? steps.say(on) : ERROR, cases: casesOf(field(node, 'body'), steps) },
      ];
    }
    case 'receive_statement':
      return [
        {
          ...base,
          s: 'switch',
          waits: true,
          on: { t: 'phrase', words: 'what comes in' },
          cases: casesOf(field(node, 'body'), steps),
        },
      ];
    case 'case_body':
      return [
        { ...base, s: 'switch', on: { t: 'phrase', words: 'what it gets' }, cases: casesOf(node, steps) },
      ];
    case 'clauses':
      return clausesFrom(node.children, node, steps);
    case 'raise_statement': {
      const args = real(node);
      const text = args.find((child) => child.type === 'string');
      const [first] = args;
      return [
        {
          ...base,
          s: 'throw',
          what: text
            ? { t: 'call', fn: { t: 'name', name: 'Error' }, args: [steps.say(text)] }
            : first?.type === 'alias'
              ? { t: 'call', fn: { t: 'name', name: steps.code(first) }, args: [], made: true }
              : undefined,
        },
      ];
    }
    case 'call_expression': {
      // `teas |> sort() |> take(3) |> show()` is done one after the other.
      const stages: CodeNode[] = [];
      for (let at: CodeNode | undefined = node; at?.type === 'call_expression'; at = pipedInto(at))
        stages.unshift(at);
      if (stages.length < 3) return undefined;
      return stages.flatMap((stage) => {
        const fn = field(stage, 'function') ?? stage;
        const args = real(field(stage, 'arguments')).filter((child) => child.start >= fn.start);
        const start = stage === stages[0] ? stage.start : fn.start;
        const whole = stage === stages[0] ? steps.say(stage) : call(fn, args, steps);
        return [{ range: steps.range({ ...stage, start }), gap: false, s: 'do' as const, what: whole }];
      });
    }
    default:
      return undefined;
  }
}
/** One clause after the other: what it has to be like, or a question when there's a `when`. */
function clausesFrom(all: CodeNode[], whole: CodeNode, steps: CommonSteps): Step[] {
  const [first, ...rest] = all;
  if (!first) return [];
  const body = (one: CodeNode) => steps.body(field(one, 'body'), true);
  const guard = field(first, 'guard');
  if (guard) {
    const no = clausesFrom(rest, whole, steps);
    const more = rest[0] && { noRange: steps.range({ ...rest[0], end: whole.end }) };
    return [
      {
        ...steps.base({ ...first, end: whole.end }),
        s: 'if',
        cond: steps.say(guard),
        yes: body(first),
        yesRange: steps.range(first),
        no,
        ...more,
      },
    ];
  }
  const values = (one: CodeNode) =>
    real(field(one, 'parameters'))
      .filter(
        (child) =>
          child.type !== 'identifier' && !(child.type === 'match' && field(child, 'left')?.type !== 'tuple'),
      )
      .map((child) => steps.say(child))
      .slice(0, 1);
  if (rest.length === 0 && values(first).length === 0) return body(first);
  const guarded = rest.findIndex((one) => field(one, 'guard'));
  const same = guarded < 0 ? all : all.slice(0, guarded + 1);
  const cases = same.map((one) => ({ range: steps.range(one), values: values(one), body: body(one) }));
  if (guarded >= 0) {
    const others = all.slice(guarded + 1);
    const start = others[0] ?? first;
    cases.push({
      range: steps.range({ ...start, end: whole.end }),
      values: [],
      body: clausesFrom(others, whole, steps),
    });
  }
  return [
    {
      ...steps.base({ ...first, end: whole.end }),
      s: 'switch',
      on: { t: 'phrase', words: 'what it gets' },
      cases,
    },
  ];
}
/** What stands before the last `|>`. */
function pipedInto(call: CodeNode): CodeNode | undefined {
  const [first] = field(call, 'arguments')?.children ?? [];
  const fn = field(call, 'function');
  return first && fn && first.end <= fn.start ? first : undefined;
}
const casesOf = (body: CodeNode | undefined, steps: CommonSteps) =>
  (body?.children ?? [])
    .filter((child) => child.type === 'case_clause')
    .map((one) => {
      const pattern = field(one, 'pattern');
      const isRest = !pattern || pattern.type === 'identifier';
      return {
        range: steps.range(one),
        values: isRest ? [] : [steps.say(pattern)],
        body: steps.body(field(one, 'body'), true),
      };
    });

function call(fn: CodeNode, args: CodeNode[], steps: CommonSteps): Say {
  const said = args.flatMap((arg) =>
    arg.type === 'keywords'
      ? real(arg).map((pair) => steps.say(field(pair, 'value') ?? pair))
      : [steps.say(arg)],
  );
  const own = known(steps.code(fn), args, steps);
  if (own) return own;
  const name = steps.code(fn).replace(/[?!]$/, '');
  // `Enum.sort` sorts, whoever's name stands in front.
  const [module = '', what] = name.includes('.')
    ? [name.slice(0, name.lastIndexOf('.')), name.slice(name.lastIndexOf('.') + 1)]
    : ['', name];
  const last = module.split('.').pop() ?? '';
  if (/^(new|new!|build)$/.test(what ?? '') && last)
    return { t: 'call', fn: { t: 'name', name: last }, args: said, made: true };
  if (!module || /^(Enum|Map|List|String|Keyword|Stream|Kernel|MapSet|__MODULE__)$/.test(last))
    return { t: 'call', fn: { t: 'name', name: what ?? name }, args: said };
  return { t: 'call', fn: { t: 'member', of: { t: 'name', name: last }, name: what ?? name }, args: said };
}
function known(name: string, _args: CodeNode[], _steps: CommonSteps): Say | undefined {
  if (/^IO\.(puts|inspect|write)$/.test(name)) return { t: 'phrase', words: 'Print a message' };
  const level = /^Logger\.(\w+)$/.exec(name)?.[1];
  if (level)
    return {
      t: 'phrase',
      words: level === 'error' ? 'Log an error' : /^warn/.test(level) ? 'Log a warning' : 'Log a message',
    };
  return undefined;
}
function say(node: CodeNode, steps: CommonSteps): Say | undefined {
  switch (node.type) {
    case 'atom':
      return { t: 'name', name: steps.code(node).replace(/^:"?|"$/g, '') };
    case 'alias':
      return { t: 'name', name: steps.code(node).split('.').pop() ?? '' };
    case 'attribute_name':
      return { t: 'name', name: steps.code(node).slice(1) };
    case 'tuple': {
      const all = real(node);
      const [first, second] = all;
      if (first?.type !== 'atom') return { t: 'list', items: all.map((child) => steps.say(child)) };
      const word = steps.code(first);
      if (word === ':error') return ERROR;
      if (/^:(ok|reply|noreply|cont|halt|stop)$/.test(word) && second && second.type !== 'atom')
        return steps.say(second);
      return steps.say(second?.type === 'atom' ? second : first);
    }
    case 'match': {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      return right?.type === 'identifier' && left ? steps.say(left) : right && steps.say(right);
    }
    case 'map': {
      const kind = node.children.find((child) => child.type === 'struct');
      if (kind) {
        const name = steps.code(kind).split('.').pop() ?? '';
        return {
          t: 'call',
          fn: { t: 'name', name: name === '__MODULE__' ? steps.selfName.split('.').pop() || 'one' : name },
          args: [],
          made: true,
        };
      }
      const pairs = node.children
        .flatMap((child) => child.children)
        .flatMap((child) => (child.type === 'keywords' ? child.children : [child]));
      const [whole] = pairs;
      if (whole?.type === 'binary_expression' && field(whole, 'right')?.type === 'keywords') {
        const of = field(whole, 'left');
        return { t: 'call', fn: { t: 'name', name: 'update' }, args: of ? [steps.say(of)] : [] };
      }
      return {
        t: 'object',
        keys: pairs.flatMap((pair) =>
          pair.type === 'pair' ? [steps.code(field(pair, 'key')).replace(/:\s*$/, '')] : [],
        ),
      };
    }
    case 'call_expression': {
      const fn = field(node, 'function');
      return fn && call(fn, real(field(node, 'arguments')), steps);
    }
    case 'member_expression': {
      const [of, name] = [field(node, 'object'), field(node, 'property')];
      return of && name ? { t: 'member', of: steps.say(of), name: steps.code(name) } : undefined;
    }
    case 'capture': {
      const text = steps.code(field(node, 'body'));
      const name = /([a-z_]\w*)[?!]?\s*\/\s*\d+$/.exec(text)?.[1];
      return name ? { t: 'name', name } : { t: 'function', params: [], body: [], range: steps.range(node) };
    }
    case 'sigil':
      return /^~H/.test(steps.code(node))
        ? { t: 'phrase', words: 'Show the page' }
        : { t: 'text', value: steps.code(node).slice(3, -1) };
    case 'charlist':
      return { t: 'text', value: steps.code(node).slice(1, -1) };
    default:
      return undefined;
  }
}

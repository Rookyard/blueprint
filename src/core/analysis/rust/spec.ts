/** What Rust looks like to the common reader. */

import {
  type CommonSteps,
  type Ex,
  type Import,
  lastName,
  NOTHING,
  type Reader,
  type Spec,
  type Ty,
  UNKNOWN,
} from '../common';
import type { Say } from '../parts/model';
import { type CodeNode, field } from '../tree';
import { absolute, moduleOf } from './crates';

const list = (text: string) => new Set(text.split(/\s+/));
const isPublic = (node: CodeNode) => node.children.some((child) => child.type === 'visibility_modifier');
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');

/** `Vec::<u8>::new` is `Vec`, `new`. */
function pathOf(node: CodeNode | undefined, read: Reader): string[] | undefined {
  if (!node) return [];
  if (node.children.length === 0) return [read.say(node)];
  if (/^scoped_/.test(node.type)) {
    const [path, name] = [pathOf(field(node, 'path'), read), pathOf(field(node, 'name'), read)];
    return path && name && [...path, ...name];
  }
  const inner =
    field(node, 'type') ??
    field(node, 'function') ??
    (/^(bracketed|qualified)_type$/.test(node.type) ? node.children[0] : undefined);
  return inner && pathOf(inner, read);
}

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'type_identifier':
    case 'identifier':
    case 'primitive_type':
    case 'scoped_type_identifier':
    case 'scoped_identifier': {
      const path = pathOf(node, read);
      return path && read.known(path);
    }
    case 'generic_type': {
      const base = type(field(node, 'type') ?? node, read);
      const args = real(field(node, 'type_arguments')).flatMap((child) => read.type(child) ?? []);
      return base && { ...base, args };
    }
    case 'reference_type':
    case 'pointer_type':
      return read.type(field(node, 'type'));
    case 'dynamic_type':
    case 'abstract_type':
      return read.type(field(node, 'trait'));
    case 'bounded_type':
      return node.children.flatMap((child) => read.type(child) ?? [])[0];
    case 'array_type': {
      const inner = read.type(field(node, 'element'));
      return { path: ['[]'], args: inner ? [inner] : [] };
    }
    case 'function_type': {
      const gives = read.type(field(node, 'return_type'));
      return { path: ['fn'], calls: true, args: gives ? [gives] : [] };
    }
    default:
      return undefined;
  }
}

/** `use a::{b, c as d, e::*}` as one line each. */
function brought(node: CodeNode | undefined, before: string[], read: Reader): Array<Omit<Import, 'scope'>> {
  if (!node) return [];
  switch (node.type) {
    case 'scoped_use_list':
      return brought(field(node, 'list'), [...before, ...(pathOf(field(node, 'path'), read) ?? [])], read);
    case 'use_list':
      return node.children.flatMap((child) => brought(child, before, read));
    case 'use_as_clause':
      return brought(field(node, 'path'), before, read).map((item) => ({
        ...item,
        as: read.say(field(node, 'alias')),
      }));
    case 'use_wildcard':
      return [{ path: [...before, ...(pathOf(node.children[0], read) ?? [])], all: true }];
    case 'self':
      return [{ path: before.length > 0 ? before : ['self'] }];
    case 'comment':
      return [];
    default: {
      const path = pathOf(node, read);
      return path ? [{ path: [...before, ...path] }] : [];
    }
  }
}

/** Names that a pattern makes. Names in it that start with a capital are something to compare with. */
function namesIn(node: CodeNode | undefined, read: Reader): CodeNode[] {
  if (!node) return [];
  if (node.type === 'identifier' || node.type === 'shorthand_field_identifier')
    return /^\p{Lu}/u.test(read.say(node)) ? [] : [node];
  return node.children.filter((child) => child.field !== 'type').flatMap((child) => namesIn(child, read));
}
/** `Some(tea)` holds what the value holds. What's in someone's own enum isn't known. */
function bindPattern(node: CodeNode | undefined, is: Ex, read: Reader, isEach = false) {
  if (!node) return;
  const inner = node.type === 'match_pattern' ? node.children[0] : node;
  const opened = inner?.type === 'tuple_struct_pattern' ? read.say(field(inner, 'type')) : undefined;
  const isKnown =
    inner && (opened === 'Some' || opened === 'Ok' || (!opened && !/struct_pattern/.test(inner.type)));
  read.bind(namesIn(inner, read), isKnown ? is : UNKNOWN, isEach);
}

const LIBRARY_MACROS =
  list(`println print eprintln eprint format write writeln panic assert assert_eq assert_ne
  debug_assert debug_assert_eq debug_assert_ne vec todo unimplemented unreachable matches dbg include_str include_bytes
  include concat env option_env stringify line file column cfg module_path compile_error thread_local info warn error
  debug trace log json select join try_join anyhow bail ensure hashmap lazy_static bitflags quote`);

/** What's inside a macro is only words and brackets, so calls are put together from those. */
function tokens(node: CodeNode | undefined, read: Reader) {
  const nodes = node?.children ?? [];
  const { text } = read.tree;
  const between = (a: CodeNode, b: CodeNode | undefined) =>
    b ? text.slice(a.end, b.start).replace(/\s+/g, '') : '?';
  for (let i = 0; i < nodes.length; i++) {
    const first = nodes[i];
    if (!first) continue;
    if (first.type === 'token_tree') {
      tokens(first, read);
      continue;
    }
    if (!/^(identifier|type_identifier|self|crate|super|metavariable|primitive_type)$/.test(first.type))
      continue;
    let end = i;
    const path = [read.say(first)];
    while (between(nodes[end]!, nodes[end + 1]) === '::' && nodes[end + 1]?.type !== 'token_tree')
      path.push(read.say(nodes[++end]));
    let last = nodes[end]!;
    let next = nodes[end + 1];
    const isMacro = between(last, next) === '!' && next?.type === 'token_tree';
    const sign = next ? between(last, next) : '';
    const opens = (at: CodeNode | undefined) => (at?.type === 'token_tree' ? text[at.start] : undefined);
    if (isMacro) {
      if (!LIBRARY_MACROS.has(path[path.length - 1] ?? '')) read.use({ k: 'name', path }, 'calls', last);
      i = end;
      continue;
    }
    // `name: value` and `name = value` only give something a name.
    if (path.length === 1 && /^[:=]$/.test(sign)) continue;
    let ex: Ex;
    const calls = () => sign === '' && next !== undefined && opens(next) === '(' && last.end === next.start;
    if (calls()) {
      ex = read.called(quiet(path, last, read), undefined, last);
      tokens(next, read);
      end++;
    } else if (opens(next) === '{' && /^\p{Lu}/u.test(path[path.length - 1] ?? '')) {
      ex = read.made({ path }, [], last);
      tokens(next, read);
      end++;
    } else ex = path.length === 1 && path[0] === 'self' ? quiet(path, last, read) : read.named(path, last);
    // `.add(tea).total()`
    for (;;) {
      last = nodes[end]!;
      next = nodes[end + 1];
      if (!next || next.type !== 'identifier' || between(last, next) !== '.') break;
      ex = { k: 'member', of: ex, name: read.say(next) };
      const args = nodes[end + 2];
      end++;
      if (opens(args) !== '(' || args?.start !== next.end) continue;
      ex = read.called(ex, undefined, next);
      tokens(args, read);
      end++;
    }
    i = end;
  }
}
/** The value without a wire of its own, because what's done with it says more. */
function quiet(path: string[], site: CodeNode, read: Reader): Ex {
  const { uses } = read.module;
  const count = uses.length;
  const ex = read.named(path, site);
  uses.length = count;
  return ex;
}

const inner = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = real(node).filter((child) => child.type !== 'mutable_specifier');
  const ex = read.ex(first);
  read.walkAll(rest);
  return ex;
};

export const spec: Spec = {
  id: 'rust',
  joiner: '::',
  self: ['self'],
  selfType: 'Self',
  before: ['attribute_item'],
  skip: ['attribute_item', 'inner_attribute_item', 'where_clause', 'type_arguments', 'lifetime'],
  scopes: ['block', 'if_expression', 'while_expression', 'for_expression', 'match_arm'],
  type,
  spaceOf: moduleOf,
  absolute,
  packageOf: ({ path }) => {
    const [first = ''] = path ?? [];
    return /^(std|core|alloc|crate|self|super|Self)$/.test(first) || /^\p{Lu}/u.test(first)
      ? undefined
      : first;
  },
  boxes: {
    function_item: {
      kind: 'function',
      isExported: isPublic,
      isAsync: (node, read) =>
        /\basync\b/.test(read.say(node.children.find((c) => c.type === 'function_modifiers'))),
    },
    function_signature_item: { kind: 'function' },
    struct_item: {
      kind: 'class',
      isExported: isPublic,
      fields: (node) =>
        real(field(node, 'body')).flatMap((child) => {
          const name = field(child, 'name');
          return child.type === 'field_declaration' && name ? [{ name, type: field(child, 'type') }] : [];
        }),
    },
    union_item: { kind: 'class', isExported: isPublic },
    enum_item: { kind: 'type', isExported: isPublic },
    trait_item: {
      kind: 'type',
      isExported: isPublic,
      bases: (node) => real(field(node, 'bounds')).filter((child) => child.type !== 'lifetime'),
    },
    impl_item: {
      kind: 'more',
      on: (node, read) => read.type(field(node, 'type')),
      bases: (node) => [field(node, 'trait')].flatMap((at) => at ?? []),
    },
    // Inside a trait it only fills in a name.
    type_item: {
      kind: (node) =>
        node.parent?.type === 'declaration_list' && node.parent.parent?.type !== 'mod_item'
          ? undefined
          : 'type',
      type: (node) => field(node, 'type'),
      isExported: isPublic,
    },
    const_item: { kind: 'value', isExported: isPublic },
    static_item: { kind: 'value', isExported: isPublic },
    macro_definition: {
      kind: 'function',
      params: () => undefined,
      signature: (node, read) => `macro_rules! ${read.say(field(node, 'name'))}`,
      isExported: (node, read) =>
        /#\[macro_export/.test(read.tree.text.slice(Math.max(0, node.start - 200), node.start)),
      body: (node) => {
        const rules = node.children.filter((child) => child.type === 'macro_rule');
        const [first] = rules;
        return (
          first && { type: 'macro_rules', start: first.start, end: node.end, children: rules, parent: node }
        );
      },
    },
    mod_item: (node, read) => {
      const name = read.say(field(node, 'name'));
      const body = field(node, 'body');
      if (body) read.space([name], body.children, true);
      else read.module.imports.push({ path: ['self', name], isQuiet: true, scope: read.scope });
    },
  },
  imports: {
    use_declaration: (node, read) =>
      brought(field(node, 'argument'), [], read).map((item) =>
        isPublic(node) ? { ...item, isPublic: true } : item,
      ),
    extern_crate_declaration: () => [],
  },
  params: (at, read) =>
    real(at).flatMap((child) => {
      if (child.type !== 'parameter') return [];
      const written = field(child, 'type');
      const ty = written && read.type(written);
      return namesIn(field(child, 'pattern'), read).map((name) => ({
        name: read.say(name),
        type: read.flat(written),
        ty,
      }));
    }),
  generics: (node, read) => {
    const found: Record<string, Ty | undefined> = {};
    const add = (name: CodeNode | undefined, bounds: CodeNode | undefined) => {
      if (name) found[read.say(name)] ??= real(bounds).flatMap((bound) => read.type(bound) ?? [])[0];
    };
    for (const child of real(field(node, 'type_parameters')))
      add(field(child, 'name'), field(child, 'bounds'));
    const where = node.children.find((child) => child.type === 'where_clause');
    for (const child of real(where)) add(field(child, 'left'), field(child, 'bounds'));
    return found;
  },
  ex: {
    identifier: (node, read) => read.named([read.say(node)], node),
    self: (node, read) => read.named(['self'], node),
    scoped_identifier: (node, read) => read.named(pathOf(node, read), lastName(node)),
    generic_function: (node, read) => read.ex(field(node, 'function')),
    field_expression: (node, read) => read.member(field(node, 'value'), field(node, 'field')),
    call_expression: (node, read) => {
      const fn = field(node, 'function');
      const args = field(node, 'arguments');
      // `Some(cart)` and `Box::new(cart)` are still the cart.
      if (/^(Some|Ok|(Box|Rc|Arc|RefCell|Cell|Mutex|RwLock|Pin)::new)$/.test(read.say(fn))) {
        const [only, ...rest] = real(args);
        const ex = read.ex(only);
        read.walkAll(rest);
        return ex;
      }
      return read.call(fn, args);
    },
    struct_expression: (node, read) => {
      const name = field(node, 'name');
      return read.made(
        name && read.type(name),
        [field(node, 'body')].flatMap((at) => at ?? []),
        name ?? node,
      );
    },
    field_initializer: (node, read) => read.ex(field(node, 'value')),
    macro_invocation: (node, read) => {
      const name = field(node, 'macro');
      const said = read.say(name);
      if (name && !LIBRARY_MACROS.has(said.split('::').pop() ?? said))
        read.use({ k: 'name', path: pathOf(name, read) ?? [said] }, 'calls', lastName(name));
      tokens(
        node.children.find((child) => child.type === 'token_tree'),
        read,
      );
      return UNKNOWN;
    },
    macro_rule: (node, read) => {
      tokens(field(node, 'right'), read);
      return UNKNOWN;
    },
    closure_expression: (node, read) => {
      const names = real(field(node, 'parameters')).flatMap((child) => {
        const written = child.type === 'parameter' ? field(child, 'type') : undefined;
        const ty = written && read.type(written);
        const own = namesIn(child.type === 'parameter' ? field(child, 'pattern') : child, read);
        return own.map((name) => ({ name: read.say(name), ty }));
      });
      return read.closure(names, field(node, 'body'));
    },
    let_declaration: (node, read) => {
      const value = read.ex(field(node, 'value'));
      const written = field(node, 'type');
      const ty = written && read.type(written);
      read.walk(field(node, 'alternative'));
      // `let teas: Vec<_> = ...` says less than what's behind it.
      const isKnown = ty && !(value.k !== 'unknown' && /_/.test(read.say(written).replace(/\w+_\w+/g, '')));
      bindPattern(field(node, 'pattern'), isKnown ? { k: 'typed', type: ty } : value, read);
      return UNKNOWN;
    },
    let_condition: (node, read) => {
      bindPattern(field(node, 'pattern'), read.ex(field(node, 'value')), read);
      return UNKNOWN;
    },
    match_expression: (node, read) => {
      const value = read.ex(field(node, 'value'));
      for (const arm of real(field(node, 'body'))) {
        read.within(() => {
          const pattern = field(arm, 'pattern');
          bindPattern(pattern, value, read);
          read.walk(field(pattern, 'condition'));
          read.walk(field(arm, 'value'));
        });
      }
      return UNKNOWN;
    },
    for_expression: (node, read) => {
      const value = read.ex(field(node, 'value'));
      read.within(() => {
        bindPattern(field(node, 'pattern'), { k: 'each', of: value }, read, true);
        read.walk(field(node, 'body'));
      });
      return UNKNOWN;
    },
    index_expression: (node, read) => ({ k: 'each', of: inner(node, read) }),
    type_cast_expression: (node, read) => {
      read.walk(field(node, 'value'));
      const ty = read.type(field(node, 'type'));
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    parenthesized_expression: inner,
    reference_expression: inner,
    try_expression: inner,
    await_expression: inner,
    unary_expression: inner,
  },
  wrappers:
    list(`Box Rc Arc Option Result RefCell Cell Mutex RwLock Ref RefMut MutexGuard RwLockReadGuard RwLockWriteGuard
    Weak Cow Pin OnceCell OnceLock LazyLock Lazy ManuallyDrop UnsafeCell NonNull JoinHandle`),
  same: list(`clone unwrap expect unwrap_or unwrap_or_default unwrap_or_else as_ref as_mut as_deref as_deref_mut borrow
    borrow_mut lock read write iter iter_mut into_iter to_owned cloned copied ok ok_or ok_or_else map_err context
    with_context upgrade downgrade filter rev skip take enumerate chain as_slice as_mut_slice to_vec peekable values
    values_mut into_values drain collect into_inner get_or_insert_with step_by take_while skip_while inspect or_insert
    or_default or_insert_with entry flatten`),
  one: list(`first last get get_mut pop next nth find remove min_by_key max_by_key min_by max_by front back pop_front
    pop_back peek swap_remove first_mut last_mut next_back`),
  common:
    list(`new default from into try_from try_into fmt eq ne cmp partial_cmp hash drop main init get set push pop insert
    remove len is_empty contains contains_key iter next write read flush close open send recv join map map_err and_then
    or_else filter fold sum count any all position extend append clear retain sort sort_by reverse split trim parse lines
    chars bytes to_string as_str as_bytes starts_with ends_with replace format min max abs sqrt pow floor ceil round poll
    spawn sleep await_ready build call apply exists path name id deref deref_mut index add sub mul div neg not Some None Ok
    Err drop swap take replace mem unwrap_err is_some is_none is_ok is_err start end run update
    to_string_lossy status connect shutdown is_write_vectored uri request headers body method output args arg env stdout
    stderr stdin wait kill timeout abort bind listen accept seek metadata display extension parent file_name`),
  steps: {
    givesLast: true,
    isQuiet: (node, steps) => /^Ok\(\s*\(\)\s*\)$|^\(\)$/.test(steps.code(node)),
    step: (node, steps) => {
      const base = steps.base(node);
      switch (node.type) {
        case 'let_declaration': {
          const value = field(node, 'value');
          const other = field(node, 'alternative');
          const names = steps.namesIn(field(node, 'pattern')).filter((name) => !/^\p{Lu}/u.test(name));
          if (names.length === 0) return value ? steps.does(node, steps.say(value)) : [];
          const from = value && steps.say(value);
          return [
            { ...base, s: 'make', names, from, taken: false },
            ...(other && value
              ? [
                  {
                    ...steps.base(other),
                    s: 'if' as const,
                    cond: { t: 'pair' as const, op: '==', a: steps.say(value), b: NOTHING },
                    yes: steps.body(other),
                    yesRange: steps.range(other),
                    no: [],
                  },
                ]
              : []),
          ];
        }
        case 'return_expression': {
          const value = node.children[0];
          const failed = value && failure(value, steps);
          if (failed) return [{ ...base, s: 'throw', what: failed.what }];
          if (value && /^Ok\(\s*\(\)\s*\)$/.test(steps.code(value))) return [{ ...base, s: 'return' }];
          return undefined;
        }
        case 'macro_invocation': {
          const name = steps.code(field(node, 'macro')).split('::').pop() ?? '';
          const said = steps.code(node.children.find((child) => child.type === 'token_tree'));
          const text = /^[([{]\s*"([^"{}]+)"/.exec(said)?.[1];
          const error: Say | undefined = text
            ? { t: 'call', fn: { t: 'name', name: 'Error' }, args: [{ t: 'text', value: text }] }
            : undefined;
          if (/^(panic|bail|todo|unimplemented|unreachable)$/.test(name))
            return [{ ...base, s: 'throw', what: error }];
          return undefined;
        }
        case 'call_expression': {
          const failed = failure(node, steps);
          return failed ? [{ ...base, s: 'throw', what: failed.what }] : undefined;
        }
        case 'unsafe_block':
          return steps.body(node.children[0]);
        case 'macro_rule':
          return [];
        default:
          return undefined;
      }
    },
    say: (node, steps) => {
      switch (node.type) {
        case 'let_condition': {
          const value = field(node, 'value');
          const pattern = steps.code(field(node, 'pattern'));
          if (/^Err\b/.test(pattern)) return { t: 'phrase', words: 'that failed' };
          if (/^Ok\b/.test(pattern)) return { t: 'phrase', words: 'that worked' };
          const is = value ? steps.say(value) : NOTHING;
          if (/^Some\b/.test(pattern)) return { t: 'pair', op: '!=', a: is, b: NOTHING };
          if (/^None$/.test(pattern)) return { t: 'pair', op: '==', a: is, b: NOTHING };
          const kind = field(field(node, 'pattern'), 'type');
          return kind ? { t: 'type', of: is, name: steps.code(lastName(kind)) } : is;
        }
        case 'match_pattern':
        case 'tuple_struct_pattern':
        case 'struct_pattern': {
          const kind = field(node, 'type') ?? node.children.find((child) => child.type !== 'comment');
          return kind ? steps.say(node.type === 'match_pattern' ? kind : lastName(kind)) : steps.say(node);
        }
        case 'macro_invocation': {
          const name = steps.code(field(node, 'macro')).split('::').pop() ?? '';
          if (/^e?print(ln)?$/.test(name)) return { t: 'phrase', words: 'Print a message' };
          if (/^write(ln)?$/.test(name)) return { t: 'phrase', words: 'Write a message' };
          if (/^(info|debug|trace|log|dbg)$/.test(name)) return { t: 'phrase', words: 'Log a message' };
          if (/^(warn|error)$/.test(name))
            return { t: 'phrase', words: name === 'warn' ? 'Log a warning' : 'Log an error' };
          if (/^(debug_)?assert(_eq|_ne)?$|^ensure$/.test(name))
            return { t: 'phrase', words: 'Make sure it is right' };
          if (name === 'vec') return { t: 'list', items: [] };
          if (name === 'format') return { t: 'other', code: '' };
          return { t: 'call', fn: { t: 'name', name }, args: [] };
        }
        case 'call_expression': {
          let fn = field(node, 'function');
          if (fn?.type === 'generic_function') fn = field(fn, 'function');
          const of = fn?.type === 'field_expression' ? field(fn, 'value') : undefined;
          const name = steps.code(field(fn, 'field'));
          if (!of) return undefined;
          // These change how something is held, not what it is.
          if (PLAIN.has(name)) return steps.say(of);
          const length: Say = { t: 'member', of: steps.say(of), name: 'length' };
          if (name === 'len') return length;
          if (name === 'is_empty') return { t: 'pair', op: '==', a: length, b: { t: 'number', value: '0' } };
          if (name === 'is_some') return { t: 'pair', op: '!=', a: steps.say(of), b: NOTHING };
          if (name === 'is_ok') return steps.say(of);
          if (name === 'is_none') return { t: 'pair', op: '==', a: steps.say(of), b: NOTHING };
          if (name === 'is_err') return { t: 'not', of: steps.say(of) };
          return undefined;
        }
        case 'range_expression': {
          const [from, to] = node.children;
          return from && to
            ? { t: 'call', fn: { t: 'name', name: 'range' }, args: [steps.say(from), steps.say(to)] }
            : undefined;
        }
        case 'type_cast_expression': {
          const value = field(node, 'value');
          return value && steps.say(value);
        }
        case 'generic_function': {
          const fn = field(node, 'function');
          return fn && steps.say(fn);
        }
        case 'block':
          return node.children.length === 1 && node.children[0] ? steps.say(node.children[0]) : undefined;
        default:
          return undefined;
      }
    },
    known: (name, args, steps) => {
      const [first] = args;
      if (/^(Some|Ok|(Box|Rc|Arc|RefCell|Cell|Mutex|RwLock|Pin|Cow)::(new|from)|String::from)$/.test(name))
        return first ? steps.say(first) : NOTHING;
      const made = /(?:^|::)(\p{Lu}\w*)(?:::<.*>)?::(new|default|from|with_capacity)$/u.exec(name);
      if (made?.[1]) {
        if (/^(Vec|HashSet|BTreeSet|VecDeque|BinaryHeap)$/.test(made[1])) return { t: 'list', items: [] };
        if (/^(HashMap|BTreeMap)$/.test(made[1])) return { t: 'object', keys: [] };
        if (made[1] === 'String') return { t: 'text', value: '' };
        return {
          t: 'call',
          fn: { t: 'name', name: made[1] },
          args: args.map((arg) => steps.say(arg)),
          made: true,
        };
      }
      if (/(^|::)drop$/.test(name) && first) return { t: 'phrase', words: `Let go of ${steps.code(first)}` };
      return undefined;
    },
  },
};

const PLAIN =
  list(`clone unwrap expect iter iter_mut into_iter to_string to_owned into as_str as_ref as_mut borrow
  borrow_mut collect cloned copied as_deref unwrap_or_default as_bytes as_slice to_vec ok enumerate context map_err
  with_context try_into`);

/** `Err(...)`, and what it says when it says something. */
function failure(node: CodeNode, steps: CommonSteps): { what?: Say } | undefined {
  if (node.type !== 'call_expression' || steps.code(field(node, 'function')) !== 'Err') return undefined;
  const said = real(field(node, 'arguments'))[0];
  if (!said || said.type === 'identifier') return {};
  const name = /::(\w+)\W*$/.exec(steps.code(said).replace(/[({].*$/s, ''))?.[1];
  return { what: name ? { t: 'call', fn: { t: 'name', name }, args: [], made: true } : steps.say(said) };
}

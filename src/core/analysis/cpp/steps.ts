/** Statements of C++ in plain words, where they're different from C's. */
import { cSteps, list, real } from '../c/spec';
import type { CommonSteps, StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';

const phrase = (words: string): Say => ({ t: 'phrase', words });
/** Calls that only say what type something is, or hand it on. */
const THROUGH =
  list(`move forward ref cref as_const addressof static_cast dynamic_cast const_cast reinterpret_cast
  static_pointer_cast dynamic_pointer_cast qobject_cast bit_cast MoveTemp Forward Cast CastChecked`);
const MAKERS =
  /^(make_(unique|shared|optional|intrusive)|allocate_shared|Make(Unique|Shared)|NewObject|CreateDefaultSubobject)$/;
const LOCKS = /^(lock_guard|scoped_lock|unique_lock|shared_lock|QMutexLocker|FScopeLock)$/;
/** What a list of the library calls something that others say in a word. */
const ALIKE: Record<string, string> = {
  push_back: 'push',
  emplace_back: 'push',
  push_front: 'unshift',
  pop_back: 'pop',
  Add: 'add',
  empty: 'isEmpty',
};

/** The last name, without what's in `<>`: `make_unique` in `std::make_unique<Cart>`. */
function nameIn(node: CodeNode | undefined): CodeNode | undefined {
  if (!node) return undefined;
  if (/^(qualified_identifier|template_\w+)$/.test(node.type)) return nameIn(field(node, 'name'));
  return node.type === 'dependent_name' ? nameIn(node.children[0]) : node;
}
function madeIn(node: CodeNode | undefined): CodeNode | undefined {
  if (node?.type === 'qualified_identifier') return madeIn(field(node, 'name'));
  const first = real(field(node, 'arguments')).find((child) => child.type === 'type_descriptor');
  return nameIn(field(first, 'type'));
}
const made = (type: CodeNode | undefined, args: CodeNode[], steps: CommonSteps): Say => ({
  t: 'call',
  fn: { t: 'name', name: steps.code(type) || 'it' },
  args: args.map((arg) => steps.say(arg)),
  made: true,
});
const isStream = (name: string) => /^(cout|cerr|clog|wcout|wcerr)$/.test(name);
/** Where `a << b << c` goes. */
function streamOf(node: CodeNode, steps: CommonSteps): string | undefined {
  let at: CodeNode | undefined = node;
  while (at?.type === 'binary_expression') {
    const [left, right]: Array<CodeNode | undefined> = [field(at, 'left'), field(at, 'right')];
    if (!left || !right || steps.signOf(at, left, right) !== '<<') return undefined;
    at = left;
  }
  const name = steps.code(nameIn(at?.type === 'call_expression' ? field(at, 'function') : at));
  return /^\w+$/.test(name) ? name : undefined;
}
/** `a` and `b` in `in >> a >> b`. */
function readInto(node: CodeNode, steps: CommonSteps): Say[] {
  const into: Say[] = [];
  let at: CodeNode | undefined = node;
  while (at?.type === 'binary_expression') {
    const [left, right]: Array<CodeNode | undefined> = [field(at, 'left'), field(at, 'right')];
    if (!left || !right || steps.signOf(at, left, right) !== '>>') return [];
    into.unshift(steps.say(right));
    at = left;
  }
  return into;
}
const nameOf = (node: CodeNode | undefined): CodeNode | undefined => {
  let at = node;
  while (at && /_declarator$/.test(at.type) && at.type !== 'structured_binding_declarator')
    at = field(at, 'declarator') ?? at.children.find((child) => /declarator|identifier/.test(child.type));
  return at;
};

export const cppSteps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'declaration': {
        const typeName = nameIn(field(node, 'type'));
        if (LOCKS.test(steps.code(typeName)))
          return [{ ...base, s: 'do', what: phrase('Wait until nobody else is in here') }];
        return fields(node, 'declarator').flatMap((at): Step[] => {
          const name = nameOf(at);
          const value = at.type === 'init_declarator' ? field(at, 'value') : field(node, 'value');
          if (!name) return [];
          const names = steps.namesIn(name);
          if (at.type === 'function_declarator') {
            const args = real(field(at, 'parameters')).filter((arg) => !field(arg, 'declarator'));
            if (args.length === 0) return [];
            return [{ ...base, s: 'make', names, from: made(typeName, args, steps), taken: false }];
          }
          if (!value) return [];
          const isMade = /_list$/.test(value.type) && typeName?.type === 'type_identifier';
          const isEmpty = isMade && real(value).length === 0;
          if (isEmpty) return [];
          const from = isMade ? made(typeName, real(value), steps) : steps.say(value);
          return [{ ...base, s: 'make', names, from, taken: names.length > 1 }];
        });
      }
      case 'for_range_loop': {
        const names = steps.namesIn(nameOf(field(node, 'declarator')));
        const of = field(node, 'right');
        const body = steps.body(field(node, 'body'));
        return of ? [{ ...base, s: 'each', names, of: steps.say(of), body }] : body;
      }
      case 'while_statement': {
        // `while (std::getline(in, line))`
        const condition = field(node, 'condition');
        const call = field(condition, 'value') ?? condition;
        if (call?.type !== 'call_expression' || steps.code(nameIn(field(call, 'function'))) !== 'getline')
          return cSteps.step?.(node, steps);
        const [of, line] = real(field(call, 'arguments'));
        if (!of || !line) return undefined;
        const body = steps.body(field(node, 'body'));
        return [{ ...base, s: 'each', names: [steps.code(line)], of: steps.say(of), body }];
      }
      case 'field_initializer': {
        const [name, values] = node.children;
        const all = real(values);
        const [first] = all;
        if (!name || !first) return [];
        const target = steps.say(nameIn(name) ?? name);
        // `Base(owner)`, as far as a name with a capital tells.
        if (/^\p{Lu}/u.test(steps.code(nameIn(name))))
          return [{ ...base, s: 'do', what: made(nameIn(name), all, steps) }];
        const value: Say =
          all.length === 1 ? steps.say(first) : { t: 'list', items: all.map((one) => steps.say(one)) };
        return [{ ...base, s: 'set', target, op: '=', value }];
      }
      case 'co_return_statement':
      case 'co_yield_statement': {
        const [value] = real(node);
        const what = value && steps.say(value);
        if (node.type === 'co_return_statement') return [{ ...base, s: 'return', what }];
        return [{ ...base, s: 'do', what: phrase('Hand out the next one') }];
      }
      case 'binary_expression': {
        const into = readInto(node, steps);
        // As a statement of its own it can't be about bits.
        if (into.length > 0) {
          const what: Say = { t: 'call', fn: { t: 'name', name: 'read' }, args: into };
          return [{ ...base, s: 'do', what: into.length > 1 ? phrase('Read the next values') : what }];
        }
        const to = streamOf(node, steps);
        if (!to) return undefined;
        const words = /err|log/.test(to) ? 'Print an error' : 'Print a message';
        return [
          {
            ...base,
            s: 'do',
            what: phrase(isStream(to) ? words : `Write to ${to.replace(/_/g, ' ').trim()}`),
          },
        ];
      }
      case 'using_declaration':
      case 'alias_declaration':
      case 'static_assert_declaration':
        return [];
      default:
        return cSteps.step?.(node, steps);
    }
  },
  say: (node, steps) => {
    switch (node.type) {
      case 'this':
        return { t: 'name', name: 'this' };
      case 'condition_clause': {
        const value = field(node, 'value');
        return value && steps.say(value);
      }
      case 'declaration': {
        const value = field(node, 'value');
        return value && steps.say(value);
      }
      case 'co_await_expression': {
        const [value] = real(node);
        return value && steps.say(value);
      }
      case 'compound_literal_expression':
        return made(nameIn(field(node, 'type')), real(field(node, 'value')), steps);
      case 'new_expression':
        return made(nameIn(field(node, 'type')), real(field(node, 'arguments')), steps);
      case 'delete_expression': {
        const last = node.children[node.children.length - 1];
        return phrase(`Give back the memory of ${steps.code(last).replace(/_+/g, ' ').trim() || 'it'}`);
      }
      case 'template_function':
      case 'template_method':
      case 'dependent_name': {
        const name = nameIn(node);
        return name && name !== node ? steps.say(name) : undefined;
      }
      case 'field_expression': {
        const name = steps.code(nameIn(field(node, 'field')));
        const of = field(node, 'argument');
        const alike = ALIKE[name];
        return alike && of ? { t: 'member', of: steps.say(of), name: alike } : undefined;
      }
      case 'call_expression': {
        const fn = field(node, 'function');
        const name = steps.code(nameIn(fn));
        const args = real(field(node, 'arguments'));
        if (MAKERS.test(name) && madeIn(fn)) return made(madeIn(fn), args, steps);
        if (THROUGH.has(name) && args[0] && fn?.type !== 'field_expression') return steps.say(args[0]);
        if (name === 'empty' && fn?.type === 'identifier' && args.length === 0)
          return { t: 'call', fn: { t: 'name', name: 'isEmpty' }, args: [] };
        // `cart.get()` and `iterator->second` are the thing itself.
        const inside = field(fn, 'field');
        const of = field(fn, 'argument');
        if (of && args.length === 0 && /^(get|value|lock|c_str|str|data)$/.test(steps.code(inside)))
          return steps.say(of);
        return undefined;
      }
      default:
        return cSteps.say?.(node, steps);
    }
  },
  known: (name, args, steps) => {
    const plain = name.replace(/^(std|::)+::/, '').replace(/<.*$/, '');
    if (/^(sort|stable_sort|reverse|shuffle)$/.test(plain) && args[0]) {
      const word = { sort: 'Sort', stable_sort: 'Sort', reverse: 'Turn around', shuffle: 'Shuffle' }[plain];
      const of = steps
        .code(args[0])
        .replace(/(\.|->)\w+\(\)$|^&/g, '')
        .replace(/_+/g, ' ')
        .trim();
      return phrase(`${word} ${of}`);
    }
    return /::|<|\.|->/.test(plain) ? undefined : cSteps.known?.(plain, args, steps);
  },
};

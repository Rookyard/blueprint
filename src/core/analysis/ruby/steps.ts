/** Statements that only Ruby writes this way, in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';

const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const argumentsOf = (node: CodeNode) => real(field(node, 'arguments'));
const EMPTY: Say = { t: 'other', code: '' };
const ZERO: Say = { t: 'number', value: '0' };
const lengthOf = (of: Say): Say => ({ t: 'member', of, name: 'length' });
const plain = (name: string) => name.replace(/^[@$]+/, '');
const EACH =
  /^(each|each_with_index|each_pair|each_value|find_each|each_entry|reverse_each|each_char|each_line|each_slice)$/;

const namesOf = (block: CodeNode | undefined, steps: CommonSteps): string[] =>
  real(field(block, 'parameters')).flatMap((one) => steps.namesIn(one));
const bodyOf = (block: CodeNode | undefined, steps: CommonSteps, isFunction = false): Step[] =>
  steps.body(field(block, 'body'), isFunction);

/** `case` with everything it's compared with, and `else`. */
function cases(node: CodeNode, steps: CommonSteps): Step {
  const on = field(node, 'value');
  const all = node.children.filter((child) => /^(when|in_clause|else)$/.test(child.type));
  return {
    ...steps.base(node),
    s: 'switch',
    on: on ? steps.say(on) : EMPTY,
    cases: all.map((one) => ({
      range: steps.range(one),
      values: fields(one, 'pattern').map((at) => steps.say(at)),
      body: one.type === 'else' ? steps.steps(one) : steps.body(field(one, 'body')),
    })),
  };
}

export const steps: StepSpec = {
  givesLast: true,
  isQuiet: (node, steps) => /^(nil|true|self)$/.test(steps.code(node)),
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'then':
      case 'do':
      case 'else':
      case 'block_body':
      case 'parenthesized_statements':
        return steps.steps(node);
      case 'case':
      case 'case_match':
        return [cases(node, steps)];
      case 'until':
      case 'until_modifier':
      case 'while_modifier': {
        const cond = field(node, 'condition');
        const said = cond ? steps.condition(cond) : EMPTY;
        const body = steps.body(field(node, 'body'));
        return [
          { ...base, s: 'while', cond: node.type === 'while_modifier' ? said : { t: 'not', of: said }, body },
        ];
      }
      case 'begin': {
        const caught = node.children.find((child) => child.type === 'rescue');
        const last = node.children.find((child) => child.type === 'ensure');
        const body = steps.steps({
          ...node,
          children: node.children.filter((child) => !/^(rescue|ensure|else)$/.test(child.type)),
        });
        if (!caught && !last) return body;
        return [
          {
            ...base,
            s: 'try',
            body,
            ...(caught
              ? { caught: { range: steps.range(caught), body: steps.body(field(caught, 'body')) } }
              : {}),
            ...(last ? { last: { range: steps.range(last), body: steps.steps(last) } } : {}),
          },
        ];
      }
      // In a method, it's about everything above it.
      case 'rescue':
        return [
          {
            ...base,
            s: 'try',
            body: [],
            caught: { range: base.range, body: steps.body(field(node, 'body')) },
          },
        ];
      case 'ensure':
        return steps.steps(node);
      case 'rescue_modifier': {
        const body = field(node, 'body');
        return body && steps.own(body);
      }
      case 'return': {
        const values = real(node.children[0]);
        const what: Say | undefined =
          values.length > 1
            ? { t: 'list', items: values.map((one) => steps.say(one)) }
            : values[0] && steps.say(values[0]);
        return [{ ...base, s: 'return', ...(what && what !== NOTHING ? { what } : {}) }];
      }
      case 'empty_statement':
      case 'alias':
      case 'heredoc_body':
        return [];
      case 'assignment': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right || !/^(identifier|constant|left_assignment_list)$/.test(left.type))
          return undefined;
        return [
          { ...base, s: 'make', names: steps.namesIn(left).map(plain), from: steps.say(right), taken: false },
        ];
      }
      case 'identifier':
        return isMade(node, steps)
          ? undefined
          : steps.does(node, {
              t: 'call',
              fn: { t: 'name', name: steps.code(node).replace(/[?!]$/, '') },
              args: [],
            });
      case 'operator_assignment': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return [];
        const op = steps.signOf(node, left, right);
        if (op === '||=')
          return [
            { ...base, s: 'make', names: [plain(steps.code(left))], from: steps.say(right), taken: false },
          ];
        return [{ ...base, s: 'set', target: steps.say(left), op, value: steps.say(right) }];
      }
      case 'binary': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right || steps.signOf(node, left, right) !== '<<') return undefined;
        return steps.does(node, {
          t: 'call',
          fn: { t: 'member', of: steps.say(left), name: 'push' },
          args: [steps.say(right)],
        });
      }
      case 'call': {
        const name = steps.code(field(node, 'method'));
        const receiver = field(node, 'receiver');
        const block = field(node, 'block');
        const [first] = argumentsOf(node);
        if (!receiver && /^(raise|fail)$/.test(name))
          return [{ ...base, s: 'throw', what: wrong(argumentsOf(node), steps) }];
        if (!receiver && name === 'loop' && block)
          return [{ ...base, s: 'while', cond: { t: 'word', value: 'true' }, body: bodyOf(block, steps) }];
        if (receiver && block && EACH.test(name)) {
          const names = namesOf(block, steps);
          const told = names.length > 1 ? names.filter((one) => !/^(i|j|k|n|idx|index)$/.test(one)) : names;
          return [{ ...base, s: 'each', names: told, of: steps.say(receiver), body: bodyOf(block, steps) }];
        }
        if (receiver && block && name === 'times')
          return [
            {
              ...base,
              s: 'count',
              name: namesOf(block, steps)[0] ?? '',
              from: ZERO,
              to: steps.say(receiver),
              body: bodyOf(block, steps),
            },
          ];
        if (receiver && /^(delete|destroy)!?$/.test(name) && !first)
          return [{ ...base, s: 'delete', what: steps.say(receiver) }];
        return undefined;
      }
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    switch (node.type) {
      case 'instance_variable':
      case 'class_variable':
      case 'global_variable':
        return { t: 'name', name: plain(steps.code(node)) };
      case 'identifier': {
        const name = steps.code(node);
        return /[?!]$/.test(name) ? asked({ t: 'name', name: 'this' }, name) : undefined;
      }
      case 'scope_resolution':
        return { t: 'name', name: steps.code(field(node, 'name')) };
      case 'simple_symbol':
        return { t: 'text', value: steps.code(node).slice(1).replaceAll('_', ' ') };
      case 'string_array':
      case 'symbol_array':
        return { t: 'list', items: real(node).map((one) => ({ t: 'text', value: steps.code(one) })) };
      case 'hash':
        return {
          t: 'object',
          keys: real(node).map((one) => steps.code(field(one, 'key')).replace(/^[:'"]+|['"]+$/g, '')),
        };
      case 'pair': {
        const value = field(node, 'value');
        return value && steps.say(value);
      }
      case 'element_reference': {
        const [of, at] = real(node);
        return of && at && { t: 'index', of: steps.say(of), at: steps.say(at) };
      }
      case 'pattern':
      case 'then':
      case 'else':
      case 'block_body':
      case 'body_statement':
      case 'parenthesized_statements':
      case 'splat_argument':
      case 'in':
        return node.children.length === 1 && node.children[0] ? steps.say(node.children[0]) : undefined;
      case 'range': {
        const [from, to] = [field(node, 'begin'), field(node, 'end')];
        return (
          from &&
          to && { t: 'call', fn: { t: 'name', name: 'range' }, args: [steps.say(from), steps.say(to)] }
        );
      }
      case 'heredoc_beginning':
        return { t: 'phrase', words: 'a longer text' };
      case 'lambda': {
        const body = field(node, 'body');
        return {
          t: 'function',
          params: namesOf(node, steps),
          body: steps.body(field(body, 'body') ?? body, true),
          range: steps.range(node),
        };
      }
      case 'binary': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        return left && right && steps.signOf(node, left, right) === '<<'
          ? { t: 'call', fn: { t: 'member', of: steps.say(left), name: 'push' }, args: [steps.say(right)] }
          : undefined;
      }
      case 'call':
        return saidCall(node, steps);
      default:
        return undefined;
    }
  },
};

/** Is this a value from this method? Otherwise a name alone on a line is a call. */
function isMade(node: CodeNode, steps: CommonSteps): boolean {
  let at = node.parent;
  while (at && !/^(singleton_)?method$/.test(at.type)) at = at.parent;
  const name = steps.code(node);
  if (!at || /\W$/.test(name)) return false;
  return new RegExp(
    `(^|[^\\w.@])${name}\\s*([-+*/|&]*=(?![=~])|,[^\\n=]*[^=!<>]=(?![=~]))|[(|,*&\\s]${name}\\s*[,|):=]`,
  ).test(steps.code(at));
}
/** `item.valid?` is a question, and `cart.save!` only insists. */
function asked(of: Say, name: string): Say {
  if (name.endsWith('!'))
    return of.t === 'name' && of.name === 'this'
      ? { t: 'call', fn: { t: 'name', name: name.slice(0, -1) }, args: [] }
      : { t: 'member', of, name: name.slice(0, -1) };
  const word = name.slice(0, -1);
  const isAsked = /^(is|has|can|should|was|needs|allows|contains|exists)/.test(word);
  const camel = isAsked ? word : `is_${word}`;
  return of.t === 'name' && of.name === 'this'
    ? { t: 'name', name: camel }
    : { t: 'member', of, name: camel };
}
function saidCall(node: CodeNode, steps: CommonSteps): Say | undefined {
  const receiver = field(node, 'receiver');
  const method = field(node, 'method');
  const name = steps.code(method);
  if (!method) return undefined;
  const block = field(node, 'block');
  const list = argumentsOf(node).filter((arg) => arg.type !== 'block_argument');
  const args = list.map((arg) => steps.say(arg));
  if (block)
    args.push({
      t: 'function',
      params: namesOf(block, steps),
      body: bodyOf(block, steps, true),
      range: steps.range(block),
    });
  if (!receiver) {
    if (/^(puts|print|p|pp)$/.test(name))
      return {
        t: 'call',
        fn: { t: 'name', name: 'print' },
        args: args.filter((arg) => arg.t !== 'template'),
      };
    if (name === 'new' && steps.selfName)
      return { t: 'call', fn: { t: 'name', name: steps.selfName }, args, made: true };
    if (method.type === 'super') return { t: 'phrase', words: 'Do what the class above does' };
    return { t: 'call', fn: { t: 'name', name: name.replace(/[?!]$/, '') }, args };
  }
  const of = steps.say(receiver);
  const [first] = args;
  switch (name) {
    case 'new':
      return {
        t: 'call',
        fn: of.t === 'name' && of.name === 'this' ? { t: 'name', name: steps.selfName } : of,
        args,
        made: true,
      };
    case 'nil?':
      return { t: 'pair', op: '==', a: of, b: NOTHING };
    case 'present?':
    case 'any?':
      return block ? undefined : of;
    case 'blank?':
    case 'empty?':
    case 'none?':
      return { t: 'pair', op: '==', a: lengthOf(of), b: ZERO };
    case 'zero?':
      return { t: 'pair', op: '==', a: of, b: ZERO };
    case 'positive?':
      return { t: 'pair', op: '>', a: of, b: ZERO };
    case 'negative?':
      return { t: 'pair', op: '<', a: of, b: ZERO };
    case 'length':
    case 'size':
    case 'count':
      return args.length === 0 ? lengthOf(of) : undefined;
    case 'is_a?':
    case 'kind_of?':
    case 'instance_of?':
      return { t: 'type', of, name: steps.code(list[0]).split('::').pop() ?? '' };
    case 'include?':
    case 'key?':
    case 'has_key?':
    case 'member?':
      return first && { t: 'call', fn: { t: 'member', of, name: 'includes' }, args: [first] };
    case 'to_s':
    case 'to_i':
    case 'to_f':
    case 'to_a':
    case 'to_sym':
    case 'to_h':
    case 'freeze':
    case 'dup':
    case 'strip':
    case 'downcase':
    case 'upcase':
    case 'chomp':
    case 'itself':
      return of;
    case '[]':
      return first && { t: 'index', of, at: first };
  }
  if (/\?$/.test(name) && args.length === 0) return asked(of, name);
  if (args.length === 0 && !/[!]$/.test(name) && isReading(node)) return { t: 'member', of, name };
  return { t: 'call', fn: { t: 'member', of, name: name.replace(/[?!]$/, '') }, args };
}
/** `cart.total` in the middle of something is a thing, and as a line of its own it's something done. */
const isReading = (node: CodeNode) =>
  !/^(body_statement|block_body|then|else|do|begin|program|ensure)$/.test(node.parent?.type ?? '');
/** What a `raise` says. */
function wrong(args: CodeNode[], steps: CommonSteps): Say | undefined {
  const [first, second] = args;
  if (!first) return undefined;
  const isType = /^(constant|scope_resolution)$/.test(first.type);
  const said = isType && second && /string/.test(second.type) ? [steps.say(second)] : [];
  return isType ? { t: 'call', fn: steps.say(first), args: said, made: true } : steps.say(first);
}

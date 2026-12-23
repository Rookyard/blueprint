/** Statements that only Lua writes this way, in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';

const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const EMPTY: Say = { t: 'other', code: '' };
const argumentsOf = (node: CodeNode) => real(field(node, 'arguments'));
const push = (of: Say, value: Say): Say => ({
  t: 'call',
  fn: { t: 'member', of, name: 'push' },
  args: [value],
});

/** `elseif` and `else` stand beside each other in the tree. */
function choice(node: CodeNode, others: CodeNode[], steps: CommonSteps): Step[] {
  const cond = field(node, 'condition');
  const yes = field(node, 'consequence');
  const [other, ...rest] = others;
  let no: Step[] = [];
  if (other?.type === 'elseif_statement') no = choice(other, rest, steps);
  else if (other) no = steps.body(field(other, 'body'));
  if (no.length === 1 && no[0]?.s === 'if' && other?.type === 'elseif_statement') no[0].inline = true;
  return [
    {
      ...steps.base(node),
      s: 'if',
      cond: cond ? steps.condition(cond) : EMPTY,
      yes: steps.body(yes),
      yesRange: steps.range(yes ?? node),
      no,
      noRange: other && steps.range(other),
    },
  ];
}
function set(node: CodeNode, isLocal: boolean, steps: CommonSteps): Step[] {
  const names = real(node.children[0]);
  const values = real(node.children[1]);
  const [name] = names;
  const [value] = values;
  const base = steps.base(node);
  if (!name) return [];
  // `count = count + 1`
  const [left, right] =
    value?.type === 'binary_expression' ? [field(value, 'left'), field(value, 'right')] : [];
  if (
    !isLocal &&
    value &&
    left &&
    right &&
    steps.code(left) === steps.code(name) &&
    /^[+-]$/.test(steps.signOf(value, left, right))
  )
    return [
      {
        ...base,
        s: 'set',
        target: steps.say(name),
        op: `${steps.signOf(value, left, right)}=`,
        value: steps.say(right),
      },
    ];
  if (isLocal || name.type === 'identifier')
    return [
      {
        ...base,
        s: 'make',
        names: names.flatMap((one) => steps.namesIn(one)),
        from: value && steps.say(value),
        taken: false,
      },
    ];
  // `items[#items + 1] = item`
  const table = field(name, 'table');
  const at = field(name, 'field');
  if (
    value &&
    table &&
    at &&
    name.type === 'bracket_index_expression' &&
    steps.code(at).startsWith(`#${steps.code(table)}`)
  )
    return steps.does(node, push(steps.say(table), steps.say(value)));
  if (value && steps.code(value) === 'nil') return [{ ...base, s: 'delete', what: steps.say(name) }];
  return names.map((one, index) => {
    const is = values[index];
    return { ...base, s: 'set', target: steps.say(one), op: '=', value: is ? steps.say(is) : NOTHING };
  });
}

export const steps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'if_statement':
        return choice(node, fields(node, 'alternative'), steps);
      case 'variable_declaration': {
        const [inner] = real(node);
        return inner?.type === 'assignment_statement' ? set(inner, true, steps) : [];
      }
      case 'assignment_statement':
        return set(node, false, steps);
      case 'do_statement':
        return steps.body(field(node, 'body'));
      case 'repeat_statement': {
        const cond = field(node, 'condition');
        const said = cond ? steps.condition(cond) : EMPTY;
        return [{ ...base, s: 'while', cond: { t: 'not', of: said }, body: steps.body(field(node, 'body')) }];
      }
      case 'for_statement': {
        const clause = field(node, 'clause');
        const body = steps.body(field(node, 'body'));
        if (clause?.type !== 'for_generic_clause') {
          const [from, to] = [field(clause, 'start'), field(clause, 'end')];
          const name = steps.code(field(clause, 'name'));
          return [
            {
              ...base,
              s: 'count',
              name,
              from: from ? steps.say(from) : EMPTY,
              to: to ? steps.say(to) : EMPTY,
              body,
            },
          ];
        }
        const [names, values] = real(clause);
        const [value] = real(values);
        const isPairs = value?.type === 'function_call' && /^i?pairs$/.test(steps.code(field(value, 'name')));
        const of = isPairs ? argumentsOf(value)[0] : value;
        const all = steps.namesIn(names);
        const told = all.length > 1 ? all.filter((name) => !/^(i|j|k|n|idx|index|key)$/.test(name)) : all;
        return [{ ...base, s: 'each', names: told, of: of ? steps.say(of) : EMPTY, body }];
      }
      case 'break_statement':
        // The grammar was given `break` for a word it doesn't know.
        return [{ ...base, s: 'stop', next: steps.code(node).startsWith('conti') }];
      case 'return_statement': {
        const values = real(node.children[0]);
        const what: Say | undefined =
          values.length > 1
            ? { t: 'list', items: values.map((one) => steps.say(one)) }
            : values[0] && steps.say(values[0]);
        return [{ ...base, s: 'return', ...(what && what !== NOTHING ? { what } : {}) }];
      }
      case 'function_call': {
        const name = steps.code(field(node, 'name'));
        const [first, second, third] = argumentsOf(node);
        if (name === 'error') return [{ ...base, s: 'throw', what: first && steps.say(first) }];
        if (name === 'assert' && first)
          return steps.does(node, { t: 'phrase', words: 'Make sure it is right' });
        if (name === 'table.insert' && first && second)
          return steps.does(node, push(steps.say(first), steps.say(third ?? second)));
        return undefined;
      }
      case 'goto_statement':
      case 'label_statement':
        return [];
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    switch (node.type) {
      case 'nil':
        return NOTHING;
      case 'dot_index_expression':
      case 'method_index_expression': {
        const of = field(node, 'table');
        const name = steps.code(field(node, 'field') ?? field(node, 'method'));
        return of && { t: 'member', of: steps.say(of), name };
      }
      case 'bracket_index_expression': {
        const [of, at] = [field(node, 'table'), field(node, 'field')];
        // Counting starts at 1 here.
        if (of && at && steps.code(at) === '1')
          return { t: 'index', of: steps.say(of), at: { t: 'number', value: '0' } };
        return of && at && { t: 'index', of: steps.say(of), at: steps.say(at) };
      }
      case 'function_call': {
        const fn = field(node, 'name');
        const args = argumentsOf(node).map((arg) => steps.say(arg));
        const name = steps.code(fn);
        const [first, second] = args;
        if (/^(tostring|tonumber|ipairs|pairs)$/.test(name) && first) return first;
        if (name === 'print' || name === 'warn') return { t: 'phrase', words: 'Print a message' };
        if (name === 'table.concat' && first)
          return { t: 'call', fn: { t: 'member', of: first, name: 'join' }, args: second ? [second] : [] };
        if (name === 'table.remove' && first && !second)
          return { t: 'call', fn: { t: 'member', of: first, name: 'pop' }, args: [] };
        if (name === 'setmetatable') return { t: 'phrase', words: 'Make a new one' };
        if (/[.:]new$/.test(name)) {
          const table = field(fn, 'table');
          return table && { t: 'call', fn: steps.say(table), args, made: true };
        }
        return fn && { t: 'call', fn: steps.say(fn), args };
      }
      case 'unary_expression': {
        const of = field(node, 'operand');
        if (of && steps.code(node).startsWith('#')) return { t: 'member', of: steps.say(of), name: 'length' };
        return undefined;
      }
      case 'binary_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right || steps.signOf(node, left, right) !== '..') return undefined;
        const pieces = [steps.say(left), steps.say(right)].flatMap((one) =>
          one.t === 'template' ? one.pieces : one.t === 'text' ? [one.value] : [one],
        );
        return { t: 'template', pieces };
      }
      case 'table_constructor': {
        const all = real(node);
        if (all.length > 0 && all.every((one) => field(one, 'name')))
          return { t: 'object', keys: all.map((one) => steps.code(field(one, 'name'))) };
        return {
          t: 'list',
          items: all.flatMap((one) => field(one, 'value') ?? []).map((one) => steps.say(one)),
        };
      }
      case 'function_definition':
        return {
          t: 'function',
          params: steps.namesIn(field(node, 'parameters')),
          body: steps.body(field(node, 'body'), true),
          range: steps.range(node),
        };
      case 'arguments':
      case 'expression_list':
        return node.children.length === 1 && node.children[0] ? steps.say(node.children[0]) : undefined;
      default:
        return undefined;
    }
  },
};

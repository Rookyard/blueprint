/** Statements that only PHP writes this way, in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';

const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const argumentsOf = (node: CodeNode) =>
  real(node.children.find((child) => child.type === 'arguments')).flatMap(
    (child) => child.children[child.children.length - 1] ?? [],
  );
const EMPTY: Say = { t: 'other', code: '' };
const lengthOf = (of: Say): Say => ({ t: 'member', of, name: 'length' });
const phrase = (words: string): Say => ({ t: 'phrase', words });

/** `elseif` and `else` stand beside each other in the tree. */
function choice(node: CodeNode, others: CodeNode[], steps: CommonSteps): Step[] {
  const cond = field(node, 'condition');
  const yes = field(node, 'body');
  const [other, ...rest] = others;
  let no: Step[] = [];
  if (other?.type === 'else_if_clause') no = choice(other, rest, steps);
  else if (other) no = steps.body(field(other, 'body'));
  if (no.length === 1 && no[0]?.s === 'if' && other) no[0].inline = true;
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
/** `match`, as steps. With `isGiven`, what comes out of it is what the function gives back. */
function arms(node: CodeNode, steps: CommonSteps, isGiven = false): Step[] {
  const on = field(node, 'condition');
  const cases = real(field(node, 'body')).map((arm) => {
    const value = field(arm, 'return_expression');
    const isThrown = value?.type === 'throw_expression';
    const given = value && isGiven && !isThrown;
    return {
      range: steps.range(arm),
      values: real(field(arm, 'conditional_expressions')).map((one) => steps.say(one)),
      body: given
        ? [{ ...steps.base(value), s: 'return' as const, what: steps.say(value) }]
        : value
          ? steps.own(value)
          : [],
    };
  });
  if (!on || !/^\(\s*true\s*\)$/i.test(steps.code(on)))
    return [{ ...steps.base(node), s: 'switch', on: on ? steps.condition(on) : EMPTY, cases }];
  // `match (true)` is a row of conditions.
  const last = cases.find((one) => one.values.length === 0);
  return cases
    .filter((one) => one !== last)
    .reduceRight<Step[]>((no, one, at) => {
      const [first = EMPTY, ...more] = one.values;
      const cond = more.reduce<Say>((a, b) => ({ t: 'pair', op: '||', a, b }), first);
      if (no[0]?.s === 'if') no[0].inline = true;
      const range = at === 0 ? steps.range(node) : one.range;
      return [
        { range, gap: false, s: 'if', cond, yes: one.body, yesRange: one.range, no, noRange: last?.range },
      ];
    }, last?.body ?? []);
}
function pieces(node: CodeNode, steps: CommonSteps): Say {
  const values = node.children.filter(
    (child) => !/^(string_content|escape_sequence|heredoc_)/.test(child.type),
  );
  if (values.length === 0) return { t: 'text', value: steps.code(node).replace(/^["']|["']$/g, '') };
  return {
    t: 'template',
    pieces: node.children.flatMap(
      (child): Array<Say | string> =>
        values.includes(child)
          ? [steps.say(child)]
          : child.type === 'string_content'
            ? [steps.code(child)]
            : [],
    ),
  };
}

export const steps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'if_statement':
        return choice(node, fields(node, 'alternative'), steps);
      case 'foreach_statement': {
        const [of, as] = real(node);
        const names = steps.namesIn(as?.type === 'pair' ? as.children[as.children.length - 1] : as);
        return [
          {
            ...base,
            s: 'each',
            names: names.map((name) => name.replace(/^\$/, '')),
            of: of ? steps.say(of) : EMPTY,
            body: steps.body(field(node, 'body')),
          },
        ];
      }
      case 'for_statement': {
        const start = field(node, 'initialize');
        const cond = field(node, 'condition');
        const [name, from, to] = [field(start, 'left'), field(start, 'right'), field(cond, 'right')];
        const body = steps.body(field(node, 'body'));
        if (name && from && to && steps.code(field(cond, 'left')) === steps.code(name))
          return [
            {
              ...base,
              s: 'count',
              name: steps.code(name).slice(1),
              from: steps.say(from),
              to: steps.say(to),
              body,
            },
          ];
        return [{ ...base, s: 'while', cond: cond ? steps.condition(cond) : EMPTY, body }];
      }
      case 'switch_statement': {
        const on = field(node, 'condition');
        const cases = real(field(node, 'body')).map((one) => {
          const value = field(one, 'value');
          return {
            range: steps.range(one),
            values: value ? [steps.say(value)] : [],
            body: steps
              .steps({ ...one, children: one.children.filter((child) => child !== value) })
              .filter((step) => step.s !== 'stop' || step.next),
          };
        });
        // `case 1: case 2: go();` is one case with two values.
        const joined: typeof cases = [];
        let waiting: Say[] = [];
        for (const one of cases) {
          if (one.body.length === 0 && one !== cases[cases.length - 1]) waiting.push(...one.values);
          else {
            joined.push({ ...one, values: one.values.length > 0 ? [...waiting, ...one.values] : [] });
            waiting = [];
          }
        }
        return [{ ...base, s: 'switch', on: on ? steps.condition(on) : EMPTY, cases: joined }];
      }
      case 'match_expression':
        return arms(node, steps);
      case 'return_statement': {
        const value = node.children[0];
        return value?.type === 'match_expression' ? arms(value, steps, true) : undefined;
      }
      case 'colon_block':
        return steps.steps(node);
      case 'echo_statement': {
        const [first] = real(node);
        const said = first && steps.say(first);
        return steps.does(node, {
          t: 'call',
          fn: { t: 'name', name: 'print' },
          args: said && said.t !== 'template' ? [said] : [],
        });
      }
      case 'text_interpolation':
      case 'global_declaration':
      case 'function_static_declaration':
      case 'php_tag':
        return [];
      case 'exit_statement':
        return [{ ...base, s: 'return' }];
      case 'unset_statement':
        return real(node).map((one) => ({ ...base, s: 'delete' as const, what: steps.say(one) }));
      case 'assignment_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (right && left && /^(variable_name|list_literal)$/.test(left.type)) {
          const names = steps.namesIn(left).map((name) => name.replace(/^\$/, ''));
          return [{ ...base, s: 'make', names, from: steps.say(right), taken: false }];
        }
        // `$items[] = $item`
        if (left?.type !== 'subscript_expression' || left.children.length !== 1 || !right) return undefined;
        const [of] = left.children;
        return steps.does(node, {
          t: 'call',
          fn: { t: 'member', of: of ? steps.say(of) : EMPTY, name: 'push' },
          args: [steps.say(right)],
        });
      }
      case 'function_call_expression':
        return /^(exit|die)$/.test(steps.code(field(node, 'function')))
          ? [{ ...base, s: 'return' }]
          : undefined;
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    switch (node.type) {
      case 'variable_name':
        return { t: 'name', name: steps.code(node).replace(/^\$+/, '') };
      case 'relative_scope':
        return { t: 'name', name: 'this' };
      case 'qualified_name':
        return { t: 'name', name: steps.code(node).split('\\').pop() ?? '' };
      case 'member_call_expression':
      case 'nullsafe_member_call_expression':
      case 'scoped_call_expression': {
        const of = field(node, 'object') ?? field(node, 'scope');
        const name = steps.code(field(node, 'name'));
        const args = argumentsOf(node);
        if (!of) return undefined;
        const on = steps.say(of);
        if (name === 'count' && args.length === 0) return lengthOf(on);
        if (/^is(Not)?Empty$/.test(name) && args.length === 0) {
          const none: Say = { t: 'pair', op: '==', a: lengthOf(on), b: { t: 'number', value: '0' } };
          return name === 'isEmpty' ? none : { t: 'not', of: none };
        }
        return { t: 'call', fn: { t: 'member', of: on, name }, args: args.map((arg) => steps.say(arg)) };
      }
      case 'member_access_expression':
      case 'nullsafe_member_access_expression':
      case 'scoped_property_access_expression': {
        const of = field(node, 'object') ?? field(node, 'scope');
        const name = steps.code(field(node, 'name')).replace(/^\$/, '');
        return of && { t: 'member', of: steps.say(of), name };
      }
      case 'class_constant_access_expression': {
        const [of, name] = real(node);
        if (!of || !name) return undefined;
        const said = steps.code(name);
        if (said === 'class') return steps.say(of);
        return { t: 'name', name: /^[A-Z\d_]+$/.test(said) ? said.toLowerCase() : said };
      }
      case 'object_creation_expression': {
        const [made] = real(node);
        const name = made && /name$/.test(made.type) ? steps.code(made).split('\\').pop() : undefined;
        if (!name) return undefined;
        const own = /^(self|static)$/.test(name) && steps.selfName ? steps.selfName : name;
        const args = argumentsOf(node).map((arg) => steps.say(arg));
        return { t: 'call', fn: { t: 'name', name: own }, args, made: true };
      }
      case 'argument': {
        const value = node.children[node.children.length - 1];
        return value && steps.say(value);
      }
      case 'array_creation_expression': {
        const items = real(node);
        const isKeyed = items.length > 0 && items.every((item) => item.children.length === 2);
        if (isKeyed)
          return {
            t: 'object',
            keys: items.map((item) => steps.code(item.children[0]).replace(/^['"]|['"]$/g, '')),
          };
        return { t: 'list', items: items.map((item) => steps.say(item.children[0] ?? item)) };
      }
      case 'conditional_expression': {
        const [when, yes, no] = [field(node, 'condition'), field(node, 'body'), field(node, 'alternative')];
        if (!when || !no) return undefined;
        const a = steps.condition(when);
        return { t: 'choice', when: a, yes: yes ? steps.say(yes) : a, no: steps.say(no) };
      }
      case 'binary_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return undefined;
        const sign = steps.signOf(node, left, right);
        if (/^instanceof$/i.test(sign))
          return { t: 'type', of: steps.say(left), name: steps.code(right).split('\\').pop() ?? '' };
        const [a, b] = [steps.say(left), steps.say(right)];
        if (sign === '.') {
          const parts = [a, b].flatMap((one) =>
            one.t === 'template' ? one.pieces : one.t === 'text' ? [one.value] : [one],
          );
          return { t: 'template', pieces: parts };
        }
        const op = { and: '&&', or: '||', '<>': '!=' }[sign.toLowerCase()] ?? sign;
        return { t: 'pair', op, a, b };
      }
      case 'encapsed_string':
      case 'heredoc_body':
        return pieces(node, steps);
      case 'heredoc': {
        const body = field(node, 'value');
        return body && pieces(body, steps);
      }
      case 'cast_expression':
      case 'yield_expression': {
        const value = field(node, 'value') ?? node.children[node.children.length - 1];
        return value && steps.say(value);
      }
      case 'array_element_initializer':
        return node.children.length === 1 && node.children[0] ? steps.say(node.children[0]) : undefined;
      case 'error_suppression_expression':
        return node.children[0] && steps.say(node.children[0]);
      case 'print_intrinsic':
        return phrase('Print a message');
      case 'subscript_expression': {
        const [of, at] = real(node);
        return of && at && { t: 'index', of: steps.say(of), at: steps.say(at) };
      }
      default:
        return undefined;
    }
  },
  known: (name, args, steps) => {
    const values = args.flatMap((arg) => arg.children[arg.children.length - 1] ?? []);
    const [first, second] = values;
    if (!first) return undefined;
    const it = () => steps.say(first);
    switch (name.replace(/^\\/, '')) {
      case 'count':
      case 'sizeof':
      case 'strlen':
      case 'mb_strlen':
        return lengthOf(it());
      case 'isset':
        return { t: 'pair', op: '!=', a: it(), b: NOTHING };
      case 'is_null':
        return { t: 'pair', op: '==', a: it(), b: NOTHING };
      case 'empty':
        return { t: 'not', of: it() };
      case 'in_array':
        return (
          second && { t: 'call', fn: { t: 'member', of: steps.say(second), name: 'includes' }, args: [it()] }
        );
      case 'array_push':
        return (
          second && { t: 'call', fn: { t: 'member', of: it(), name: 'push' }, args: [steps.say(second)] }
        );
      case 'intval':
      case 'floatval':
      case 'strval':
      case 'trim':
      case 'strtolower':
      case 'strtoupper':
      case 'array_values':
      case 'esc_html':
      case 'esc_attr':
      case 'esc_url':
      case 'htmlspecialchars':
      case 'sanitize_text_field':
      case 'collect':
        return it();
      default:
        return undefined;
    }
  },
};

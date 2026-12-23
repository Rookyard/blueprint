/** What the lines of a script do, in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';
import { givenIn } from './spec';

const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const EMPTY: Say = { t: 'other', code: '' };
const phrase = (words: string): Say => ({ t: 'phrase', words });
const nameOf = (node: CodeNode, steps: CommonSteps) => steps.code(field(node, 'name'));
const without = (text: string) => text.replace(/^["']|["']$/g, '');
/** Functions made in this file. Everything else is a program. */
const isOwn = (name: string, steps: CommonSteps) =>
  /^[\w-]+$/.test(name) &&
  new RegExp(`(^|\\n)\\s*(function\\s+${name}\\b|${name}\\s*\\(\\s*\\))`).test(steps.whole);

/** `git push origin main` with as much as fits. */
function short(node: CodeNode, steps: CommonSteps): string {
  const words = steps.code(node).replace(/\s+/g, ' ').split(' ');
  let said = '';
  for (const word of words) {
    if (said.length + word.length > 28 || /[$`"'\\|<>]/.test(word)) break;
    said = said ? `${said} ${word}` : word;
  }
  return said || words[0]?.replace(/["'$]/g, '') || 'a program';
}
function run(node: CodeNode, steps: CommonSteps): Say {
  const name = nameOf(node, steps);
  const args = fields(node, 'argument');
  const [first, second] = args;
  const plain = args.filter((arg) => !steps.code(arg).startsWith('-'));
  const thing = (at: CodeNode | undefined) => (at ? steps.say(at) : EMPTY);
  switch (name) {
    case 'echo':
    case 'printf':
      return phrase('Print a message');
    case 'cd':
    case 'pushd':
      return phrase(first ? 'Go to another folder' : 'Go to the home folder');
    case 'mkdir':
      return phrase('Make a folder');
    case 'rm':
      return phrase('Delete files');
    case 'cp':
      return phrase('Copy files');
    case 'mv':
      return phrase('Move files');
    case 'read':
      return phrase('Read a line');
    case 'sleep':
      return phrase('Wait a moment');
    case 'curl':
    case 'wget':
      return phrase('Load something from the web');
    case 'source':
    case '.':
      return phrase(`Bring in ${without(steps.code(first)).split('/').pop() ?? 'a file'}`);
    case 'trap':
      return phrase(`When it ends, run ${without(steps.code(first))}`);
    case 'exec':
    case 'sudo':
    case 'time':
    case 'command':
      return phrase(`Run ${short({ ...node, start: first?.start ?? node.start }, steps)}`);
    case 'test':
    case '[':
      return thing(second);
  }
  if (isOwn(name, steps))
    return {
      t: 'call',
      fn: { t: 'name', name: name.replaceAll('-', '_') },
      args: plain.map((arg) => steps.say(arg)),
    };
  return phrase(`Run ${short(node, steps)}`);
}
/** What a line has to say for the next one to run. */
function asks(node: CodeNode, steps: CommonSteps): Say {
  if (node.type !== 'command') return steps.say(node);
  const name = nameOf(node, steps);
  if (isOwn(name, steps)) return run(node, steps);
  return name === 'command'
    ? phrase(`${without(steps.code(fields(node, 'argument').pop()))} is installed`)
    : phrase(`${short(node, steps)} works`);
}
const not = (of: Say): Say =>
  of.t === 'phrase'
    ? phrase(of.words.replace(/ works$/, ' fails').replace(/ is installed$/, " isn't installed"))
    : { t: 'not', of };

function choice(node: CodeNode, others: CodeNode[], steps: CommonSteps): Step[] {
  const [cond, ...lines] =
    node.type === 'if_statement' ? [field(node, 'condition'), ...real(node).slice(1)] : real(node);
  const body = lines.filter((line) => line && !/^(elif|else)_clause$/.test(line.type)) as CodeNode[];
  const [other, ...rest] = others;
  let no: Step[] = [];
  if (other?.type === 'elif_clause') no = choice(other, rest, steps);
  else if (other) no = steps.steps(other);
  if (no.length === 1 && no[0]?.s === 'if' && other?.type === 'elif_clause') no[0].inline = true;
  return [
    {
      ...steps.base(node),
      s: 'if',
      cond: cond ? asks(cond, steps) : EMPTY,
      yes: steps.steps({ ...node, children: body }),
      yesRange: steps.range(node),
      no,
      noRange: other && steps.range(other),
    },
  ];
}

const COMPARES: Record<string, string> = {
  '-eq': '==',
  '-ne': '!=',
  '-gt': '>',
  '-ge': '>=',
  '-lt': '<',
  '-le': '<=',
  '=': '==',
  '==': '==',
};

export const steps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'if_statement':
        return choice(
          node,
          node.children.filter((child) => /^(elif|else)_clause$/.test(child.type)),
          steps,
        );
      case 'for_statement': {
        const values = fields(node, 'value');
        const of: Say =
          values.length === 1 && values[0]
            ? steps.say(values[0])
            : { t: 'list', items: values.map((one) => steps.say(one)) };
        const isAll =
          values.length === 0 || (values.length === 1 && /^"?\$[@*]"?$/.test(steps.code(values[0])));
        const names = [steps.code(field(node, 'variable'))];
        return [
          { ...base, s: 'each', names, of: isAll ? EMPTY : of, body: steps.steps(field(node, 'body')) },
        ];
      }
      case 'c_style_for_statement':
        return [
          {
            ...base,
            s: 'while',
            cond: steps.say(field(node, 'condition') ?? node),
            body: steps.steps(field(node, 'body')),
          },
        ];
      case 'while_statement': {
        const cond = field(node, 'condition');
        const body = steps.steps(field(node, 'body'));
        if (cond?.type === 'command' && nameOf(cond, steps) === 'read') {
          const name = fields(cond, 'argument')
            .filter((arg) => !/^-/.test(steps.code(arg)))
            .pop();
          return [{ ...base, s: 'each', names: [name ? steps.code(name) : 'line'], of: EMPTY, body }];
        }
        const said = cond ? asks(cond, steps) : EMPTY;
        const isUntil = steps.code(node).startsWith('until');
        if (cond && /^(true|:)$/.test(steps.code(cond)))
          return [{ ...base, s: 'while', cond: { t: 'word', value: 'true' }, body }];
        return [{ ...base, s: 'while', cond: isUntil ? not(said) : said, body }];
      }
      case 'case_statement': {
        const on = field(node, 'value');
        return [
          {
            ...base,
            s: 'switch',
            on: on ? steps.say(on) : EMPTY,
            cases: node.children
              .filter((child) => child.type === 'case_item')
              .map((one) => {
                const values = fields(one, 'value');
                const isRest = values.some((value) => steps.code(value) === '*');
                return {
                  range: steps.range(one),
                  values: isRest
                    ? []
                    : values.map((value) => ({ t: 'text' as const, value: without(steps.code(value)) })),
                  body: steps.steps({
                    ...one,
                    children: one.children.filter((child) => !values.includes(child)),
                  }),
                };
              }),
          },
        ];
      }
      case 'redirected_statement': {
        const body = field(node, 'body');
        return body ? steps.own(body) : [];
      }
      case 'compound_statement':
      case 'subshell':
      case 'do_group':
        return steps.steps(node);
      case 'declaration_command':
      case 'variable_assignment':
      case 'variable_assignments': {
        const sets =
          node.type === 'variable_assignment'
            ? [node]
            : real(node).filter((one) => one.type === 'variable_assignment');
        const parent = node.parent?.type === 'compound_statement' ? node.parent : undefined;
        const given = parent?.parent?.type === 'function_definition' ? givenIn(parent) : [];
        return sets
          .filter((one) => !given.some((at) => at.start === one.start))
          .map((one) => {
            const value = field(one, 'value');
            const names = [steps.code(field(one, 'name')).replace(/\[.*$/, '')];
            if (/^\w+\+=/.test(steps.code(one)) && value)
              return {
                ...base,
                s: 'do' as const,
                what: {
                  t: 'call' as const,
                  fn: {
                    t: 'member' as const,
                    of: { t: 'name' as const, name: names[0] ?? '' },
                    name: 'push',
                  },
                  args: [steps.say(value.type === 'array' && value.children[0] ? value.children[0] : value)],
                },
              };
            return { ...base, s: 'make' as const, names, from: value && steps.say(value), taken: false };
          });
      }
      case 'list': {
        // `a && b` and `a || b`
        const [left, right] = real(node);
        if (!left || !right) return undefined;
        const isAnd = steps.signOf(node, left, right).includes('&&');
        if (isAnd && left.type === 'command' && !/^(test|\[|command)$/.test(nameOf(left, steps)))
          return [...steps.own(left), ...steps.own(right)];
        if (left.type === 'list') return [...steps.own(left), ...steps.own(right)];
        const cond = asks(left, steps);
        const yes = steps.own(right);
        return [
          { ...base, s: 'if', cond: isAnd ? cond : not(cond), yes, yesRange: steps.range(right), no: [] },
        ];
      }
      case 'pipeline': {
        const [first] = real(node);
        return first ? steps.own(first) : [];
      }
      case 'command': {
        const name = nameOf(node, steps);
        const [first] = fields(node, 'argument');
        const code = first && steps.code(first);
        if (name === 'exit')
          return [code && code !== '0' ? { ...base, s: 'throw' } : { ...base, s: 'return' }];
        if (name === 'return')
          return [
            code && /^[1-9]/.test(code)
              ? { ...base, s: 'return', what: { t: 'word', value: 'false' } }
              : { ...base, s: 'return' },
          ];
        if (name === 'break' || name === 'continue')
          return [{ ...base, s: 'stop', next: name === 'continue' }];
        if (/^(set|shift|:|true|shopt|setopt|export)$/.test(name)) return [];
        return steps.does(node, run(node, steps));
      }
      case 'unset_command':
      case 'function_definition':
        return [];
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    switch (node.type) {
      case 'string':
      case 'concatenation': {
        const [only, ...more] = real(node);
        if (only && more.length === 0)
          return only.type === 'string_content' ? { t: 'text', value: steps.code(only) } : steps.say(only);
        return {
          t: 'template',
          pieces: real(node).map((one) => (one.type === 'string_content' ? steps.code(one) : steps.say(one))),
        };
      }
      case 'raw_string':
      case 'word':
        return { t: 'text', value: without(steps.code(node)) };
      case 'simple_expansion':
      case 'expansion': {
        const name = node.children.find((child) => /variable_name$/.test(child.type));
        const said = steps.code(name);
        if (/^\$\{#/.test(steps.code(node)))
          return { t: 'member', of: { t: 'name', name: said }, name: 'length' };
        if (said === '#') return phrase('the number of arguments');
        if (/^\d$/.test(said))
          return { t: 'name', name: ['', 'first', 'second', 'third'][Number(said)] || 'argument' };
        return /^\w+$/.test(said) ? { t: 'name', name: said.toLowerCase() } : EMPTY;
      }
      case 'command_substitution': {
        const [only] = real(node);
        const inside = only?.type === 'pipeline' ? real(only)[0] : only;
        if (inside?.type !== 'command' || !isOwn(nameOf(inside, steps), steps)) return EMPTY;
        return run(inside, steps);
      }
      case 'command':
        return asks(node, steps);
      case 'array':
        return { t: 'list', items: real(node).map((one) => steps.say(one)) };
      case 'negated_command': {
        const [of] = real(node);
        return of && not(asks(of, steps));
      }
      case 'test_command': {
        const [only] = real(node);
        return only && steps.say(only);
      }
      case 'unary_expression': {
        const sign = steps.code(field(node, 'operator'));
        const [of] = real(node).filter((child) => child.field !== 'operator');
        if (!of) return undefined;
        const it = steps.say(of);
        if (sign === '-z') return { t: 'pair', op: '==', a: it, b: NOTHING };
        if (sign === '-n') return { t: 'pair', op: '!=', a: it, b: NOTHING };
        if (/^-[efdrwxsLh]$/.test(sign)) return { t: 'pair', op: '!=', a: it, b: NOTHING };
        return /^!/.test(steps.code(node)) ? not(it) : it;
      }
      case 'binary_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return undefined;
        const sign = steps.code(field(node, 'operator')) || steps.signOf(node, left, right);
        return { t: 'pair', op: COMPARES[sign] ?? sign, a: steps.say(left), b: steps.say(right) };
      }
      case 'pipeline':
      case 'redirected_statement': {
        const [first] = real(node);
        return first && steps.say(first);
      }
      default:
        return undefined;
    }
  },
};

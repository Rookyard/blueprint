/** Statements of PowerShell in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field } from '../tree';

const phrase = (words: string): Say => ({ t: 'phrase', words });
const EMPTY: Say = { t: 'other', code: '' };
const SIGNS: Record<string, string> = {
  eq: '==',
  ne: '!=',
  gt: '>',
  ge: '>=',
  lt: '<',
  le: '<=',
  and: '&&',
  or: '||',
  is: '==',
  isnot: '!=',
};
const ASKS: Record<string, string> = {
  contains: 'includes',
  like: 'matches',
  match: 'matches',
  join: 'join',
  split: 'split',
  replace: 'replace',
};
/** `Get-Tin` is `getTin`, which is how other languages would call it. */
const plain = (name: string) => {
  const joined = name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
  return /^\p{Lu}{2}/u.test(joined) ? joined : joined.charAt(0).toLowerCase() + joined.slice(1);
};
/** What says how a command runs, and not what it does. */
const HOW =
  /^-(ErrorAction|EA|WarningAction|InformationAction|Force|Verbose|Debug|Confirm|WhatIf|Encoding|Depth|PassThru|NoNewline|UseBasicParsing|ForegroundColor|BackgroundColor)$/i;
const LAST = /^(Out-Null|Out-String|Out-Host|Out-Default|Tee-Object|Convert(To|From)-Json)$/i;
const FILES: Record<string, string> = {
  'get-content': 'read',
  'set-content': 'write',
  'out-file': 'write',
  'add-content': 'writeTo',
};

/** What a command is given, without the names of it: `Add-Tea -Name 'Sencha' 3`. */
function givenTo(node: CodeNode, steps: CommonSteps): CodeNode[] {
  const list = (field(node, 'arguments')?.children ?? []).filter((one) => one.type !== 'comment');
  return list.filter(
    (one, i) =>
      !/^(command_parameter|redirection)$/.test(one.type) &&
      !(list[i - 1]?.type === 'command_parameter' && HOW.test(steps.code(list[i - 1]))),
  );
}
const named = (node: CodeNode, steps: CommonSteps) => steps.code(field(node, 'name')).replace(/^\w+\\/, '');

function command(node: CodeNode, steps: CommonSteps): Say {
  const name = named(node, steps);
  const args = givenTo(node, steps);
  const [first] = args;
  const values = () => args.map((one) => steps.say(one));
  if (/^Write-(Host|Output|Information)$|^echo$/i.test(name)) return phrase('Print a message');
  if (/^Write-(Verbose|Debug|Log)$/i.test(name)) return phrase('Log a message');
  if (/^Write-Warning$/i.test(name)) return phrase('Log a warning');
  if (/^Write-Error$/i.test(name)) return phrase('Log an error');
  if (/^Import-Module$/i.test(name)) return phrase('Bring in what it needs');
  if (/^New-Object$/i.test(name) && first)
    return {
      t: 'call',
      fn: { t: 'name', name: steps.code(first).split('.').pop() ?? '' },
      args: args.slice(1).map((one) => steps.say(one)),
      made: true,
    };
  if (/^Join-Path$/i.test(name) && args.length > 0) return steps.say(args[args.length - 1] as CodeNode);
  const file = FILES[name.toLowerCase()];
  if (file && first) return { t: 'call', fn: { t: 'name', name: file }, args: [steps.say(first)] };
  if (/^Test-Path$/i.test(name) && first)
    return { t: 'call', fn: { t: 'member', of: steps.say(first), name: 'exists' }, args: [] };
  if (!/^[\w-]+$/.test(name)) return { t: 'call', fn: { t: 'name', name: 'run' }, args: [] };
  return { t: 'call', fn: { t: 'name', name: plain(name) }, args: values() };
}
/** `$tins | Where-Object { ... } | Sort-Object Name` says the same as `tins.filter(...).sort()`. */
function piped(parts: CodeNode[], steps: CommonSteps): Say {
  const [first, ...rest] = parts;
  let said = first ? steps.say(first) : EMPTY;
  for (const one of rest) {
    if (one.type !== 'command') continue;
    const name = named(one, steps);
    const args = givenTo(one, steps);
    const on = (word: string, values = args.map((arg) => steps.say(arg))): Say => ({
      t: 'call',
      fn: { t: 'member', of: said, name: word },
      args: values,
    });
    if (LAST.test(name) || /^Write-Output$/i.test(name)) continue;
    if (/^(Where-Object|where|\?)$/i.test(name))
      said = args[0]?.type === 'closure' ? on('filter') : on('filter', []);
    else if (/^(ForEach-Object|foreach|%)$/i.test(name)) said = on('map');
    else if (/^(Sort-Object|sort)$/i.test(name)) said = on('sort', []);
    else if (/^(Select-Object|select|Get-Unique)$/i.test(name)) continue;
    else if (/^Write-/i.test(name) || FILES[name.toLowerCase()]) said = command(one, steps);
    else
      said = {
        t: 'call',
        fn: { t: 'name', name: plain(name) },
        args: [said, ...args.map((arg) => steps.say(arg))],
      };
  }
  return said;
}
const isEach = (node: CodeNode | undefined, steps: CommonSteps) =>
  node?.type === 'command' && /^(ForEach-Object|foreach|%)$/i.test(named(node, steps));

/** These only do something. */
const DOES =
  /^((Set|Out|Write|Remove|Clear|Stop|Export|Push|Pop|Enable|Disable|Save|Send|Install|Update)-(?!Output)|Add-Content$|Start-Sleep$)/i;

export const steps: StepSpec = {
  givesLast: true,
  givesNothing: (last, steps) => {
    const command = last.type === 'pipe' ? last.children[last.children.length - 1] : last;
    return command?.type === 'command' && DOES.test(named(command, steps));
  },
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'param_block':
      case 'function_definition':
        return [];
      case 'pipe': {
        const parts = node.children.filter((one) => one.type !== 'comment');
        while (LAST.test(named(parts[parts.length - 1] ?? node, steps)) && parts.length > 1) parts.pop();
        const last = parts[parts.length - 1];
        const block = isEach(last, steps)
          ? givenTo(last as CodeNode, steps).find((one) => one.type === 'closure')
          : undefined;
        if (block && parts.length > 1)
          return [
            {
              ...base,
              s: 'each',
              names: [],
              of: piped(parts.slice(0, -1), steps),
              body: steps.body(field(block, 'body')),
            },
          ];
        return parts.length === 1 && parts[0] ? steps.own(parts[0]) : steps.does(node, piped(parts, steps));
      }
      case 'assignment_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return [];
        const to = left.type === 'cast_expression' ? field(left, 'value') : left;
        // `$null = New-Item ...` only keeps it quiet.
        if (/^\$null$/i.test(steps.code(to))) return steps.own(right);
        if (to?.type !== 'variable' || steps.code(field(node, 'operator')) !== '=') return undefined;
        const name = steps.code(to).replace(/^\$(\w+:)?/, '');
        return [{ ...base, s: 'make', names: [name], from: steps.say(right), taken: false } as Step];
      }
      case 'do_statement': {
        const [cond, body] = [field(node, 'condition'), field(node, 'body')];
        if (!cond || !/\buntil\s*\([^{}]*$/i.test(steps.code(node))) return undefined;
        const until: Say = { t: 'not', of: steps.say(cond) };
        return [{ ...base, s: 'while', cond: until, body: steps.body(body) }];
      }
      case 'command':
        if (/^(Set-StrictMode|Push-Location|Pop-Location)$/i.test(named(node, steps))) return [];
        if (/^Write-Error$/i.test(named(node, steps)) && /-(ErrorAction|EA)\s+Stop/i.test(steps.code(node)))
          return [{ ...base, s: 'throw', what: steps.say(givenTo(node, steps)[0] ?? node) }];
        return undefined;
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    const children = node.children.filter((one) => one.type !== 'comment');
    switch (node.type) {
      case 'variable': {
        const name = steps.code(node).replace(/^[$@]\{?(\w+:)?|\}$/g, '');
        if (/^null$/i.test(name)) return NOTHING;
        if (/^(true|false)$/i.test(name)) return { t: 'word', value: name.toLowerCase() as 'true' | 'false' };
        if (name === '_' || /^PSItem$/i.test(name)) return { t: 'name', name: 'it' };
        return { t: 'name', name: name.toLowerCase() === 'this' ? 'this' : plain(name) };
      }
      case 'command':
        return command(node, steps);
      case 'pipe':
        return piped(children, steps);
      case 'type_literal':
        return {
          t: 'name',
          name:
            steps
              .code(node)
              .replace(/^\[|\]$/g, '')
              .split('.')
              .pop() ?? '',
        };
      case 'cast_expression': {
        const value = field(node, 'value');
        return value && steps.say(value);
      }
      case 'string': {
        const said = steps.code(node);
        const quote = said.startsWith('@') ? 2 : 1;
        const pieces: Array<Say | string> = [];
        let at = quote;
        for (const one of children) {
          pieces.push(said.slice(at, one.start - node.start).replace(/\$\($/, ''));
          pieces.push(steps.say(one));
          at = one.end - node.start;
        }
        const rest = said.slice(at, said.length - quote).replace(/^\)/, '');
        return children.length === 0
          ? { t: 'text', value: rest }
          : { t: 'template', pieces: [...pieces, rest] };
      }
      case 'generic_token':
      case 'simple_name':
        return { t: 'text', value: steps.code(node) };
      case 'hash_literal_expression':
        return {
          t: 'object',
          keys: children.flatMap((one) =>
            one.children[0] ? [steps.code(one.children[0]).replace(/["']/g, '')] : [],
          ),
        };
      case 'unary_expression': {
        const [first] = children;
        if (!first) return undefined;
        return /^(!|-not\b)/i.test(steps.code(node)) ? { t: 'not', of: steps.say(first) } : undefined;
      }
      case 'binary_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return undefined;
        const between = (steps.code(field(node, 'operator')) || steps.whole.slice(left.end, right.start))
          .replace(/#.*|`/g, '')
          .trim()
          .toLowerCase()
          .replace(
            /^-(?:[ci](?=eq|ne|gt|ge|lt|le|like|match|contains|replace|split|notlike|notmatch))?(?=[a-z])/,
            '',
          );
        const [a, b] = [steps.say(left), steps.say(right)];
        const op = SIGNS[between];
        if (op) return { t: 'pair', op, a, b };
        const isNot = between.startsWith('not');
        const word = isNot ? between.slice(3) : between;
        if (word === 'in') {
          const has: Say = { t: 'call', fn: { t: 'member', of: b, name: 'includes' }, args: [a] };
          return isNot ? { t: 'not', of: has } : has;
        }
        const ask = ASKS[word];
        if (ask) {
          const does: Say = { t: 'call', fn: { t: 'member', of: a, name: ask }, args: [b] };
          return isNot ? { t: 'not', of: does } : does;
        }
        return between === 'f' ? a : { t: 'pair', op: between, a, b };
      }
      case 'member_expression': {
        const [of, name] = [field(node, 'object'), field(node, 'property')];
        if (!of || !name) return undefined;
        const said = steps.code(name);
        if (/^(Count|Length)$/i.test(said)) return { t: 'member', of: steps.say(of), name: 'length' };
        return { t: 'member', of: steps.say(of), name: plain(said) };
      }
      case 'call_expression': {
        const fn = field(node, 'function');
        const [of, name] = [field(fn, 'object'), steps.code(field(fn, 'property'))];
        const args = (field(node, 'arguments')?.children ?? []).map((one) => steps.say(one));
        if (of?.type !== 'type_literal') return undefined;
        const made = steps.say(of);
        if (/^new$/i.test(name)) return { t: 'call', fn: made, args, made: true };
        if (/^IsNullOr(Empty|WhiteSpace)$/i.test(name) && args[0]) return { t: 'not', of: args[0] };
        return { t: 'call', fn: { t: 'member', of: made, name: plain(name) }, args };
      }
      default:
        return undefined;
    }
  },
};

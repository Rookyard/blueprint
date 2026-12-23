/** Statements of Objective-C in plain words, where they're different from C's. */
import { cSteps, declared, real } from '../c/spec';
import type { CommonSteps, StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field } from '../tree';

const phrase = (words: string): Say => ({ t: 'phrase', words });
const blockIn = (node: CodeNode | undefined) =>
  node?.children.find((one) => one.type === 'compound_statement');

/** `[[Cart alloc] initWithOwner:owner]` is a cart made with an owner. */
function made(node: CodeNode, args: CodeNode[], steps: CommonSteps): Say | undefined {
  const receiver = field(node, 'receiver');
  const name = steps.code(node.children.find((one) => one.field === 'method'));
  const inner = /^init/.test(name) && receiver?.type === 'message_expression' ? receiver : node;
  const type = steps.code(field(inner, 'receiver'));
  const word = steps.code(inner.children.find((one) => one.field === 'method'));
  if (!/^(alloc|new)$/.test(word) || !/^[A-Z]\w*$/.test(type)) return undefined;
  return { t: 'call', fn: { t: 'name', name: type }, args: args.map((arg) => steps.say(arg)), made: true };
}

/** `for (Item *item in self.items) { ... }` */
export function eachIn(
  node: CodeNode,
): { name: CodeNode; type?: CodeNode; of: CodeNode; body?: CodeNode } | undefined {
  if (field(node, 'condition') || field(node, 'initializer') || field(node, 'update')) return undefined;
  const inner = real(node);
  const typeNode = inner.find((one) => one.field === 'type');
  const rest = inner.filter((one) => one !== typeNode && one.type !== 'type_qualifier');
  const [first, of, body] = rest;
  const name = first && (first.type === 'identifier' ? first : declared(first).name);
  return name && of && !/statement$/.test(of.type) ? { name, type: typeNode, of, body } : undefined;
}

export const objcSteps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'if_statement': {
        // Everybody writes `if (self = [super init])`, and what counts is what's in there.
        const cond = steps.code(field(node, 'condition')).replace(/^[\s(]+|[\s)]+$/g, '');
        const isUsual = /^self(\s*=\s*\[\s*super\b.*)?$/s.test(cond) && !field(node, 'alternative');
        return isUsual ? steps.body(field(node, 'consequence')) : cSteps.step?.(node, steps);
      }
      case 'assignment_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (steps.code(left) !== 'self' || !/^\[\s*super\b/.test(steps.code(right))) return undefined;
        return [{ ...base, s: 'do', what: phrase('Set up what it builds on') }];
      }
      case 'for_statement': {
        const each = eachIn(node);
        if (!each) return undefined;
        const body = steps.body(each.body);
        return [{ ...base, s: 'each', names: [steps.code(each.name)], of: steps.say(each.of), body }];
      }
      case 'try_statement': {
        const inside = (type: string) => node.children.find((one) => one.type === type);
        const [caught, last] = [inside('catch_clause'), inside('finally_clause')];
        const block = (at: CodeNode) => ({ range: steps.range(at), body: steps.body(blockIn(at)) });
        const step: Step = {
          ...base,
          s: 'try',
          body: steps.body(blockIn(node)),
          ...(caught ? { caught: block(caught) } : {}),
          ...(last && real(blockIn(last)).length > 0 ? { last: block(last) } : {}),
        };
        return [step];
      }
      case 'synchronized_statement':
        return [
          { ...base, s: 'do', what: phrase('Wait until nobody else is in here') },
          ...steps.body(blockIn(node)),
        ];
      default:
        return cSteps.step?.(node, steps);
    }
  },
  say: (node, steps) => {
    switch (node.type) {
      case 'message_expression': {
        const receiver = field(node, 'receiver');
        const label = node.children.find((one) => one.field === 'method');
        const args = real(node).filter((one) => one.field !== 'method' && one.field !== 'receiver');
        const name = steps.code(label);
        const own = made(node, args, steps);
        if (own || !receiver) return own;
        if (/^stringWithFormat$/.test(name) && args[0]) return steps.say(args[0]);
        const of: Say = steps.code(receiver) === 'super' ? { t: 'name', name: 'super' } : steps.say(receiver);
        return { t: 'call', fn: { t: 'member', of, name }, args: args.map((arg) => steps.say(arg)) };
      }
      case 'at_expression': {
        const [inner] = real(node);
        return inner && steps.say(inner);
      }
      case 'array_literal':
        return { t: 'list', items: real(node).map((one) => steps.say(one)) };
      case 'block_literal':
        return {
          t: 'function',
          params: steps.namesIn(node.children.find((one) => one.type === 'parameter_list')),
          body: steps.body(blockIn(node), true),
          range: steps.range(node),
        };
      default:
        return cSteps.say?.(node, steps);
    }
  },
  known: (name, args, steps) => {
    if (/^NSLog$/.test(name)) return phrase('Print a message');
    if (/^NS(C?)Assert\w*$/.test(name)) return phrase('Make sure it is right');
    const [, block] = args;
    if (name === 'dispatch_once' && block) return phrase('Do it only the first time');
    return cSteps.known?.(name, args, steps);
  },
};

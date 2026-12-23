/** Statements of Scala in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { type CodeNode, field, fields } from '../tree';

const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const kid = (node: CodeNode | undefined, kind: RegExp) =>
  node?.children.find((child) => kind.test(child.type));
const phrase = (words: string): Say => ({ t: 'phrase', words });
const number = (value: string): Say => ({ t: 'number', value });
const EMPTY: Say = { t: 'other', code: '' };

const PLAIN =
  /^(to(List|Seq|Vector|Set|Array|IndexedSeq|Map|String|Option|Right)|iterator|view|get|asInstanceOf|flatten)$/;
const LISTS: Record<string, string> = {
  sortBy: 'sort',
  sortWith: 'sort',
  sorted: 'sort',
  exists: 'some',
  forall: 'every',
  foldLeft: 'reduce',
  headOption: 'find',
};
const namesIn = (node: CodeNode | undefined, steps: CommonSteps): string[] =>
  node?.type === 'identifier'
    ? [steps.code(node)].filter((name) => name !== '_' && !/^\p{Lu}/u.test(name))
    : fields(node ?? ({ children: [] } as unknown as CodeNode), 'pattern').length > 0
      ? fields(node as CodeNode, 'pattern').flatMap((child) => namesIn(child, steps))
      : real(node).flatMap((child) => namesIn(child, steps));

/** The statements of `{ tea => ... }` and what it takes. */
function lambda(
  node: CodeNode | undefined,
  steps: CommonSteps,
): { names: string[]; body: Step[] } | undefined {
  const only =
    node && /^(arguments|block)$/.test(node.type) && real(node).length === 1 ? real(node)[0] : node;
  if (only?.type !== 'lambda_expression') return undefined;
  const at = field(only, 'parameters');
  const body = real(only).filter((child) => child !== at);
  const [first] = body;
  const inside =
    body.length === 1 && first
      ? steps.body(first, true)
      : steps.body({ ...only, type: 'block', children: body }, true);
  return {
    names:
      at?.type === 'identifier'
        ? [steps.code(at)]
        : real(at).map((one) => steps.code(field(one, 'name') ?? one)),
    body: inside,
  };
}
/** What stands between the last `<-` of a `for` and what it does. */
const betweenBody = (node: CodeNode, steps: CommonSteps) => {
  const [list, body] = [field(node, 'enumerators'), field(node, 'body')];
  return list && body
    ? steps
        .code(node)
        .slice(list.end - node.start, body.start - node.start)
        .replace(/^[\s})]+/, '')
    : '';
};
const asLoop = (steps: Step[]): Step[] =>
  steps.map(
    (step): Step =>
      step.s === 'return' && step.brief && step.what ? { ...step, s: 'do', what: step.what } : step,
  );

/** `: Unit =` in front of the last line: it's done, and nothing comes back. */
const givesNothing = (last: CodeNode, steps: CommonSteps) => {
  if (last.type === 'for_expression') return /\byield\s*\(\s*\)$/.test(steps.code(last));
  let at: CodeNode | undefined = last;
  while (at && !/^(function_definition|lambda_expression|template_body)$/.test(at.type)) at = at.parent;
  return at?.type === 'function_definition' && steps.code(field(at, 'return_type')) === 'Unit';
};
/** `{ case Some(cart) => ... }` in place of a function. */
const cased = (node: CodeNode, steps: CommonSteps): Say => ({
  t: 'function',
  params: [],
  body: [steps.answers({ ...node, children: [node], type: 'cases' })],
  range: steps.range(node),
});

export const steps: StepSpec = {
  givesLast: true,
  givesNothing,
  step: (node, steps) => {
    const base = steps.base(node);
    switch (node.type) {
      case 'val_definition':
      case 'var_definition': {
        const value = field(node, 'value');
        return value
          ? [
              {
                ...base,
                s: 'make',
                names: namesIn(field(node, 'pattern'), steps),
                from: steps.say(value),
                taken: false,
              },
            ]
          : [];
      }
      case 'case_clause':
        return steps.body(field(node, 'body'));
      case 'for_expression': {
        const [first, ...more] = real(field(node, 'enumerators'));
        const [name, of] = real(first);
        if (!name || !of) return undefined;
        // One thing after the other, as with futures: `for { a <- find(1); _ <- save(a) } yield a`.
        const isEach = (one: CodeNode) => real(one).length === 2 && steps.code(one).includes('<-');
        if (/^\s*yield\b/.test(betweenBody(node, steps)) && more.some(isEach)) {
          const body = field(node, 'body');
          const all = [first, ...more].flatMap((one): Step[] => {
            const [left, right] = real(one);
            if (!one || !left || !right) return [];
            const names = namesIn(left, steps);
            const from = steps.say(right);
            return names.length === 0
              ? [{ ...steps.base(one), s: 'do', what: from }]
              : [{ ...steps.base(one), s: 'make', names, from, taken: false }];
          });
          const isNothing = !body || /^\(\s*\)$/.test(steps.code(body));
          return isNothing
            ? all
            : [...all, { ...steps.base(body), s: 'return', what: steps.say(body), brief: true }];
        }
        const inside = steps.body(field(node, 'body'));
        const guards = more.flatMap((one) =>
          one.children[0]?.type === 'guard' ? (field(one.children[0], 'condition') ?? []) : [],
        );
        const makes = more.flatMap((one): Step[] => {
          const [left, right] = real(one);
          return left && right
            ? [
                {
                  ...steps.base(one),
                  s: 'make',
                  names: namesIn(left, steps),
                  from: steps.say(right),
                  taken: false,
                },
              ]
            : [];
        });
        const [guard] = guards;
        const all = [...makes, ...inside];
        const body: Step[] = guard
          ? [
              {
                ...steps.base(guard),
                s: 'if',
                cond: steps.condition(guard),
                yes: all,
                yesRange: steps.range(node),
                no: [],
              },
            ]
          : all;
        return [{ ...base, s: 'each', names: namesIn(name, steps), of: steps.say(of), body }];
      }
      case 'infix_expression': {
        const [left, sign, right] = [
          field(node, 'left'),
          steps.code(field(node, 'operator')),
          field(node, 'right'),
        ];
        if (left && right && /^[-+*/]=$/.test(sign))
          return [{ ...base, s: 'set', target: steps.say(left), op: sign, value: steps.say(right) }];
        return undefined;
      }
      case 'call_expression': {
        // `teas.foreach { tea => ... }` is a loop.
        const fn = field(node, 'function');
        const given = field(node, 'arguments');
        const on = field(fn, 'value');
        // `store.find(id).map { case Some(cart) => ... }` decides by what was found.
        if (given?.type === 'case_block' && on)
          return [
            { ...steps.answers({ ...node, children: real(given) }), ...base, on: steps.say(on) } as Step,
          ];
        const inside =
          steps.code(field(fn, 'field')) === 'foreach' ? lambda(field(node, 'arguments'), steps) : undefined;
        const of = field(fn, 'value');
        return inside && of
          ? [{ ...base, s: 'each', names: inside.names, of: steps.say(of), body: asLoop(inside.body) }]
          : undefined;
      }
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    const children = real(node);
    const [first] = children;
    switch (node.type) {
      case 'identifier': {
        const name = steps.code(node);
        return name === 'None' || name === 'Nil' ? NOTHING : { t: 'name', name };
      }
      case 'wildcard':
        return EMPTY;
      case 'integer_literal':
      case 'floating_point_literal':
        return number(steps.code(node).replace(/[lLfFdD]$/, ''));
      case 'interpolated_string_expression': {
        const text = kid(node, /^interpolated_string$/);
        if (!text) return undefined;
        const pieces: Array<Say | string> = [];
        const said = steps.code(text);
        const quote = said.startsWith('"""') ? 3 : 1;
        let at = quote;
        for (const one of real(text)) {
          pieces.push(said.slice(at, one.start - text.start));
          let inside = real(one)[0];
          if (inside?.type === 'block') inside = real(inside)[0];
          pieces.push(inside ? steps.say(inside) : EMPTY);
          at = one.end - text.start;
        }
        pieces.push(said.slice(at, said.length - quote));
        return { t: 'template', pieces };
      }
      case 'stable_identifier':
        return { t: 'name', name: steps.code(children[children.length - 1]) };
      case 'typed_pattern':
        return { t: 'name', name: steps.code(field(node, 'type')).replace(/\[.*$/s, '') };
      case 'case_class_pattern':
        return { t: 'name', name: steps.code(field(node, 'type')) };
      case 'generic_function': {
        const fn = field(node, 'function');
        return fn && steps.say(fn);
      }
      case 'field_expression': {
        const [of, name] = [field(node, 'value'), steps.code(field(node, 'field'))];
        if (!of) return undefined;
        if (PLAIN.test(name)) return steps.say(of);
        const length: Say = { t: 'member', of: steps.say(of), name: 'length' };
        if (/^(size|length)$/.test(name)) return length;
        if (name === 'isEmpty') return { t: 'pair', op: '==', a: length, b: number('0') };
        if (name === 'nonEmpty') return { t: 'pair', op: '>', a: length, b: number('0') };
        if (name === 'isDefined') return { t: 'pair', op: '!=', a: steps.say(of), b: NOTHING };
        if (/^\p{Lu}\w*$/u.test(steps.code(of)) && /^\p{Lu}/u.test(name)) return { t: 'name', name };
        return undefined;
      }
      case 'infix_expression': {
        const [left, sign, right] = [field(node, 'left'), field(node, 'operator'), field(node, 'right')];
        if (sign?.type !== 'identifier' || !left || !right) return undefined;
        return {
          t: 'call',
          fn: { t: 'member', of: steps.say(left), name: steps.code(sign) },
          args: [steps.say(right)],
        };
      }
      case 'lambda_expression': {
        const said = lambda(node, steps);
        return said && { t: 'function', params: said.names, body: said.body, range: steps.range(node) };
      }
      case 'case_block':
        return cased(node, steps);
      case 'block':
        return children.length === 1 && first ? steps.say(first) : undefined;
      case 'match_expression': {
        const on = field(node, 'value');
        return on && steps.say(on);
      }
      case 'call_expression': {
        const fn = field(node, 'function');
        const list = field(node, 'arguments');
        const args = list?.type === 'case_block' ? [list] : real(list);
        // The second list of `pay(1)(context)` says nothing more.
        if (fn?.type === 'call_expression') return steps.say(fn);
        const bare = fn?.type === 'generic_function' ? field(fn, 'function') : fn;
        const of = bare?.type === 'field_expression' ? field(bare, 'value') : undefined;
        const name = steps.code(field(bare, 'field') ?? bare);
        const values = args.map((arg) => steps.say(arg));
        if (!of) {
          if (/^(Some|Option|Right|Left|Success)$/.test(name) && args[0]) return values[0];
          if (/^(List|Seq|Vector|Set|Array|Map|Nil)$/.test(name))
            return name === 'Map' ? { t: 'object', keys: [] } : { t: 'list', items: values };
          if (/^print(ln)?$/.test(name)) return phrase('Print a message');
          if (/^\p{Lu}/u.test(name)) return { t: 'call', fn: { t: 'name', name }, args: values, made: true };
          return undefined;
        }
        if (/^_?log(ger)?$/i.test(steps.code(of).split('.').pop() ?? '')) {
          if (name === 'error') return phrase('Log an error');
          return phrase(/^warn/.test(name) ? 'Log a warning' : 'Log a message');
        }
        if (PLAIN.test(name)) return steps.say(of);
        if (name === 'successful' && steps.code(of) === 'Future') return values[0];
        if (name === 'getOrElse' && args[0])
          return { t: 'pair', op: '??', a: steps.say(of), b: values[0] ?? EMPTY };
        return { t: 'call', fn: { t: 'member', of: steps.say(of), name: LISTS[name] ?? name }, args: values };
      }
      default:
        return undefined;
    }
  },
};

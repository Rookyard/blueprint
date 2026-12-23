/** Statements of C# in plain words. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step } from '../parts/model';
import { thing, wordsIn } from '../parts/words';
import { type CodeNode, field, fields } from '../tree';

const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const phrase = (words: string): Say => ({ t: 'phrase', words });
const EMPTY: Say = { t: 'other', code: '' };

/** These change how something is held, not what it is. */
const PLAIN =
  /^(To(List|Array|HashSet|Immutable\w+)(Async)?|As(NoTracking\w*|Tracking|Queryable|Enumerable|ReadOnly|Span|Memory|SplitQuery)|ConfigureAwait|WithCancellation|GetAwaiter|GetResult|ToString|Include|ThenInclude|Value|Result|AsParallel)$/;
const LOGGERS = /(^|\.)_?(\w*[lL]og(ger)?|Debug|Trace)$/;

/** What a controller or a small web API answers. */
const ANSWERS: Record<string, string> = {
  NotFound: 'not found',
  BadRequest: 'a bad request',
  Unauthorized: 'not signed in',
  Forbid: 'not allowed',
  Conflict: 'a conflict',
  NoContent: 'nothing more to say',
  ValidationProblem: 'what is wrong with it',
  Problem: 'a problem',
  UnprocessableEntity: 'what is wrong with it',
};
const lower = (name: string) => name.replace(/^_+/, '').replace(/^\p{Lu}(?=\p{Ll})/u, (a) => a.toLowerCase());

/** The name in `Find<Cart>`, without the types. */
const bare = (node: CodeNode | undefined, steps: CommonSteps) => steps.code(node).replace(/\s*<.*$/s, '');

/** What `new()` makes, by where it stands. */
function madeHere(node: CodeNode, steps: CommonSteps): string {
  let at = node.parent;
  if (at?.type === 'variable_declarator') at = at.parent;
  if (at && /^(return_statement|arrow_expression_clause)$/.test(at.type)) {
    while (at && !/^(method|property)_declaration$|^local_function|lambda|anonymous/.test(at.type))
      at = at.parent;
    const gives = at && (field(at, 'returns') ?? field(at, 'type'));
    return /lambda|anonymous/.test(at?.type ?? '')
      ? ''
      : bare(gives, steps) === 'Task'
        ? steps.code(gives).replace(/^Task<|(<.*)?>$/g, '')
        : bare(gives, steps);
  }
  const written = at && /^(variable|property)_declaration$/.test(at.type) ? field(at, 'type') : undefined;
  return written ? bare(written, steps) : '';
}
/** `return size switch { > 3 => "big", _ => "small" }` gives back one of several. */
function chosen(node: CodeNode, steps: CommonSteps): Step[] {
  const [on, ...arms] = real(node);
  return [
    {
      ...steps.base(node),
      s: 'switch',
      on: on ? steps.say(on) : EMPTY,
      cases: arms.map((arm) => {
        const parts = real(arm);
        const [first] = parts;
        const what = parts[parts.length - 1];
        const isRest = first?.type === 'discard';
        return {
          range: steps.range(arm),
          values: isRest ? [] : [caseOf(first, steps)],
          body: !what
            ? []
            : what.type === 'throw_expression'
              ? steps.own(what)
              : [{ ...steps.base(what), s: 'return', what: steps.say(what) }],
        };
      }),
    },
  ];
}
/** What comes before `?.`, for the names after it. */
let before: Say = EMPTY;

function make(node: CodeNode, steps: CommonSteps): Step[] {
  return real(node).flatMap((one): Step[] => {
    if (one.type !== 'variable_declarator') return [];
    const name = field(one, 'name');
    const value = real(one).find((child) => child !== name && child.type !== 'bracketed_argument_list');
    if (!name || !value) return [];
    return [
      { ...steps.base(node), s: 'make', names: [steps.code(name)], from: steps.say(value), taken: false },
    ];
  });
}
/** Whether the function around `=> x` gives something back. */
function givesBack(node: CodeNode, steps: CommonSteps): boolean {
  const { parent } = node;
  if (!parent || /^(constructor|destructor)_declaration$/.test(parent.type)) return false;
  if (parent.type === 'accessor_declaration') return steps.code(parent).startsWith('get');
  const gives = steps.code(field(parent, 'returns') ?? field(parent, 'type'));
  return !/^(void|Task|ValueTask)$/.test(gives);
}
/** `null`, `not null`, `State.Open`, `Item item`. */
function matches(of: Say, node: CodeNode | undefined, steps: CommonSteps): Say {
  if (!node) return of;
  const [first] = real(node);
  switch (node.type) {
    case 'negated_pattern': {
      const inner = matches(of, first, steps);
      if (inner.t === 'pair' && inner.op === '==') return { ...inner, op: '!=' };
      return inner.t === 'type' ? { ...inner, not: true } : { t: 'not', of: inner };
    }
    case 'declaration_pattern':
    case 'type_pattern':
      return { t: 'type', of, name: bare(field(node, 'type'), steps) };
    case 'constant_pattern': {
      // `is Item` and `is Open` look the same.
      if (first?.type === 'identifier') return { t: 'type', of, name: steps.code(first) };
      return { t: 'pair', op: '==', a: of, b: first ? steps.say(first) : NOTHING };
    }
    case 'relational_pattern': {
      const op = /^[<>]=?/.exec(steps.code(node))?.[0] ?? '==';
      return { t: 'pair', op, a: of, b: first ? steps.say(first) : NOTHING };
    }
    case 'and_pattern':
    case 'or_pattern': {
      const [a, b] = [matches(of, field(node, 'left'), steps), matches(of, field(node, 'right'), steps)];
      return { t: 'pair', op: node.type === 'and_pattern' ? '&&' : '||', a, b };
    }
    case 'parenthesized_pattern':
      return matches(of, first, steps);
    case 'recursive_pattern': {
      const written = field(node, 'type');
      if (written) return { t: 'type', of, name: bare(written, steps) };
      const parts = real(real(node).find((child) => child.type === 'property_pattern_clause'));
      if (parts.length === 0) return { t: 'pair', op: '!=', a: of, b: NOTHING };
      const all = parts.map((part): Say => {
        const [name, second] = real(part);
        const member: Say = { t: 'member', of, name: lower(steps.code(name)) };
        return matches(member, second, steps);
      });
      return all.reduce((a, b) => ({ t: 'pair', op: '&&', a, b }));
    }
    case 'var_pattern':
      return { t: 'pair', op: '!=', a: of, b: NOTHING };
    default:
      return of;
  }
}
/** What a case is about, as a value. */
function caseOf(node: CodeNode | undefined, steps: CommonSteps): Say {
  if (!node) return EMPTY;
  const [first] = real(node);
  if (node.type === 'constant_pattern' && first) return steps.say(first);
  if (node.type === 'relational_pattern' && first) {
    const sign = /^[<>]=?/.exec(steps.code(node))?.[0] ?? '';
    const words = { '>': 'more than', '<': 'less than', '>=': 'at least', '<=': 'at most' }[sign] ?? '';
    return { t: 'name', name: `${words} ${steps.code(first)}` };
  }
  if (/^(declaration|type|recursive)_pattern$/.test(node.type)) {
    const written = field(node, 'type');
    if (written) return { t: 'name', name: lower(bare(written, steps)) };
  }
  return { t: 'other', code: steps.code(node) };
}
const isPattern = (node: CodeNode) => /_pattern$|^discard$/.test(node.type);

export const steps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    const children = real(node);
    switch (node.type) {
      case 'local_declaration_statement':
        return children.flatMap((child) => (child.type === 'variable_declaration' ? make(child, steps) : []));
      case 'variable_declaration':
        return make(node, steps);
      case 'return_statement':
        return children[0]?.type === 'switch_expression' ? chosen(children[0], steps) : undefined;
      case 'constructor_initializer':
      case 'local_function_statement':
        return [];
      case 'arrow_expression_clause': {
        const [only] = children;
        if (!only) return [];
        if (!givesBack(node, steps) || only.type === 'throw_expression') return steps.own(only);
        if (only.type === 'switch_expression') return chosen(only, steps);
        return [{ ...base, s: 'return', what: steps.say(only), brief: true }];
      }
      // Reading it says what it is. What happens when it's set comes second.
      case 'accessor_list':
        return children.flatMap((one) => steps.body(field(one, 'body')));
      case 'using_statement': {
        const body = field(node, 'body');
        const first = children.find((child) => child !== body);
        return [...(first?.type === 'variable_declaration' ? make(first, steps) : []), ...steps.body(body)];
      }
      case 'lock_statement':
      case 'fixed_statement':
      case 'checked_statement':
      case 'unsafe_statement':
        return steps.body(children[children.length - 1]);
      // `shop.Added += OnAdded`
      case 'assignment_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return undefined;
        const sign = steps.signOf(node, left, right);
        const isHandler =
          /^(lambda|anonymous_method)_expression$/.test(right.type) ||
          (right.type === 'identifier' && /^\p{Lu}\w*\p{Ll}/u.test(steps.code(right)));
        if (!/^[+-]=$/.test(sign) || !isHandler) return undefined;
        const name = bare(left.type === 'member_access_expression' ? field(left, 'name') : left, steps);
        const said: Say = { t: 'text', value: wordsIn(name.replace(/^On(?=\p{Lu})/u, '')).join(' ') };
        const fn = sign === '+=' ? 'addEventListener' : 'removeEventListener';
        const of = left.type === 'member_access_expression' ? field(left, 'expression') : undefined;
        const on: Say = of ? steps.say(of) : { t: 'name', name: 'this' };
        const args = [said, steps.say(right)];
        return steps.does(node, { t: 'call', fn: { t: 'member', of: on, name: fn }, args });
      }
      case 'yield_statement': {
        const [what] = children;
        if (!what) return [{ ...base, s: 'return' }];
        const said = steps.code(what);
        const long = /^new WaitForSeconds(?:Realtime)?\(([^()]+)\)$/.exec(said)?.[1];
        if (long)
          return steps.does(
            node,
            phrase(
              `Wait ${/^[\d.]+f?$/.test(long) ? `${long.replace('f', '')} seconds` : `for ${thing(steps.say(real(real(field(what, 'arguments'))[0])[0] ?? what)) || 'a moment'}`}`,
            ),
          );
        if (/^(null|new WaitFor\w+\(\))$/.test(said))
          return steps.does(node, phrase('Wait for the next frame'));
        if (/^StartCoroutine\(/.test(said)) return steps.does(node, steps.say(what));
        return steps.does(node, phrase(`Hand out ${thing(steps.say(what)) || 'the next one'}`));
      }
      case 'throw_expression':
        return [{ ...base, s: 'throw', what: children[0] && steps.say(children[0]) }];
      case 'for_statement': {
        const start = field(node, 'initializer');
        const [one] = real(start).filter((child) => child.type === 'variable_declarator');
        const cond = field(node, 'condition');
        const name = field(one, 'name');
        const from = real(one).find((child) => child !== name);
        const to = field(cond, 'right');
        const isUp = /\+\+|\+=/.test(steps.code(field(node, 'update')));
        if (!isUp || !name || !from || !to || steps.code(field(cond, 'left')) !== steps.code(name))
          return undefined;
        return [
          {
            ...base,
            s: 'count',
            name: steps.code(name),
            from: steps.say(from),
            to: steps.say(to),
            body: steps.body(field(node, 'body')),
          },
        ];
      }
      case 'switch_statement': {
        const cases = real(field(node, 'body')).map((one) => {
          const values = real(one).filter(isPattern);
          const rest = one.children.filter((child) => !isPattern(child) && child.type !== 'when_clause');
          return { one, values, rest };
        });
        const joined: Extract<Step, { s: 'switch' }>['cases'] = [];
        let waiting: Say[] = [];
        for (const { one, values, rest } of cases) {
          waiting.push(...values.map((value) => caseOf(value, steps)));
          if (rest.length === 0) continue;
          const body = steps.body({ ...one, type: 'block', children: rest });
          joined.push({
            range: steps.range(one),
            values: values.length > 0 ? waiting : [],
            body: body.filter((step) => step.s !== 'stop' || step.next),
          });
          waiting = [];
        }
        const on = field(node, 'value');
        return [{ ...base, s: 'switch', on: on ? steps.condition(on) : EMPTY, cases: joined }];
      }
      default:
        return undefined;
    }
  },
  say: (node, steps) => {
    const children = real(node);
    const [first] = children;
    switch (node.type) {
      case 'identifier':
        return { t: 'name', name: lower(steps.code(node)) || steps.code(node) };
      case 'real_literal':
      case 'integer_literal':
        return { t: 'number', value: steps.code(node).replace(/(?<=\d)[a-zA-Z]+$/, '') };
      case 'generic_name':
        return first && steps.say(first);
      case 'argument':
      case 'bracketed_argument_list':
      case 'as_expression': {
        const value = node.type === 'argument' ? children[children.length - 1] : first;
        return value && steps.say(value);
      }
      case 'cast_expression': {
        const value = field(node, 'value');
        return value && steps.say(value);
      }
      case 'checked_expression':
      case 'ref_expression':
      case 'throw_expression':
      case 'with_expression':
        return first ? steps.say(first) : { t: 'name', name: 'this' };
      case 'postfix_unary_expression':
        return first && steps.say(first);
      case 'member_access_expression': {
        const of = field(node, 'expression');
        const name = bare(field(node, 'name'), steps);
        if (!of) return { t: 'name', name: lower(name) };
        if (PLAIN.test(name)) return steps.say(of);
        // `State.Open` is just "open".
        if (/^\p{Lu}\w*$/u.test(steps.code(of)) && /^\p{Lu}/u.test(name))
          return { t: 'name', name: lower(name) };
        return {
          t: 'member',
          of: steps.say(of),
          name: /^(Count|Length)$/.test(name) ? 'length' : lower(name),
        };
      }
      case 'member_binding_expression': {
        const name = bare(field(node, 'name'), steps);
        if (PLAIN.test(name)) return before;
        return { t: 'member', of: before, name: /^(Count|Length)$/.test(name) ? 'length' : lower(name) };
      }
      case 'conditional_access_expression': {
        const cond = field(node, 'condition');
        const rest = children.find((child) => child !== cond);
        if (!cond || !rest) return undefined;
        const was = before;
        before = steps.say(cond);
        const said = steps.say(rest);
        before = was;
        return said;
      }
      case 'invocation_expression':
        return called(node, steps);
      case 'implicit_object_creation_expression': {
        const name = madeHere(node, steps);
        if (/^(List|HashSet|Queue|Stack|I?Collection|ObservableCollection)$/.test(name))
          return { t: 'list', items: [] };
        if (/Dictionary$/.test(name)) return { t: 'object', keys: [] };
        return { t: 'call', fn: { t: 'name', name: name || 'one' }, args: [], made: true };
      }
      case 'object_creation_expression': {
        const name = bare(field(node, 'type'), steps);
        const filled = field(node, 'initializer');
        if (/^(List|HashSet|Queue|Stack|SortedSet|ObservableCollection)$/.test(name))
          return { t: 'list', items: real(filled).map((one) => steps.say(one)) };
        if (/Dictionary$/.test(name)) return { t: 'object', keys: [] };
        return undefined;
      }
      case 'anonymous_object_creation_expression':
        return {
          t: 'object',
          keys: children
            .filter((child) => child.type === 'identifier')
            .map((child) => lower(steps.code(child))),
        };
      case 'collection_expression':
        return {
          t: 'list',
          items: children.map((child) => {
            const inner = real(real(child)[0])[0];
            return inner ? steps.say(inner) : EMPTY;
          }),
        };
      case 'implicit_array_creation_expression':
      case 'array_creation_expression': {
        const items = children.find((child) => child.type === 'initializer_expression');
        return { t: 'list', items: real(items).map((one) => steps.say(one)) };
      }
      case 'is_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        return left && { t: 'type', of: steps.say(left), name: bare(right, steps) };
      }
      case 'is_pattern_expression': {
        const of = field(node, 'expression');
        return of && matches(steps.say(of), field(node, 'pattern'), steps);
      }
      case 'typeof_expression':
        return { t: 'name', name: bare(field(node, 'type'), steps) };
      case 'lambda_expression': {
        const taken = field(node, 'parameters');
        const params =
          taken?.type === 'implicit_parameter'
            ? [steps.code(taken)]
            : real(taken).flatMap((one) => (field(one, 'name') ? [steps.code(field(one, 'name'))] : []));
        const body = field(node, 'body');
        const isBlock = body?.type === 'block';
        const said: Step[] = !body
          ? []
          : isBlock
            ? steps.body(body, true)
            : /assignment/.test(body.type)
              ? steps.own(body)
              : [{ ...steps.base(body), s: 'return', what: steps.say(body), brief: true }];
        return { t: 'function', params, body: said, range: steps.range(node) };
      }
      case 'anonymous_method_expression': {
        const body = node.children.find((child) => child.type === 'block');
        return { t: 'function', params: [], body: steps.body(body, true), range: steps.range(node) };
      }
      case 'switch_expression':
        return first ? { t: 'phrase', words: `what fits ${thing(steps.say(first)) || 'it'}` } : undefined;
      case 'query_expression': {
        const from = field(children[0], 'name');
        const [of] = real(children[0]).filter((child) => child !== from && child.field !== 'type');
        const where = children.find((child) => child.type === 'where_clause');
        const cond = real(where)[0];
        if (!of || !from) return undefined;
        const what: Say = { t: 'name', name: steps.code(from) };
        return {
          t: 'each',
          of: steps.say(of),
          names: [steps.code(from)],
          body: what,
          ...(cond ? { when: steps.say(cond) } : {}),
        };
      }
      case 'tuple_expression':
        return { t: 'list', items: children.map((child) => steps.say(child)) };
      case 'declaration_expression': {
        const names = fields(node, 'name').map((name) => steps.code(name));
        return { t: 'name', name: names[0] ?? 'it' };
      }
      default:
        return undefined;
    }
  },
};

/** Calls whose name says little, or something else than what they do. */
function called(node: CodeNode, steps: CommonSteps): Say | undefined {
  const fn = field(node, 'function');
  if (!fn) return undefined;
  const args = real(field(node, 'arguments')).map((one) =>
    one.type === 'argument' ? (real(one).pop() ?? one) : one,
  );
  const [first] = args;
  const isMember = fn.type === 'member_access_expression';
  const on = isMember ? field(fn, 'expression') : undefined;
  const name = bare(isMember || fn.type === 'member_binding_expression' ? field(fn, 'name') : fn, steps);
  const of = steps.code(on);
  const values = () => args.map((arg) => steps.say(arg));
  const onSay = (): Say => (on ? steps.say(on) : before);
  const hasOne = on !== undefined || fn.type === 'member_binding_expression';

  if (/(^|\.)(Console|Debug)$/.test(of) && /^(Write|WriteLine|Print)$/.test(name))
    return phrase('Print a message');
  if (LOGGERS.test(of)) {
    if (/^(LogError|LogCritical|Error|Fatal|Critical|LogException)$/.test(name))
      return phrase('Log an error');
    if (/^(LogWarning|Warn|Warning)$/.test(name)) return phrase('Log a warning');
    if (/^(Log\w*|Info|Information|Debug|Trace|Verbose|WriteLine)$/.test(name))
      return phrase('Log a message');
  }
  if (/^ThrowIf(Null\w*|LessThan\w*|GreaterThan\w*|Negative\w*|Zero)$/.test(name) && first)
    return phrase(
      `Make sure ${thing(steps.say(first)) || 'it'} is ${name.startsWith('ThrowIfNull') ? 'there' : 'right'}`,
    );
  if (name === 'nameof' && first) return { t: 'text', value: steps.code(first) };
  if (/^string$/i.test(of) && /^IsNullOr(Empty|WhiteSpace)$/.test(name) && first)
    return {
      t: 'pair',
      op: '==',
      a: { t: 'member', of: steps.say(first), name: 'length' },
      b: { t: 'number', value: '0' },
    };
  if (of === 'Task' && name === 'Delay' && first) {
    const long = thing(steps.say(first));
    return phrase(long ? `Wait ${long}${/^\d+$/.test(long) ? ' ms' : ''}` : 'Wait a moment');
  }
  if (of === 'Task' && /^(FromResult|Run)$/.test(name) && first) return steps.say(first);
  if (/^(Destroy|DestroyImmediate)$/.test(name) && first)
    return phrase(
      `Remove ${steps.code(first) === 'gameObject' ? 'itself' : thing(steps.say(first)) || 'it'} from the game`,
    );
  // `services.AddScoped<IStore, FileStore>()`
  const types = real(
    (fn.type === 'generic_name' ? fn : field(fn, 'name'))?.children.find(
      (one) => one.type === 'type_argument_list',
    ),
  );
  const last = types[types.length - 1];
  if (
    last &&
    /^(Try)?Add(Keyed)?(Scoped|Singleton|Transient|HostedService|DbContext\w*|HttpClient)$/.test(name)
  )
    return phrase(`Register ${wordsIn(bare(last, steps)).join(' ')}`);
  if (of === 'Input' && /^Get(Mouse)?(Button|Key)(Down|Up)?$/.test(name) && first)
    return {
      t: 'pair',
      op: '==',
      a: steps.say(first),
      b: { t: 'name', name: name.endsWith('Up') ? 'released' : 'pressed' },
    };
  if (name === 'Instantiate' && first)
    return { t: 'call', fn: { t: 'name', name: 'create' }, args: [steps.say(first)] };
  if (name === 'CompareTag' && first)
    return { t: 'pair', op: '==', a: { t: 'name', name: 'tag' }, b: steps.say(first) };
  // `if (map.TryGetValue(id, out var cart))` asks whether there's a cart.
  const out = args[args.length - 1];
  if (/^Try\p{Lu}/u.test(name) && out?.type === 'declaration_expression')
    return { t: 'pair', op: '!=', a: steps.say(out), b: NOTHING };
  if (name === 'StartCoroutine' && first) return steps.say(first);
  if (name === 'Invoke' && hasOne) {
    // `Added?.Invoke(cart)` tells everyone who waits for it.
    const event = onSay();
    const said = event.t === 'member' ? event.name : event.t === 'name' ? event.name : '';
    const about = wordsIn(said.replace(/^on(?=\p{Lu})/iu, '')).join(' ');
    return said ? phrase(`Tell others about ${about}`) : undefined;
  }
  if (/^Wait(Async|One)?$/.test(name) && hasOne && args.length === 0) {
    const what = onSay();
    const said = what.t === 'member' || what.t === 'name' ? wordsIn(what.name).join(' ') : '';
    if (said) return phrase(`Wait for the ${said}`);
  }
  if (!hasOne || /^(Results|TypedResults|Result)$/.test(of)) {
    if (Object.hasOwn(ANSWERS, name) && args.length < 3) return { t: 'text', value: ANSWERS[name] ?? '' };
    if (
      /^(Ok|Json|Content|View|Page|PartialView|Success)$/.test(name) &&
      (hasOne || node.parent?.type !== 'expression_statement')
    ) {
      if (first) return steps.say(first);
      return { t: 'text', value: /View|Page/.test(name) ? 'the page' : 'done' };
    }
    if (/^(CreatedAt(Action|Route)|Created)$/.test(name)) {
      const last = args[args.length - 1];
      return last ? steps.say(last) : phrase('what was made');
    }
    if (/^Redirect\w*$/.test(name)) return phrase('another page to go to');
  }
  if (!hasOne)
    return { t: 'call', fn: { t: 'name', name: isMember ? lower(name) : lower(name) }, args: values() };
  if (PLAIN.test(name) || (/^To\p{Lu}/u.test(name) && args.length === 0)) return onSay();
  const length: Say = { t: 'member', of: onSay(), name: 'length' };
  if (name === 'Count' && args.length === 0) return length;
  if (/^Any(Async)?$/.test(name) && (args.length === 0 || first?.type !== 'lambda_expression'))
    return { t: 'pair', op: '>', a: length, b: { t: 'number', value: '0' } };
  if (name === 'Equals' && first && args.length === 1)
    return { t: 'pair', op: '==', a: onSay(), b: steps.say(first) };
  if (/^(TryGetValue|ContainsKey)$/.test(name) && first)
    return { t: 'call', fn: { t: 'member', of: onSay(), name: 'has' }, args: [steps.say(first)] };
  const lambda = first?.type === 'lambda_expression' ? field(first, 'body') : undefined;
  // `teas.Where(tea => tea.InStock)`
  if (name === 'Where' && lambda && lambda.type !== 'block')
    return { t: 'call', fn: { t: 'member', of: onSay(), name: 'filter' }, args: values() };
  return { t: 'call', fn: { t: 'member', of: onSay(), name: linq(name) }, args: values() };
}
/** Words that the rest of the app already knows how to say. */
const LINQ: Record<string, string> = {
  Select: 'map',
  Any: 'some',
  All: 'every',
  OrderBy: 'sort',
  OrderByDescending: 'sort',
  FirstOrDefault: 'find',
  First: 'find',
  FirstOrDefaultAsync: 'find',
  FirstAsync: 'find',
  SingleOrDefault: 'find',
  SingleOrDefaultAsync: 'find',
  Single: 'find',
  Aggregate: 'reduce',
  Remove: 'delete',
};
const linq = (name: string) => LINQ[name] ?? lower(name).replace(/(?<=\w{3})Async$/, '');

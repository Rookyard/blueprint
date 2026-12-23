/** Statements of Kotlin in plain words. A `@Composable` is said by what it shows. */
import { type CommonSteps, NOTHING, type StepSpec } from '../common';
import type { Say, Step, Tag } from '../parts/model';
import { thing } from '../parts/words';
import { type CodeNode, field } from '../tree';
import { kid, pieces, real } from './nodes';

const phrase = (words: string): Say => ({ t: 'phrase', words });
const EMPTY: Say = { t: 'other', code: '' };
const number = (value: string): Say => ({ t: 'number', value });

/** These change how something is held, not what it is. */
const PLAIN =
  /^(to(List|MutableList|Set|MutableSet|TypedArray|Map|MutableMap|String)|as(Sequence|StateFlow|SharedFlow|LiveData|Reversed)|collectAsState(WithLifecycle)?|observeAsState|await|orEmpty|value|stateIn|shareIn|requireNotNull|checkNotNull|flowOn)$/;
const LOGGERS = /^(Log|Timber|_?log(ger)?|LOG|LOGGER)$/;

/** What Compose brings along, as the kinds of things everybody knows. */
const BLOCKS: Record<string, string> = {
  Text: 'p',
  BasicText: 'p',
  Button: 'button',
  TextButton: 'button',
  OutlinedButton: 'button',
  IconButton: 'button',
  FloatingActionButton: 'button',
  TextField: 'input',
  OutlinedTextField: 'input',
  BasicTextField: 'input',
  Checkbox: 'input',
  Switch: 'input',
  Slider: 'input',
  Image: 'img',
  AsyncImage: 'img',
  Icon: 'img',
  AlertDialog: 'dialog',
  Dialog: 'dialog',
};
const HOLDERS =
  /^(Column|Row|Box|BoxWithConstraints|LazyColumn|LazyRow|LazyVerticalGrid|FlowRow|Scaffold|Surface|Card|ElevatedCard|OutlinedCard|TopAppBar|CenterAlignedTopAppBar|NavigationBar|ModalBottomSheet|HorizontalPager|MaterialTheme|\w*Theme|CompositionLocalProvider|AnimatedVisibility|Crossfade|key|item)$/;
const SILENT = /^(Spacer|HorizontalDivider|VerticalDivider|Divider)$/;
const SHOWS =
  /^(content|title|text|label|icon|leadingIcon|topBar|bottomBar|floatingActionButton|navigationIcon|actions|confirmButton|dismissButton|placeholder|headlineContent|supportingContent)$/;

function isShown(node: CodeNode, steps: CommonSteps): boolean {
  let at: CodeNode | undefined = node;
  while (at && at.type !== 'function_declaration') {
    // What happens on a click shows nothing.
    if (
      at.type === 'value_argument' &&
      at.parent &&
      !SHOWS.test(steps.code(real(at).length > 1 ? real(at)[0] : undefined)) &&
      kid(at, /lambda/)
    )
      return false;
    at = at.parent;
  }
  return at !== undefined && /@Composable\b/.test(steps.code(at).slice(0, 400).split('{')[0] ?? '');
}
const blockIn = (node: CodeNode | undefined) =>
  node?.type === 'annotated_lambda' ? kid(node, /^lambda_literal$/) : node;
const statements = (node: CodeNode | undefined) =>
  real(node).filter((child) => child.type !== 'lambda_parameters');
const namesOf = (block: CodeNode | undefined, steps: CommonSteps) =>
  real(kid(block, /^lambda_parameters$/)).map((one) => steps.code(kid(one, /^identifier$/)));

/** What a statement of a composable puts on the screen. */
function tags(node: CodeNode, steps: CommonSteps): Tag[] {
  const wrap = (at: CodeNode, children: Tag[], more: Partial<Tag> = {}): Tag => ({
    name: '',
    isOwn: false,
    range: steps.range(at),
    children,
    ...more,
  });
  const all = (nodes: CodeNode[]) => nodes.flatMap((child) => tags(child, steps));
  const inBlock = (at: CodeNode) => all(at.type === 'block' ? real(at) : [at]);
  if (node.type === 'if_expression') {
    const cond = field(node, 'condition');
    const [yes, no] = real(node).filter((child) => child !== cond);
    const said = cond ? steps.condition(cond) : EMPTY;
    return [
      ...(yes ? [wrap(yes, inBlock(yes), { when: { cond: said, no: false } })] : []),
      ...(no ? [wrap(no, inBlock(no), { when: { cond: said, no: true } })] : []),
    ].filter((tag) => tag.children.length > 0);
  }
  if (node.type === 'when_expression') {
    const subject = real(kid(node, /^when_subject$/)).pop();
    return real(node).flatMap((entry) => {
      if (entry.type !== 'when_entry') return [];
      const parts = real(entry);
      const body = parts.pop();
      const [first] = parts;
      const cond = first && caseOf(first, subject, steps);
      const inside = body ? inBlock(body) : [];
      return inside.length > 0 ? [wrap(entry, inside, cond ? { when: { cond, no: false } } : {})] : [];
    });
  }
  if (node.type !== 'call_expression') return [];
  const { fn, args } = pieces(node);
  const name = steps.code(fn?.type === 'navigation_expression' ? real(fn).pop() : fn);
  const last = args[args.length - 1];
  const block = last && /lambda/.test(last.type) ? blockIn(last) : undefined;
  if (/^(items|itemsIndexed|forEach|forEachIndexed)$/.test(name) && block) {
    const of = fn?.type === 'navigation_expression' ? real(fn)[0] : real(args[0]).pop();
    const names = namesOf(block, steps);
    const each = of ? { of: steps.say(of), names: names.length > 0 ? names.slice(-1) : ['it'] } : undefined;
    return [wrap(node, all(statements(block)), each ? { each } : {})];
  }
  if (SILENT.test(name)) return [];
  const slots = args.flatMap((arg) => {
    const [label, value] = real(arg);
    return arg.type === 'value_argument' &&
      value &&
      SHOWS.test(steps.code(label)) &&
      /lambda/.test(value.type)
      ? all(statements(blockIn(value)))
      : [];
  });
  const children = [...slots, ...all(statements(block))];
  if (HOLDERS.test(name)) return [wrap(node, children, /^[a-z]/.test(name) ? {} : { name: 'div' })];
  if (!/^\p{Lu}/u.test(name)) return [];
  const known = BLOCKS[name];
  if (!known) return [wrap(node, children, { name, isOwn: true })];
  const more: Partial<Tag> = { name: known };
  if (/^(Checkbox|Switch)$/.test(name)) more.type = 'checkbox';
  const labelled = (word: RegExp) => {
    const found = args.find((arg) => real(arg).length > 1 && word.test(steps.code(real(arg)[0])));
    return found && real(found).pop();
  };
  const said =
    labelled(/^(text|contentDescription)$/) ??
    (args[0] && real(args[0]).length === 1 ? real(args[0])[0] : undefined);
  const text =
    said && !/lambda/.test(said.type) && !/^(img|input)$/.test(known) ? steps.say(said) : undefined;
  const label = labelled(/^contentDescription$/);
  const spoken = label && steps.say(label);
  if (spoken?.t === 'text') more.label = spoken.value;
  if (text?.t === 'text') more.text = text.value;
  else if (text && known === 'p') more.shows = text;
  return [wrap(node, children, more)];
}

/** `State.OPEN`, `is Item`, `in 1..3` in front of an arrow. */
function caseOf(node: CodeNode, on: CodeNode | undefined, steps: CommonSteps): Say {
  const [first] = real(node);
  if (node.type === 'type_test') {
    const name = steps.code(first).replace(/<.*$/s, '').split('.').pop() ?? '';
    return on ? { t: 'type', of: steps.say(on), name } : { t: 'name', name };
  }
  if (node.type === 'range_test')
    return on && first ? { t: 'pair', op: 'in', a: steps.say(on), b: steps.say(first) } : EMPTY;
  return on ? { t: 'pair', op: '==', a: steps.say(on), b: steps.say(node) } : steps.condition(node);
}

function choice(node: CodeNode, steps: CommonSteps): Step[] {
  const cond = field(node, 'condition');
  const [yes, no] = real(node).filter((child) => child !== cond);
  const more = no ? (no.type === 'if_expression' ? choice(no, steps) : steps.body(no)) : [];
  if (no?.type === 'if_expression' && more.length === 1 && more[0]?.s === 'if') more[0].inline = true;
  return [
    {
      ...steps.base(node),
      s: 'if',
      cond: cond ? steps.condition(cond) : EMPTY,
      yes: yes ? steps.body(yes) : [],
      yesRange: steps.range(yes ?? node),
      no: more,
      noRange: no && steps.range(no),
    },
  ];
}
function when(node: CodeNode, steps: CommonSteps): Step[] {
  const subject = kid(node, /^when_subject$/);
  const on = real(subject).pop();
  const entries = real(node).filter((child) => child.type === 'when_entry');
  if (!on) {
    // Without anything to compare with it's one question after the other.
    let rest: Step[] = [];
    for (const entry of [...entries].reverse()) {
      const parts = real(entry);
      const body = parts.pop();
      const inside = body ? steps.body(body) : [];
      const [first] = parts;
      if (!first) {
        rest = inside;
        continue;
      }
      const [next] = rest;
      if (rest.length === 1 && next?.s === 'if') next.inline = true;
      rest = [
        {
          ...steps.base(entry),
          s: 'if',
          cond: steps.condition(first),
          yes: inside,
          yesRange: steps.range(entry),
          no: rest,
        },
      ];
    }
    return rest;
  }
  return [
    {
      ...steps.base(node),
      s: 'switch',
      on: steps.say(on),
      cases: entries.map((entry) => {
        const parts = real(entry);
        const body = parts.pop();
        return {
          range: steps.range(entry),
          values: parts.map((one) =>
            one.type === 'type_test'
              ? caseOf(one, undefined, steps)
              : one.type === 'range_test'
                ? { t: 'other', code: steps.code(one) }
                : steps.say(one),
          ),
          body: body ? steps.body(body) : [],
        };
      }),
    },
  ];
}
/** `return if (a) b else c` gives back in every branch. */
const answers = (all: Step[]): Step[] => {
  const last = all[all.length - 1];
  if (!last) return all;
  const before = all.slice(0, -1);
  if (last.s === 'do')
    return [
      ...before,
      { s: 'return', what: last.what, range: last.range, gap: last.gap, comment: last.comment },
    ];
  if (last.s === 'if') return [...before, { ...last, yes: answers(last.yes), no: answers(last.no) }];
  if (last.s === 'switch')
    return [...before, { ...last, cases: last.cases.map((one) => ({ ...one, body: answers(one.body) })) }];
  return all;
};
const isBranching = (node: CodeNode | undefined) =>
  node !== undefined && /^(if|when)_expression$/.test(node.type);

export const steps: StepSpec = {
  step: (node, steps) => {
    const base = steps.base(node);
    const children = real(node);
    switch (node.type) {
      case 'given_back': {
        const [only] = children;
        if (!only) return [];
        const { parent } = node.parent ?? {};
        const isQuiet = parent && /:\s*Unit\s*=/.test(steps.code(parent).slice(0, node.start - parent.start));
        if (isBranching(only)) return isQuiet ? steps.own(only) : answers(steps.own(only));
        if (isQuiet || /^(assignment|throw_expression)$/.test(only.type)) return steps.own(only);
        // `= withContext(IO) { ... }` is what's in there.
        if (only.type === 'call_expression') {
          const { fn, args } = pieces(only);
          const block = blockIn(args[args.length - 1]);
          if (
            /^(withContext|runBlocking|coroutineScope|supervisorScope|runTest|synchronized|run|runCatching)$/.test(
              steps.code(fn),
            ) &&
            block?.type === 'lambda_literal'
          )
            return answers(
              steps.steps({
                ...block,
                type: 'block',
                children: block.children.filter((child) => child.type !== 'lambda_parameters'),
              }),
            );
          if (tags(only, steps).length > 0 && isShown(only, steps)) return steps.own(only);
        }
        return [{ ...base, s: 'return', what: steps.say(only), brief: true }];
      }
      case 'property_declaration': {
        const one = kid(node, /^variable_declaration$/);
        const names = one
          ? [steps.code(kid(one, /^identifier$/))]
          : real(kid(node, /^multi_variable_declaration$/)).map((part) =>
              steps.code(kid(part, /^identifier$/)),
            );
        const value =
          real(kid(node, /^property_delegate$/))[0] ??
          children.find(
            (child) =>
              !/^(modifiers|variable_declaration|multi_variable_declaration|getter|setter|property_delegate)$/.test(
                child.type,
              ),
          );
        if (!value) return [];
        const isElse =
          value.type === 'binary_expression' &&
          /^(return|throw|labeled)_expression$/.test(field(value, 'right')?.type ?? '');
        const [from, other] = isElse ? [field(value, 'left'), field(value, 'right')] : [value, undefined];
        const make: Step = {
          ...base,
          s: 'make',
          names: names.filter((name) => name !== '_'),
          from: from && steps.say(from),
          taken: false,
        };
        if (!from || !other) return [make];
        // `val cart = find(id) ?: return`
        return [
          make,
          {
            ...steps.base(other),
            s: 'if',
            cond: { t: 'pair', op: '==', a: { t: 'name', name: names[0] ?? '' }, b: NOTHING },
            yes: steps.own(other),
            yesRange: steps.range(other),
            no: [],
          },
        ];
      }
      case 'if_expression':
        return isShown(node, steps) && tags(node, steps).length > 0
          ? [
              {
                ...base,
                s: 'do',
                what: {
                  t: 'markup',
                  root: { name: '', isOwn: false, range: steps.range(node), children: tags(node, steps) },
                },
              },
            ]
          : choice(node, steps);
      case 'when_expression':
        return isShown(node, steps) && tags(node, steps).length > 0
          ? [
              {
                ...base,
                s: 'do',
                what: {
                  t: 'markup',
                  root: { name: '', isOwn: false, range: steps.range(node), children: tags(node, steps) },
                },
              },
            ]
          : when(node, steps);
      case 'for_statement': {
        const [names, of, body] = children.filter((child) => child.type !== 'label');
        if (!names || !of) return undefined;
        const said =
          names.type === 'variable_declaration'
            ? [steps.code(kid(names, /^identifier$/))]
            : children[0]
              ? real(names).map((one) => steps.code(kid(one, /^identifier$/)))
              : [];
        const inside = body ? steps.body(body) : [];
        const range =
          of.type === 'infix_expression' ? real(of) : of.type === 'range_expression' ? real(of) : [];
        const [from, , to] = of.type === 'range_expression' ? [range[0], undefined, range[1]] : range;
        if (from && to && said[0] && (of.type === 'range_expression' || /^until$/.test(steps.code(range[1]))))
          return [
            { ...base, s: 'count', name: said[0], from: steps.say(from), to: steps.say(to), body: inside },
          ];
        return [
          { ...base, s: 'each', names: said.filter((name) => name !== '_'), of: steps.say(of), body: inside },
        ];
      }
      case 'try_expression': {
        const block = kid(node, /^block$/);
        const caught = kid(node, /^catch_block$/);
        const last = kid(node, /^finally_block$/);
        const inside = (at: CodeNode) => ({ range: steps.range(at), body: steps.body(kid(at, /^block$/)) });
        return [
          {
            ...base,
            s: 'try',
            body: steps.body(block),
            ...(caught ? { caught: inside(caught) } : {}),
            ...(last ? { last: inside(last) } : {}),
          },
        ];
      }
      case 'return_expression': {
        const label = field(node, 'label');
        const what = children.find((child) => child !== label);
        if (isBranching(what) && what) return answers(steps.own(what));
        return [{ ...base, s: 'return', what: what && steps.say(what) }];
      }
      case 'labeled_expression':
        return /^(break|continue)/.test(steps.code(node))
          ? [{ ...base, s: 'stop', next: steps.code(node).startsWith('continue') }]
          : undefined;
      case 'identifier': {
        const word = steps.code(node);
        return /^(break|continue)$/.test(word)
          ? [{ ...base, s: 'stop', next: word === 'continue' }]
          : undefined;
      }
      case 'function_declaration':
        return [];
      case 'call_expression': {
        const { fn, args } = pieces(node);
        if (isShown(node, steps)) {
          const shown = tags(node, steps);
          const [root] = shown;
          if (root) return [{ ...base, s: 'do', what: { t: 'markup', root } }];
        }
        // `teas.forEach { tea -> ... }` is a loop.
        const block = blockIn(args[args.length - 1]);
        const name = steps.code(fn?.type === 'navigation_expression' ? real(fn).pop() : fn);
        const of = fn?.type === 'navigation_expression' ? real(fn)[0] : undefined;
        if (/^forEach(Indexed)?$/.test(name) && of && block?.type === 'lambda_literal') {
          const names = namesOf(block, steps);
          return [
            {
              ...base,
              s: 'each',
              names: names.length > 0 ? names.slice(-1) : [],
              of: steps.say(of),
              body: steps.steps({
                ...block,
                type: 'block',
                children: block.children.filter((child) => child.type !== 'lambda_parameters'),
              }),
            },
          ];
        }
        // Whoever starts it here only says where it runs.
        if (
          /^(launch|withContext|runBlocking|coroutineScope|supervisorScope|LaunchedEffect|synchronized|runTest)$/.test(
            name,
          ) &&
          block?.type === 'lambda_literal' &&
          args.length <= 2
        )
          return steps.steps({
            ...block,
            type: 'block',
            children: block.children.filter((child) => child.type !== 'lambda_parameters'),
          });
        return undefined;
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
        const word = steps.code(node).replace(/`/g, '');
        if (word === 'null') return NOTHING;
        if (word === 'true' || word === 'false') return { t: 'word', value: word };
        return { t: 'name', name: word };
      }
      case 'number_literal':
        return number(steps.code(node).replace(/(?<=\d)[a-zA-Z]+$/, ''));
      case 'this_expression':
        return { t: 'name', name: 'this' };
      case 'value_argument': {
        const value = children[children.length - 1];
        return value && steps.say(value);
      }
      case 'annotated_lambda':
      case 'lambda_literal': {
        const block = blockIn(node);
        return {
          t: 'function',
          params: namesOf(block, steps),
          body: steps.steps({
            ...(block ?? node),
            type: 'block',
            children: (block ?? node).children.filter((child) => child.type !== 'lambda_parameters'),
          }),
          range: steps.range(node),
        };
      }
      case 'callable_reference': {
        const name = children[children.length - 1];
        return { t: 'name', name: steps.code(name) };
      }
      case 'navigation_expression': {
        const name = steps.code(children[children.length - 1]);
        if (!first || children.length < 2) return undefined;
        if (PLAIN.test(name)) return steps.say(first);
        // `State.OPEN` is just "open".
        if (/^\p{Lu}\w*$/u.test(steps.code(first)) && /^\p{Lu}/u.test(name)) return { t: 'name', name };
        return {
          t: 'member',
          of: steps.say(first),
          name: /^(size|length|count)$/.test(name) ? 'length' : name,
        };
      }
      case 'is_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        const isNot = left && right && steps.signOf(node, left, right).startsWith('!');
        return (
          left &&
          right && {
            t: 'type',
            of: steps.say(left),
            name: steps.code(right).replace(/<.*$/s, ''),
            ...(isNot ? { not: true } : {}),
          }
        );
      }
      case 'as_expression': {
        const left = field(node, 'left');
        return left && steps.say(left);
      }
      case 'unary_expression': {
        const inner = field(node, 'argument') ?? first;
        const text = steps.code(node);
        if (!inner) return undefined;
        if (text.startsWith('!')) return { t: 'not', of: steps.say(inner) };
        if (/^-[\d.]+$/.test(text)) return number(text);
        return text.endsWith('!!') ? steps.say(inner) : undefined;
      }
      case 'binary_expression': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return undefined;
        const sign = steps.signOf(node, left, right);
        const op = { '?:': '??', '===': '==', '!==': '!=' }[sign];
        return op ? { t: 'pair', op, a: steps.say(left), b: steps.say(right) } : undefined;
      }
      case 'infix_expression': {
        const [a, name, b] = children;
        const said = steps.code(name);
        if (a && b && /^(and|or)$/.test(said))
          return { t: 'pair', op: said === 'and' ? '&&' : '||', a: steps.say(a), b: steps.say(b) };
        return a && b && name
          ? { t: 'call', fn: { t: 'member', of: steps.say(a), name: said }, args: [steps.say(b)] }
          : undefined;
      }
      case 'if_expression': {
        const cond = field(node, 'condition');
        const [yes, no] = children.filter((child) => child !== cond);
        const only = (at: CodeNode): Say =>
          at.type === 'block' && real(at).length === 1 && real(at)[0]
            ? steps.say(real(at)[0] as CodeNode)
            : steps.say(at);
        return cond && yes && no
          ? { t: 'choice', when: steps.condition(cond), yes: only(yes), no: only(no) }
          : undefined;
      }
      case 'when_expression': {
        const on = real(kid(node, /^when_subject$/)).pop();
        return on && phrase(`what fits ${thing(steps.say(on)) || 'it'}`);
      }
      case 'index_expression': {
        const [of, at] = children;
        return of && at ? { t: 'index', of: steps.say(of), at: steps.say(at) } : undefined;
      }
      case 'object_literal':
        return { t: 'object', keys: [] };
      case 'call_expression':
        return called(node, steps);
      default:
        return undefined;
    }
  },
};

/** Calls whose name says little, or something else than what they do. */
function called(node: CodeNode, steps: CommonSteps): Say | undefined {
  const { fn, args } = pieces(node);
  if (!fn) return undefined;
  const isMember = fn.type === 'navigation_expression';
  const on = isMember ? real(fn)[0] : undefined;
  const name = steps.code(isMember ? real(fn).pop() : fn);
  const [first] = args;
  const values = () => args.map((arg) => steps.say(arg));
  if (on && LOGGERS.test(steps.code(on))) {
    if (/^(e|error|wtf)$/.test(name)) return phrase('Log an error');
    if (/^(w|warn)$/.test(name)) return phrase('Log a warning');
    return phrase('Log a message');
  }
  if (!on) {
    if (/^print(ln)?$/.test(name)) return phrase('Print a message');
    if (/^(mutable|array)?(List|Set|)Of$/i.test(name)) return { t: 'list', items: values() };
    if (/^empty(List|Set|Map)$/.test(name)) return { t: 'list', items: [] };
    if (/^(mutable)?MapOf$/i.test(name)) return { t: 'object', keys: [] };
    if (
      /^(mutable\w*StateOf|MutableStateFlow|MutableLiveData|lazy|remember\w*|derivedStateOf|flowOf|requireNotNull|checkNotNull)$/.test(
        name,
      ) &&
      args.length > 0
    ) {
      const last = args[args.length - 1] as CodeNode;
      const block = blockIn(last);
      const inner = block?.type === 'lambda_literal' ? statements(block) : [];
      return inner.length === 1 && inner[0]
        ? steps.say(inner[0])
        : block?.type === 'lambda_literal'
          ? EMPTY
          : steps.say(last);
    }
    if (/^(require|check)$/.test(name) && first) return phrase('Make sure it is right');
    if (name === 'delay' && first)
      return phrase(
        `Wait ${thing(steps.say(first)) || 'a moment'}${/^\d/.test(thing(steps.say(first))) ? ' ms' : ''}`,
      );
    if (name === 'error') return { t: 'call', fn: { t: 'name', name: 'Error' }, args: values() };
    const isMade = /^\p{Lu}/u.test(name);
    return { t: 'call', fn: { t: 'name', name }, args: values(), ...(isMade ? { made: true } : {}) };
  }
  if (PLAIN.test(name)) return steps.say(on);
  const length: Say = { t: 'member', of: steps.say(on), name: 'length' };
  if (/^(isEmpty|isBlank|isNullOrEmpty|isNullOrBlank)$/.test(name))
    return { t: 'pair', op: '==', a: length, b: number('0') };
  if (/^(isNotEmpty|isNotBlank)$/.test(name)) return { t: 'pair', op: '>', a: length, b: number('0') };
  if (name === 'count' && args.length === 0) return length;
  if (/^(let|run|also|apply|use)$/.test(name) && first) {
    const said = steps.say(first);
    const inner = statements(blockIn(first));
    return said.t === 'function' && inner.length === 1 && inner[0] && /^(let|run)$/.test(name)
      ? steps.say(inner[0])
      : steps.say(on);
  }
  if (name === 'invoke') {
    const said = steps.say(on);
    return { t: 'call', fn: said, args: values() };
  }
  if (name === 'setOnClickListener')
    return {
      t: 'call',
      fn: { t: 'member', of: steps.say(on), name: 'addEventListener' },
      args: [{ t: 'text', value: 'click' }, ...values()],
    };
  return { t: 'call', fn: { t: 'member', of: steps.say(on), name: LISTS[name] ?? name }, args: values() };
}
/** Words that the rest of the app already knows how to say. */
const LISTS: Record<string, string> = {
  sortedBy: 'sort',
  sortedByDescending: 'sort',
  sortedWith: 'sort',
  sorted: 'sort',
  first: 'find',
  firstOrNull: 'find',
  find: 'find',
  any: 'some',
  all: 'every',
  mapNotNull: 'map',
  remove: 'delete',
  fold: 'reduce',
};

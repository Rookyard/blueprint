/** Turns the steps of a function into 3 to 12 named parts, in reading order. */
import type { Part, PartKind, Range, SymbolId } from '../../../shared';
import { shorten } from '../text';
import type { Say, Step, Subject, Tag } from './model';
import {
  action,
  andGive,
  capital,
  claim,
  condition,
  isTelling,
  isVerb,
  type Known,
  listed,
  nameOf,
  thing,
  withThe,
  words,
  wordsIn,
} from './words';

const MOST_PARTS = 12;
const LONGEST = 90;

interface Draft {
  kind: PartKind;
  label: string;
  range: Range;
  children: Draft[];
  /** Plain steps next to each other may be put together. */
  plain?: boolean;
  /** Set when the label came from a comment, so it's worth keeping. */
  told?: boolean;
  gap?: boolean;
  /** Names this step works out. */
  makes?: string[];
  /** The label only says the name, so several of these say as much in one line. */
  vague?: boolean;
}

export function buildParts(id: SymbolId, subject: Subject, usesIn: (range: Range) => SymbolId[]): Part[] {
  const builder = new Builder(subject);
  return number(builder.all(), id, usesIn);
}
export function number(drafts: Draft[], id: string, usesIn: (range: Range) => SymbolId[]): Part[] {
  return drafts.map((draft, index) => {
    const own = `${id}${id.includes('/part') ? '.' : '/part'}${index + 1}`;
    return {
      id: own,
      kind: draft.kind,
      label: shorten(draft.label.replace(/\s+/g, ' ').trim(), LONGEST),
      range: draft.range,
      children: number(draft.children, own, usesIn),
      uses: usesIn(draft.range),
    };
  });
}

/** The longest row of neighbours that are the same kind of thing. */
function longestRun(parts: Draft[]): [number, number] | undefined {
  let best: [number, number] | undefined;
  let from = 0;
  for (let i = 1; i <= parts.length; i++) {
    const kind = parts[from]?.kind;
    if (i < parts.length && parts[i]?.kind === kind) continue;
    if (i - from > (best ? best[1] - best[0] : 1) && /^(handler|effect|loop|check|choice)$/.test(kind ?? ''))
      best = [from, i];
    from = i;
  }
  return best;
}

/** When the function runs that is given to `onMounted`, `watch` and the like. */
function momentOf(name: string, args: Say[]): string | undefined {
  if (/^(onMounted|onMount)$/.test(name)) return 'When it appears';
  if (name === 'onBeforeMount') return 'Before it appears';
  if (/^(onUnmounted|onDestroy)$/.test(name)) return 'When it goes away';
  if (name === 'onBeforeUnmount') return 'Before it goes away';
  if (name === 'onUpdated') return 'When it has changed';
  if (/^(watch(Post|Sync)?Effect|\$effect)$/.test(name)) return 'Whenever something it uses changes';
  const [source] = args;
  if (name !== 'watch' || args.length < 2 || !source) return undefined;
  const names = (source.t === 'list' ? source.items : [source])
    .filter((item) => item.t !== 'function')
    .map(thing)
    .filter(Boolean);
  if (names.length === 0) return 'When what it looks at changes';
  return `When ${listed(names).replace(/ and ([^,]+)$/, ' or $1')} changes`;
}

const over = (a: Range, b: Range): Range => ({ start: a.start, end: b.end });
/** What a comment says, when it reads like a label. */
const told = (comment: string | undefined) => {
  if (!comment || comment.length > LONGEST) return undefined;
  return capital(comment.replace(/[.:]$/, ''));
};

class Builder {
  private known: Known;
  constructor(private subject: Subject) {
    this.known = { setters: new Map(subject.setters) };
    this.learn(subject.body);
  }
  /** `const [left, setLeft] = useState()` */
  private learn(steps: Step[]) {
    for (const step of steps) {
      if (step.s !== 'make' || step.names.length !== 2) continue;
      const [state = '', setter = ''] = step.names;
      if (setter.startsWith('set') && /State|Reducer/.test(nameOf(step.from ?? { t: 'other', code: '' }))) {
        this.known.setters.set(setter, state);
      }
    }
  }

  all(): Draft[] {
    const { subject } = this;
    const parts: Draft[] = [];
    if (subject.params && subject.params.names.length > 0) {
      parts.push({
        kind: 'input',
        label: `Take ${listed(subject.params.names.map(words), 4)}`,
        range: subject.params.range,
        children: [],
      });
    }
    parts.push(...this.fit(this.steps(subject.body), MOST_PARTS - parts.length));
    return parts;
  }

  /** The parts of a body, one for each statement that means something. */
  steps(steps: Step[]): Draft[] {
    return steps.flatMap((step) => {
      const drafts = this.step(step);
      const label = told(step.comment);
      const [first] = drafts;
      if (first) {
        first.gap = step.gap;
        if (label) {
          first.label = label;
          first.told = true;
        }
      }
      return drafts;
    });
  }

  /** Puts plain steps together until there are few enough to take in at a glance. */
  fit(drafts: Draft[], most: number): Draft[] {
    let parts = this.joinMaking(drafts);
    if (parts.length <= most) return parts;
    parts = this.join(parts, (a, b) => !b.gap && !b.told && !(a.told && a.children.length === 0 && b.gap));
    if (parts.length > most) parts = this.join(parts, (_a, b) => !b.told);
    if (parts.length > most) parts = this.join(parts, () => true);
    // Handlers next to each other are one group, and so are effects.
    while (parts.length > most) {
      const run = longestRun(parts);
      if (!run) break;
      const [from, to] = run;
      const group = parts.slice(from, to);
      const [first] = group;
      const last = group[group.length - 1];
      if (!first || !last) break;
      const names = group.map((part, index) => (index === 0 ? part.label : lower(part.label)));
      const label =
        first.kind === 'handler' ? listed(names) : `${names[0]} and ${group.length - 1} more like it`;
      const together: Draft = {
        kind: first.kind,
        label,
        range: over(first.range, last.range),
        children: group,
      };
      parts = [...parts.slice(0, from), together, ...parts.slice(to)];
    }
    if (parts.length <= most) return parts;
    // Still too many: what's in the middle goes in one part, which can be opened. How it ends always shows.
    const end = parts[parts.length - 1];
    const head = parts.slice(0, most - 2);
    const middle = parts.slice(most - 2, -1);
    const [first, last] = [middle[0], middle[middle.length - 1]];
    if (!first || !last || !end) return parts;
    return [
      ...head,
      {
        kind: 'step',
        label: `Then ${middle.length} more steps, starting with ${lower(first.label)}`,
        range: over(first.range, last.range),
        children: middle,
      },
      end,
    ];
  }
  /** `const a = 1; const b = 2;` is one thought, even in a short function. */
  private joinMaking(drafts: Draft[]): Draft[] {
    return this.join(
      drafts,
      (a, b) =>
        (a.kind === 'state' && b.kind === 'state') ||
        Boolean(a.vague && b.vague && !b.gap && !b.told && !a.told),
    );
  }
  private join(drafts: Draft[], may: (a: Draft, b: Draft) => boolean): Draft[] {
    const result: Draft[] = [];
    let group: Draft[] = [];
    const close = () => {
      const [first, ...rest] = group;
      const last = rest[rest.length - 1];
      if (first && last) {
        result.push({
          kind: first.kind === 'state' ? 'state' : 'step',
          label: this.groupLabel(group),
          range: over(first.range, last.range),
          children: group.flatMap((d) => (d.plain && d.children.length > 0 && !d.told ? d.children : [d])),
          plain: true,
          gap: first.gap,
          told: first.told,
          makes: group.every((d) => d.makes) ? group.flatMap((d) => d.makes ?? []) : undefined,
          vague: group.every((d) => d.vague),
        });
      } else if (first) result.push(first);
      group = [];
    };
    for (const draft of drafts) {
      const before = group[group.length - 1];
      const fits =
        before &&
        draft.plain &&
        before.plain &&
        (before.kind === 'state') === (draft.kind === 'state') &&
        may(before, draft);
      if (!fits) close();
      group.push(draft);
    }
    close();
    return result;
  }
  private groupLabel(group: Draft[]): string {
    const [first] = group;
    if (first?.told) return first.label;
    if (first?.kind === 'state') {
      return `Remember ${listed(group.flatMap((d) => d.makes ?? []).map(words))}`;
    }
    const makes = group.flatMap((d) => d.makes ?? []);
    if (makes.length > 0 && group.every((d) => d.makes))
      return `Work out ${listed([...new Set(makes)].map(words))}`;
    // What is done says more than what is prepared for it.
    const doing = [...new Set(group.filter((d) => !d.vague).map((d) => d.label))];
    if (doing.length === 0) return first?.label ?? '';
    if (doing.length === 1) return doing[0] ?? '';
    const [one = '', two = ''] = doing;
    if (doing.length === 2 && one.length + two.length < 60) return `${one} and ${lower(two)}`;
    // "Set the size and 3 more" is already a few of them.
    const [, start, more = 0] = /^(.*) and (\d+) more$/.exec(one) ?? [];
    return `${start ?? one} and ${doing.length - 1 + Number(more)} more`;
  }

  private step(step: Step): Draft[] {
    const { range } = step;
    const draft = (
      kind: PartKind,
      label: string,
      children: Draft[] = [],
      more: Partial<Draft> = {},
    ): Draft[] => [{ kind, label, range, children, ...more }];
    const plain = (label: string, children: Draft[] = [], more: Partial<Draft> = {}) =>
      draft('step', label, children, { plain: true, ...more });

    switch (step.s) {
      case 'skip':
        return [];
      case 'do':
        return step.aside ? this.aside(step.what, range) : this.doing(step.what, range);
      case 'make':
        return this.making(step, range);
      case 'set': {
        const target = thing(step.target);
        const isSimple = /^(name|member|index|text|number|word|list|object)$/.test(step.value.t);
        const value = isSimple ? thing(step.value) : '';
        if (step.value.t === 'function') {
          return draft('step', `Decide what ${target || 'it'} does`, this.inner(step.value.body));
        }
        if (!target) return plain('Update a value');
        if (step.op === '+=') return plain(value ? `Add ${value} to ${target}` : `Add to ${target}`);
        if (step.op === '-=') return plain(value ? `Take ${value} off ${target}` : `Take some off ${target}`);
        const isMade = step.value.t === 'call' && step.value.made;
        const phrase = step.op === '=' && !value && !isMade ? action(step.value, this.known) : '';
        if (step.op !== '=') return plain(`Change ${target}`);
        if (value && value !== target) return plain(`Set ${target} to ${value}`);
        return plain(phrase && !phrase.startsWith('Run ') ? `${phrase} as ${target}` : `Set ${target}`);
      }
      case 'if':
        return this.choosing(step, range);
      case 'each': {
        const body = this.inner(step.body);
        return draft('loop', this.forEach(step.names, step.of), body);
      }
      case 'count': {
        const to = thing(step.to);
        const body = this.inner(step.body);
        const list = /^the number of (.+)$/.exec(to)?.[1];
        return draft(
          'loop',
          list
            ? `Go through ${list} one by one`
            : to
              ? `Count ${words(step.name)} up to ${to}`
              : `Count with ${words(step.name)}`,
          body,
        );
      }
      case 'while': {
        const isEndless = step.cond.t === 'word' && step.cond.value === 'true';
        return draft(
          'loop',
          isEndless ? 'Repeat until told to stop' : `Repeat while ${condition(step.cond)}`,
          this.inner(step.body),
        );
      }
      case 'try': {
        const parts = this.steps(step.body);
        if (step.caught) {
          const inner = this.inner(step.caught.body);
          const [only] = inner;
          parts.push({
            kind: 'error',
            label: this.failing(step.caught.body),
            range: step.caught.range,
            // One thing is already in the name.
            children: only && inner.length === 1 ? only.children : inner,
          });
        }
        if (step.last) {
          const inner = this.steps(step.last.body);
          const [only] = inner;
          parts.push({
            kind: 'step',
            label: only ? `Either way, ${lower(only.label)}` : 'Either way, tidy up',
            range: step.last.range,
            children: inner.length > 1 ? inner : [],
          });
        }
        return parts;
      }
      case 'switch': {
        const on = thing(step.on);
        const cases = step.cases.map((one): Draft => {
          const values = one.values.map(thing).filter(Boolean);
          const body = this.steps(one.body);
          const [only] = body;
          const from = one.values[0];
          const waits =
            from?.t === 'phrase'
              ? from.words
              : from
                ? `When ${thing(from) || words(nameOf(from))} has something`
                : 'When nothing is there yet';
          const when = step.waits
            ? waits
            : values.length > 0
              ? `When it's ${listed(values).replace(/ and ([^ ]+)$/, ' or $1')}`
              : one.values.length === 0
                ? 'Otherwise'
                : 'In another case';
          return {
            kind: 'choice',
            label: only && body.length === 1 ? `${when}: ${lower(only.label)}` : when,
            range: one.range,
            children: body.length > 1 ? body : [],
          };
        });
        if (step.waits) return draft('choice', 'Wait for whichever comes first', cases);
        return draft('choice', on ? `Choose by ${on}` : 'Choose what to do', cases);
      }
      case 'return':
        if (step.brief && step.what && this.onlyDoes(step.what)) return this.doing(step.what, range);
        return this.giving(step.what, range);
      case 'throw': {
        const what =
          step.what?.t === 'call' && step.what.args[0]?.t === 'text' ? step.what.args[0].value : '';
        return draft('error', what ? `Stop with an error: ${what}` : 'Stop with an error');
      }
      case 'stop':
        return [];
      case 'function': {
        const name = this.functionLabel(step.name, step.doc);
        const isPart = this.subject.kind !== 'function';
        return draft(isPart ? 'handler' : 'step', name, this.inner(step.body), { told: Boolean(step.doc) });
      }
      case 'with': {
        const what = thing(step.what) || words(nameOf(step.what));
        const phrase = action(step.what, this.known);
        const name = step.names[0] ? words(step.names[0]) : '';
        return draft(
          'step',
          phrase && !phrase.startsWith('Run ') ? phrase : `With ${what || name || 'it'} open`,
          this.inner(step.body),
        );
      }
      case 'delete': {
        const what = thing(step.what);
        return plain(what ? `Remove ${what}` : 'Remove a value');
      }
    }
  }
  /** `() => setOpen(true)` is there for what it does, not for what it gives back. */
  private onlyDoes(what: Say): boolean {
    if (what.t !== 'call' || what.made) return false;
    const name = nameOf(what.fn);
    return (
      this.known.setters.has(name) ||
      /^(on[A-Z]|set[A-Z]|clear|dispatch|emit|log|warn|error|close|open|stop|start|reset|push|abort|focus|blur|scroll|track|navigate)/.test(
        name,
      )
    );
  }
  /** Steps of a function whose answer nobody looks at, like an effect or a click. */
  private callback(steps: Step[]): Draft[] {
    return this.steps(
      steps.map((step): Step => {
        if (step.s !== 'return' || !step.brief || !step.what || step.what.t !== 'call') return step;
        return { s: 'do', what: step.what, range: step.range, gap: step.gap };
      }),
    );
  }
  /** Parts one level down. A single plain step says nothing its parent doesn't. */
  private inner(steps: Step[]): Draft[] {
    return this.fit(this.steps(steps), MOST_PARTS);
  }

  private functionLabel(name: string, doc?: string): string {
    const said = told(doc);
    if (said) return said;
    const list = wordsIn(name);
    const [first = '', ...rest] = list;
    if ((first === 'handle' || first === 'on') && rest.length > 0) return `On ${rest.join(' ')}`;
    if (this.subject.kind === 'function') return `Helper: ${words(name)}`;
    return capital(words(name));
  }

  private forEach(names: string[], of: Say): string {
    const list = thing(of);
    const [first = ''] = names.map(words);
    const named = names.filter((n) => n !== '_');
    const isCount = of.t === 'call' && nameOf(of) === 'range';
    if (isCount) {
      const to = of.t === 'call' ? thing(of.args[of.args.length > 1 ? 1 : 0]) : '';
      const inList = /^the number of (.+)$/.exec(to)?.[1];
      return inList ? `Go through ${inList} one by one` : to ? `Repeat ${to} times` : 'Repeat a few times';
    }
    if (named.length === 1 && first && (isTelling(named[0] ?? '') || !list)) return `For each ${first}`;
    if (named.length > 1) return `For each ${listed(named.map(words))}${list ? ` in ${list}` : ''}`;
    return list ? `Go through ${list}` : 'Go through them';
  }

  private failing(body: Step[]): string {
    const steps = this.steps(body);
    const [first] = steps;
    if (!first) return 'If that fails, carry on';
    return `If that fails, ${lower(first.label)}`;
  }

  // One statement

  private aside(what: Say, range: Range): Draft[] {
    const fn = what.t === 'call' && what.fn.t === 'function' ? what.fn : undefined;
    const inner = fn ? this.inner(fn.body) : this.doing(what, range);
    const [only] = inner;
    if (!only) return [];
    const label = inner.length === 1 ? `In the background, ${lower(only.label)}` : 'In the background';
    return [{ kind: 'step', label, range, children: inner.length > 1 ? inner : only.children }];
  }

  private doing(what: Say, range: Range): Draft[] {
    if (what.t === 'call') {
      const name = nameOf(what);
      const [first] = what.args;
      const fn = what.args.find((arg) => arg.t === 'function');
      const callback = fn?.t === 'function' ? fn : undefined;

      // How Vue and Svelte say when something runs. `list.watch()` of a class can be anything.
      const moment = what.fn.t === 'name' ? momentOf(name, what.args) : undefined;
      const does = what.args[name === 'watch' ? 1 : 0];
      if (moment && does?.t === 'function') return [this.effect(what, does, range, moment)];
      if (moment && does)
        return [{ kind: 'effect', label: `${moment}, run ${thing(does)}`, range, children: [] }];
      if (/^use[A-Z]\w*Effect$|^useEffect$/.test(name) && callback)
        return [this.effect(what, callback, range)];
      if ((name === 'forEach' || name === 'map') && callback && what.fn.t === 'member') {
        return [
          {
            kind: 'loop',
            label: this.forEach(callback.params.slice(0, 1), what.fn.of),
            range,
            children: this.fit(this.callback(callback.body), MOST_PARTS),
          },
        ];
      }
      const [test, ...others] = callback?.body ?? [];
      const isTest = test?.s === 'return' && test.brief && others.length === 0;
      // `plants.RemoveAll(one => one.Id == id)`
      if (isTest && test.what && what.fn.t === 'member' && /^(removeAll|removeIf|removeWhere)$/i.test(name)) {
        const label = `Remove ${thing(what.fn.of) || 'those'} where ${condition(test.what)}`;
        return [{ kind: 'step', label, range, children: [], plain: true }];
      }
      if (callback) {
        const all = this.callback(callback.body);
        // What a test gives back is only worth a line where that's what it is all about.
        const inner = isTest && all.length === 1 && all[0]?.kind === 'output' ? [] : all;
        const [only] = inner;
        const ms = thing(what.args[1]);
        let label = action(what, this.known);
        if (name === 'setInterval') label = ms ? `Repeat every ${ms} ms` : 'Repeat on a timer';
        else if (name === 'setTimeout') label = ms ? `After ${ms} ms` : 'A moment later';
        else if (name === 'addEventListener' || name === 'on')
          label = first?.t === 'text' ? `On ${thing(first)}` : label;
        else if (name === 'then') label = label ? `${label}, then go on` : 'Then';
        if (/^(Repeat|After|A moment|On "|Then)/.test(label) && only && inner.length === 1) {
          return [{ kind: 'step', label: `${label}, ${lower(only.label)}`, range, children: only.children }];
        }
        return [{ kind: 'step', label: label || 'Do this', range, children: this.fit(inner, MOST_PARTS) }];
      }
    }
    if (what.t === 'pair' && (what.op === '&&' || what.op === '||' || what.op === '??')) {
      const label = action(what.b, this.known);
      return [
        {
          kind: 'choice',
          label: `If ${condition(what.a, what.op !== '&&')}${label ? `, ${lower(label)}` : ''}`,
          range,
          children: [],
        },
      ];
    }
    if (what.t === 'text' || what.t === 'word') return [];
    const label = action(what, this.known);
    return [{ kind: 'step', label: label || 'Do one more thing', range, children: [], plain: true }];
  }

  private effect(
    call: Extract<Say, { t: 'call' }>,
    fn: Extract<Say, { t: 'function' }>,
    range: Range,
    moment?: string,
  ): Draft {
    const inner = this.callback(fn.body);
    const main =
      inner.find((d) => d.kind !== 'check' && d.kind !== 'output' && !d.vague) ?? inner[inner.length - 1];
    const deps = moment ? undefined : call.args.find((arg) => arg.t === 'list');
    let when = moment ?? 'After every update';
    if (deps?.t === 'list') {
      const names = deps.items.map(thing).filter(Boolean);
      when =
        names.length === 0
          ? 'Once at the start'
          : `When ${listed(names).replace(/ and ([^,]+)$/, ' or $1')} changes`;
    }
    const does = main ? lower(main.label).replace(/^afterwards, /, '') : '';
    if (!moment && main?.kind === 'output' && inner.length === 1) {
      when =
        when === 'Once at the start'
          ? 'When it goes away'
          : `Before ${lower(when).replace(/^when |^after /, '')}`;
    }
    return {
      kind: 'effect',
      label: does ? `${when}, ${does}` : when,
      range,
      children: this.fit(inner, MOST_PARTS),
    };
  }

  private making(step: Extract<Step, { s: 'make' }>, range: Range): Draft[] {
    const { names, from } = step;
    const named = names.filter((n) => n !== '_');
    const said = listed(named.map(words)) || 'a value';
    const makes = named;
    if (!from)
      return [{ kind: 'step', label: `Make room for ${said}`, range, children: [], plain: true, makes }];
    const does = from.t === 'call' && from.args.some((arg) => arg.t === 'function');
    if (
      does &&
      /^(setInterval|setTimeout|requestAnimationFrame|subscribe|addEventListener|on|listen|watch)$/.test(
        nameOf(from),
      )
    ) {
      return this.doing(from, range);
    }
    if (from.t === 'function') {
      const isPart = this.subject.kind !== 'function';
      return [
        {
          kind: isPart ? 'handler' : 'step',
          label: this.functionLabel(names[0] ?? ''),
          range,
          children: this.inner(from.body),
        },
      ];
    }
    const call = nameOf(from.t === 'call' ? from.fn : { t: 'other', code: '' });
    const callback = from.t === 'call' ? from.args.find((arg) => arg.t === 'function') : undefined;
    if (
      /^use(State|Reducer|Ref|ImperativeHandle|OptimisticState|Optimistic|Signal)$|^(ref|shallowRef|reactive|\$state|signal|createSignal)$/.test(
        call,
      )
    ) {
      const state = named[0] ?? 'a value';
      return [
        {
          kind: 'state',
          label: `Remember ${words(state)}`,
          range,
          children: [],
          plain: true,
          makes: [state],
        },
      ];
    }
    if (call === 'useCallback' && callback?.t === 'function') {
      return [
        {
          kind: 'handler',
          label: this.functionLabel(names[0] ?? ''),
          range,
          children: this.inner(callback.body),
        },
      ];
    }
    if (call === 'useMemo' && callback?.t === 'function') {
      return [
        {
          kind: 'step',
          label: `Work out ${said}`,
          range,
          children: this.inner(callback.body),
          plain: true,
          makes,
        },
      ];
    }
    const base = { range, children: [] as Draft[], plain: true, makes };
    const vague = { ...base, vague: true };
    if (step.taken) {
      const source = thing(from);
      const phrase = from.t === 'call' ? action(from, this.known) : '';
      const label = source
        ? `Take ${said} from ${source}`
        : phrase && !phrase.startsWith('Run ')
          ? phrase
          : `Take out ${said}`;
      return [{ kind: 'step', label, ...base }];
    }
    if (/^use[A-Z]/.test(call)) {
      const hook = words(call.slice(3));
      const [given] = from.t === 'call' ? from.args : [];
      if (call === 'useContext' && given)
        return [{ kind: 'step', label: `Take ${said} from ${thing(given)}`, ...base }];
      if (/(Store|Selector|Context)$/.test(call) && callback) {
        return [
          {
            kind: 'step',
            label: `Take ${said} from ${/^selector$/.test(hook) ? 'the store' : hook}`,
            ...vague,
          },
        ];
      }
      return [
        {
          kind: 'step',
          label: hook.includes(said) || said.includes(hook) ? `Use ${hook}` : `Use ${hook} as ${said}`,
          ...base,
        },
      ];
    }
    if (from.t === 'call' && from.made) {
      const [first] = from.args;
      const using = first ? thing(first) : '';
      return [
        {
          kind: 'step',
          label: using && using !== said ? `Make ${said} from ${using}` : `Make ${said}`,
          ...base,
        },
      ];
    }
    if (from.t === 'list' || from.t === 'object') {
      const isEmpty = from.t === 'list' ? from.items.length === 0 : from.keys.length === 0;
      return [{ kind: 'step', label: isEmpty ? `Start with no ${said}` : `Put together ${said}`, ...vague }];
    }
    if (from.t === 'call') {
      if (callback?.t === 'function' && callback.body.length > 1 && from.fn.t === 'member') {
        const what = thing(from.fn.of);
        return [
          {
            kind: 'step',
            label: what && what !== said ? `Work out ${said} from ${what}` : `Work out ${said}`,
            range,
            children: this.inner(callback.body),
            plain: true,
            makes,
          },
        ];
      }
      const isMath = /^(sum|min|max|len|round|abs|floor|ceil|sqrt|pow|avg|mean|count|size)$/i.test(call);
      const phrase = isMath ? '' : action(from, this.known);
      const [verb] = wordsIn(call);
      // `const brews = loadBrews()` says it all. `const x = parse(y)` needs its name.
      const words_ = phrase.toLowerCase();
      if (
        phrase &&
        verb &&
        (isVerb(verb) || /^(Read|Write|Fetch|Find|Get|Turn|Pick)/.test(phrase)) &&
        !/^(Run|Check)/.test(phrase)
      ) {
        const isSaid = named.some((n) => wordsIn(n).some((w) => words_.includes(w)));
        if (isSaid || !isTelling(named[0] ?? '')) return [{ kind: 'step', label: phrase, ...base }];
        if (phrase.length + said.length < 46 && !/^(Find|Get|Pick|Work)/.test(phrase)) {
          const isPlain =
            /^(Read from storage|Read the JSON|Fetch)/.test(phrase) ||
            isVerb(wordsIn(named[0] ?? '')[0] ?? '');
          const joiner = phrase.startsWith('Split') ? ' into' : phrase.includes(' ') ? ' as' : ' and keep';
          return [{ kind: 'step', label: isPlain ? phrase : `${phrase}${joiner} ${said}`, ...base }];
        }
      }
    }
    if (from.t === 'text' || from.t === 'number' || from.t === 'word') {
      const value = thing(from);
      return [
        {
          kind: 'step',
          label: value.length < 24 ? `Start with ${said} at ${value}` : `Set ${said}`,
          ...vague,
        },
      ];
    }
    if (from.t === 'markup') {
      return [{ kind: 'markup', label: `Prepare ${said}`, range, children: this.tags(from.root), makes }];
    }
    return [{ kind: 'step', label: `Work out ${said}`, ...vague }];
  }

  private choosing(step: Extract<Step, { s: 'if' }>, range: Range): Draft[] {
    const { yes, no } = step;
    if (step.cond.t === 'pair' && step.cond.a.t === 'name' && step.cond.a.name === '__name__') {
      const body = this.steps(yes);
      const [only] = body;
      const label =
        only && body.length === 1
          ? `When started as a program, ${lower(only.label)}`
          : 'When started as a program';
      return [{ kind: 'choice', label, range, children: body.length > 1 ? body : [] }];
    }
    const last = yes[yes.length - 1];
    if (last && (last.s === 'return' || last.s === 'throw' || last.s === 'stop') && no.length === 0) {
      const why = condition(step.cond);
      const before = this.steps(yes.slice(0, -1));
      if (last.s === 'throw') {
        const [said] = this.step(last);
        const what = /^Stop with an error: (.+)$/.exec(said?.label ?? '')?.[1];
        return [
          {
            kind: 'error',
            label: `Stop with an error if ${why}`,
            range,
            children: what ? (said ? [...before, said] : before) : before,
          },
        ];
      }
      if (last.s === 'stop' || !last.what || isNothing(last.what)) {
        const verb = last.s === 'stop' && last.next ? 'Skip' : 'Stop';
        const main = before.length === 1 ? `, after: ${lower(before[0]?.label ?? '')}` : '';
        return [
          {
            kind: 'check',
            label: `${verb} if ${why}${main}`,
            range,
            children: before.length > 1 ? before : [],
          },
        ];
      }
      const [given] = this.giving(last.what, last.range);
      const label = !given
        ? `Stop if ${why}`
        : given.label.includes(' if ')
          ? `If ${why}, ${lower(given.label)}`
          : `${given.label} if ${why}`;
      return [
        {
          kind: 'check',
          label,
          range,
          children: [...before, ...(before.length > 0 && given ? [given] : (given?.children ?? []))],
        },
      ];
    }
    const yesParts = this.steps(yes);
    const [only] = yesParts;
    if (no.length === 0) {
      const label = `If ${condition(step.cond)}`;
      const isShort = only && yesParts.length === 1 && only.children.length === 0;
      return [
        {
          kind: 'choice',
          label: isShort ? `${label}, ${lower(only.label)}` : label,
          range,
          children: isShort ? [] : this.fit(yesParts, MOST_PARTS),
        },
      ];
    }
    // if, else if, else: a row of choices.
    const branches: Draft[] = [];
    let at: Extract<Step, { s: 'if' }> | undefined = step;
    while (at) {
      branches.push(this.branch(`If ${condition(at.cond)}`, at.yes, at.yesRange));
      const [next]: Step[] = at.no;
      if (at.no.length === 1 && next?.s === 'if' && next.inline) at = next;
      else {
        if (at.no.length > 0) branches.push(this.branch('Otherwise', at.no, at.noRange ?? range));
        at = undefined;
      }
    }
    const label =
      branches.length === 2
        ? `Depending on whether ${condition(step.cond)}`
        : `Choose between ${branches.length} ways`;
    return [{ kind: 'choice', label, range, children: branches }];
  }
  private branch(why: string, body: Step[], range: Range): Draft {
    let when = why;
    const parts = this.steps(body);
    const [only] = parts;
    const isShort = only && parts.length === 1;
    const [first] = body;
    if (!only && first?.s === 'stop') when += first.next ? ', go on with the next one' : ', stop there';
    return {
      kind: 'choice',
      label: isShort ? `${when}, ${lower(only.label)}` : when,
      range,
      children: isShort ? only.children : this.fit(parts, MOST_PARTS),
    };
  }

  private giving(what: Say | undefined, range: Range): Draft[] {
    const out = (label: string, children: Draft[] = []): Draft[] => [
      { kind: 'output', label, range, children },
    ];
    if (!what) return [];
    switch (what.t) {
      case 'markup':
        return [{ kind: 'markup', label: this.showing(what.root), range, children: this.tags(what.root) }];
      case 'function': {
        const inner = this.callback(what.body);
        const [only] = inner;
        if (this.subject.kind !== 'component' && this.subject.kind !== 'hook') {
          return out('Give back a function', this.fit(inner, MOST_PARTS));
        }
        return out(
          only ? `Afterwards, ${lower(only.label)}` : 'Afterwards, tidy up',
          inner.length > 1 ? inner : [],
        );
      }
      case 'word':
        if (what.value === 'nothing') return out('Give back nothing');
        return out(what.value === 'true' ? 'Say yes' : 'Say no');
      case 'object':
        return out(
          what.keys.length === 0
            ? 'Give back an empty object'
            : `Give back ${listed(what.keys.map(words), 4)}`,
        );
      case 'not':
      case 'type':
        return out(`Say if ${this.claimed() || condition(what)}`);
      case 'template': {
        const text = thing(what);
        return out(text ? `Give back ${text}` : 'Give back the text');
      }
      case 'each': {
        const [name = ''] = what.names;
        const body = thing(what.body);
        const when = what.when ? ` where ${condition(what.when)}` : '';
        const each = words(name) || 'one';
        return out(
          body === each
            ? `Give back every ${each}${when}`
            : `Give back ${body || 'something'} for each ${each}${when}`,
        );
      }
      case 'pair':
        if (
          ['&&', '||', '==', '===', '!=', '!==', '<', '>', '<=', '>=', 'in', 'instanceof', 'is'].includes(
            what.op,
          )
        ) {
          if (what.op === '||' && !looksTrueOrFalse(what)) break;
          const why = this.claimed() || condition(what);
          return out(why.length <= 64 ? `Say if ${why}` : 'Say if it fits');
        }
        if (/^[-+*/%]$|^(\*\*|\/\/)$/.test(what.op)) {
          const names = [...new Set(namesOf(what))];
          if (names.length > 0) return out(`Work out the result from ${listed(names)}`);
        }
        break;
      case 'choice': {
        const yes = this.giving(what.yes, range)[0]?.label;
        const no = this.giving(what.no, range)[0]?.label;
        const why = condition(what.when);
        if (yes && no && yes.length + why.length < 60)
          return out(`${yes} if ${why}, or else ${lower(no.replace(/^Give back /, ''))}`);
        return out(`Give back one of two things, depending on whether ${why}`);
      }
      case 'call': {
        if (/^(is|has|can|should)[A-Z_]/.test(nameOf(what.fn))) return out(`Say if ${condition(what)}`);
        if (
          /^(test|includes|startsWith|endsWith|startswith|endswith|isArray|equals)$/.test(nameOf(what.fn))
        ) {
          return out(`Say if ${this.claimed() || condition(what)}`);
        }
        if (nameOf(what.fn) === 'some' || nameOf(what.fn) === 'every')
          return out(`Say if ${condition(what)}`);
        const phrase = action(what, this.known);
        const callback = what.args.find((arg) => arg.t === 'function');
        const children =
          callback?.t === 'function' && callback.body.length > 1 ? this.inner(callback.body) : [];
        const name = thing(what);
        if (what.made) return out(phrase, children);
        if (phrase && !/^(Run|Go through|Check)/.test(phrase)) return out(andGive(phrase), children);
        return out(name ? `Give back ${name}` : 'Give back the result', children);
      }
      default:
    }
    const name = thing(what);
    return out(name ? `Give back ${name}` : 'Give back the result');
  }

  /** In a function called `isToday` that takes a date: "date is today". */
  private claimed(): string {
    const [first] = this.subject.params?.names ?? [];
    return first ? claim(this.subject.name, words(first)) : '';
  }

  // Markup

  showing(root: Tag): string {
    const names = this.shown(root);
    return names.length > 0 ? `Show ${listed(names, 4)}` : 'Show the page';
  }
  /** What someone would see, from the outside in. */
  private shown(tag: Tag): string[] {
    if (tag.each) {
      const names = this.shown({ ...tag, each: undefined }).map((name) => name.replace(/^the /, 'a '));
      const one = words(tag.each.names[0] ?? '');
      const each =
        /^For each/.test(this.forEach(tag.each.names, tag.each.of)) && one
          ? ` for each ${one}`
          : ' for each of them';
      return names.length > 0 ? [`${listed(names)}${each}`] : [];
    }
    if (tag.isOwn) return [`the ${words(tag.name.split('.').pop() ?? tag.name)}`];
    const own = tagWords(tag);
    if (own && !isHolder(tag)) return [own];
    const inner = tag.children.flatMap((child) => this.shown(child));
    const all = [...new Set(inner)].filter(Boolean);
    if (all.length > 0) return all;
    return own ? [own] : [];
  }

  tags(root: Tag): Draft[] {
    // The outermost element holds everything, so its children are the interesting part.
    const inside = this.useful(root.children);
    if (!root.isOwn && inside.length > 0) return inside;
    return inside;
  }
  private useful(tags: Tag[]): Draft[] {
    return tags.flatMap((tag) => this.tag(tag)).slice(0, 24);
  }
  private tag(tag: Tag): Draft[] {
    const children = this.useful(tag.children);
    if (tag.each) {
      const label = this.forEach(tag.each.names, tag.each.of);
      if (isHolder(tag) && !tag.label && children.length > 0)
        return [{ kind: 'loop', label, range: tag.range, children }];
      const self = this.element(tag, children);
      return [
        { kind: 'loop', label: `${label}, ${lower(self.label)}`, range: tag.range, children: self.children },
      ];
    }
    if (tag.when) {
      const label = `If ${condition(tag.when.cond, tag.when.no)}`;
      const self = tag.name === '' && !tag.text && !tag.shows ? undefined : this.element(tag, children);
      const said = self ? `${label}, ${lower(self.label)}` : label;
      return [{ kind: 'choice', label: said, range: tag.range, children: self ? self.children : children }];
    }
    if (tag.name === '' && !tag.shows && !tag.text) return children;
    // A holder that only wraps one thing isn't a part.
    if (isHolder(tag) && !tag.label && children.length <= 1) return children;
    if (!tag.isOwn && tag.name !== '{}' && !tagWords(tag) && children.length === 0) return [];
    return [this.element(tag, children)];
  }
  private element(tag: Tag, children: Draft[]): Draft {
    const name = tag.isOwn
      ? `the ${words(tag.name.split('.').pop() ?? tag.name)}`
      : tagWords(tag) || 'a value';
    // "Show the time" already says what the one value inside is.
    const [only] = children;
    const isSaid =
      only &&
      children.length === 1 &&
      only.children.length === 0 &&
      name.includes(only.label.replace(/^Show /, ''));
    return { kind: 'markup', label: `Show ${name}`, range: tag.range, children: isSaid ? [] : children };
  }
}

/** "Stop if" goes in the middle of a sentence too, but names and quotes keep their capitals. */
function lower(text: string): string {
  return /^([A-Z]{2,}|["'])/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1);
}
/** Names in a calculation, in the order they appear. */
function namesOf(say: Say): string[] {
  if (say.t === 'pair') return [...namesOf(say.a), ...namesOf(say.b)];
  if (say.t === 'call') {
    const inner = say.args.flatMap(namesOf);
    return inner.length > 0 ? inner : [thing(say)].filter(Boolean);
  }
  return say.t === 'name' || say.t === 'member' || say.t === 'index' ? [thing(say)].filter(Boolean) : [];
}
const isNothing = (say: Say) => say.t === 'word' && say.value === 'nothing';
const looksTrueOrFalse = (say: Say): boolean =>
  say.t === 'not' ||
  say.t === 'type' ||
  (say.t === 'pair' &&
    (say.op === '&&' || say.op === '||'
      ? looksTrueOrFalse(say.a) && looksTrueOrFalse(say.b)
      : say.op !== '??')) ||
  (say.t === 'call' &&
    /^(is|has|can|should|includes|some|every|test|startsWith|endsWith|startswith|endswith|any|all)/.test(
      nameOf(say),
    ));

const TAGS: Record<string, string> = {
  a: 'a link',
  article: 'an article',
  audio: 'a sound',
  aside: 'a side panel',
  blockquote: 'a quote',
  button: 'a button',
  canvas: 'a drawing',
  code: 'code',
  dialog: 'a dialog',
  fieldset: 'a group of fields',
  figure: 'a figure',
  footer: 'the footer',
  form: 'a form',
  h1: 'the title',
  h2: 'a heading',
  h3: 'a heading',
  h4: 'a heading',
  header: 'the header',
  hr: 'a line',
  iframe: 'another page',
  img: 'a picture',
  input: 'a field',
  label: 'a label',
  li: 'a list item',
  main: 'the main area',
  nav: 'the navigation',
  ol: 'a numbered list',
  option: 'an option',
  p: 'a paragraph',
  pre: 'preformatted text',
  progress: 'a progress bar',
  section: 'a section',
  select: 'a menu of choices',
  small: 'small text',
  strong: 'strong text',
  summary: 'a summary',
  svg: 'a drawing',
  table: 'a table',
  td: 'a cell',
  textarea: 'a text field',
  th: 'a column title',
  tr: 'a table row',
  ul: 'a list',
  video: 'a video',
};
const HOLDER = new Set([
  '',
  'div',
  'span',
  'main',
  'section',
  'article',
  'header',
  'footer',
  'form',
  'nav',
  'aside',
  'ul',
  'ol',
  'li',
  'p',
  'tbody',
  'thead',
  'g',
  'label',
  'fieldset',
  'figure',
  'table',
  'tr',
  'td',
  'button',
]);
/** Things that are mostly there to hold other things. */
const isHolder = (tag: Tag) =>
  !tag.isOwn &&
  HOLDER.has(tag.name) &&
  !tag.text &&
  !tag.shows &&
  !(tag.name === 'button' || tag.name === 'form' || tag.name === 'p' || tag.name === 'table');

/** Elements that are nothing more than their words. */
const PLAIN_TEXT = new Set([
  '',
  'p',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'small',
  'td',
  'li',
  'dt',
  'dd',
  'div',
  'code',
  'time',
  'text',
  'label',
]);

function tagWords(tag: Tag): string {
  if (tag.name === '{}') return withThe(thing(tag.shows));
  const said = tag.label ?? tag.text;
  const quoted = said ? `"${said.length > 32 ? `${said.slice(0, 29).trimEnd()}...` : said}"` : '';
  if (tag.name === 'input' && tag.type) {
    const kinds: Record<string, string> = {
      checkbox: 'a checkbox',
      radio: 'a choice',
      range: 'a slider',
      file: 'a file picker',
      submit: 'a button',
      search: 'a search field',
      hidden: '',
    };
    const kind = kinds[tag.type] ?? 'a field';
    return kind && quoted ? `${kind} ${quoted}` : kind;
  }
  const known = TAGS[tag.name];
  if (known === undefined || (quoted && PLAIN_TEXT.has(tag.name))) return quoted;
  if (quoted) return `${known} ${quoted}`;
  const value = tag.children.length === 1 && tag.children[0]?.name === '{}' ? tagWords(tag.children[0]) : '';
  if (value && PLAIN_TEXT.has(tag.name)) return value;
  return value ? `${known} with ${value}` : known;
}

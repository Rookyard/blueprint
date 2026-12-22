/** Reads Go into the same steps as `script.ts`. */
import { type CodeNode, field, fields } from '../tree';
import type { Say, Step } from './model';
import { TreeSteps } from './tree';
import { thing, words } from './words';

const NOTHING: Say = { t: 'word', value: 'nothing' };
const textIn = (code: string) => code.replace(/^["'`]|["'`]$/g, '');

/** `IsZero` is `isZero` anywhere else. */
const plainName = (name: string) => name.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase());

export class GoSteps extends TreeSteps {
  /** What `ok` stands for, after `tea, ok := teas[id]`. */
  private asked = new Map<string, Say>();
  /** What a method calls the thing it belongs to, like `this`. */
  self = '';

  params(fn: CodeNode): string[] {
    return (field(fn, 'parameters')?.children ?? [])
      .flatMap((child) => fields(child, 'name').map((name) => this.text(name)))
      .filter((name) => name !== '_');
  }
  /** Go keeps the statements of a block one level further down. */
  body(block: CodeNode | undefined): Step[] {
    const list = block?.children.find((child) => child.type === 'statement_list');
    return this.steps(list ?? block);
  }

  protected override step(node: CodeNode): Step[] {
    const base = { range: this.range(node), gap: false };
    const does = (what: Say, aside?: boolean): Step[] => [{ ...base, s: 'do', what, aside }];
    switch (node.type) {
      case 'expression_statement': {
        const [only] = node.children;
        const inner = only && this.calledAtOnce(only);
        const called = only?.type === 'call_expression' ? this.text(field(only, 'function')) : '';
        if (only && /^(panic|(?!t\.|b\.)([\w]+\.)+(Fatal|Panic)(f|ln)?|os\.Exit)$/.test(called)) {
          const said = field(only, 'arguments')?.children[0];
          const isText = said && /string_literal$/.test(said.type) && !this.text(said).includes('%');
          const what: Say | undefined = isText
            ? { t: 'call', fn: { t: 'name', name: 'Error' }, args: [this.say(said)] }
            : undefined;
          return called === 'os.Exit' && this.text(said) === '0'
            ? does({ t: 'phrase', words: 'Close the program' })
            : [{ ...base, s: 'throw', what }];
        }
        return inner ? this.body(field(inner, 'body')) : only ? does(this.say(only)) : [];
      }
      case 'go_statement': {
        const [only] = node.children;
        return only ? does(this.say(only), true) : [];
      }
      case 'defer_statement': {
        const [only] = node.children;
        if (!only) return [];
        const inner = this.calledAtOnce(only);
        const body: Step[] = inner ? this.body(field(inner, 'body')) : does(this.say(only));
        return body.length > 0 ? [{ ...base, s: 'try', body: [], last: { range: base.range, body } }] : [];
      }
      case 'short_var_declaration':
      case 'assignment_statement':
      case 'receive_statement':
        return this.assignment(node);
      case 'var_declaration':
      case 'const_declaration':
        return node.children.flatMap((child) =>
          child.type === 'var_spec_list' ? child.children.flatMap((c) => this.step(c)) : this.step(child),
        );
      case 'var_spec':
      case 'const_spec': {
        const names = fields(node, 'name').map((name) => this.text(name));
        const value = field(node, 'value')?.children[0];
        return [{ ...base, s: 'make', names, from: value && this.say(value), taken: false }];
      }
      case 'inc_statement':
      case 'dec_statement': {
        const [target] = node.children;
        const op = node.type === 'inc_statement' ? '+=' : '-=';
        return target
          ? [{ ...base, s: 'set', target: this.say(target), op, value: { t: 'number', value: '1' } }]
          : [];
      }
      case 'send_statement': {
        const args = [field(node, 'value'), field(node, 'channel')].flatMap((at) =>
          at ? [this.say(at)] : [],
        );
        return does({ t: 'call', fn: { t: 'name', name: 'send' }, args });
      }
      case 'if_statement':
        return this.choice(node);
      case 'for_statement':
        return [this.loop(node)];
      case 'expression_switch_statement':
      case 'type_switch_statement': {
        const before = field(node, 'initializer');
        const value = field(node, 'value');
        const cases = node.children.filter((child) => /_case$/.test(child.type));
        const read = cases.map((one) => ({
          range: this.range(one),
          values: (field(one, 'value')?.children ?? fields(one, 'type')).map((at) => this.say(at)),
          body: this.body(one).filter((step) => step.s !== 'stop'),
        }));
        const steps: Step[] = before ? this.step(before) : [];
        if (value) {
          const on = this.say(value);
          steps.push({ ...base, s: 'switch', on, cases: read });
          return steps;
        }
        // `switch { case a > 1: }` is one `if` after another.
        const last = read.find((_, index) => cases[index]?.type === 'default_case');
        let no: Step[] = last?.body ?? [];
        let noRange = last?.range;
        for (const one of read.filter((other) => other !== last).reverse()) {
          const cond = one.values.reduce<Say | undefined>(
            (a, b) => (a ? { t: 'pair', op: '||', a, b } : b),
            undefined,
          );
          const step: Step = {
            s: 'if',
            range: one.range,
            gap: false,
            inline: true,
            cond: cond ?? { t: 'word', value: 'true' },
            yes: one.body,
            yesRange: one.range,
            no,
            noRange,
          };
          no = [step];
          noRange = one.range;
        }
        const [first] = no;
        return first ? [...steps, { ...first, ...base, inline: undefined } as Step] : steps;
      }
      case 'select_statement': {
        const cases = node.children.filter((child) => /_case$/.test(child.type));
        return [
          {
            ...base,
            s: 'switch',
            waits: true,
            on: { t: 'other', code: '' },
            cases: cases.map((one) => ({
              range: this.range(one),
              values: this.places(field(one, 'communication')),
              body: this.body(one).filter((step) => step.s !== 'stop'),
            })),
          },
        ];
      }
      case 'return_statement':
        return [this.giving(node)];
      case 'break_statement':
        return [{ ...base, s: 'stop', next: false }];
      case 'continue_statement':
        return [{ ...base, s: 'stop', next: true }];
      case 'labeled_statement': {
        const inner = node.children.find((child) => child.type !== 'label_name');
        return inner ? this.step(inner) : [];
      }
      case 'block':
      case 'statement_list':
        return this.body(node);
      default:
        return [];
    }
  }

  /** `func() { ... }()` */
  private calledAtOnce(node: CodeNode): CodeNode | undefined {
    const fn = node.type === 'call_expression' ? field(node, 'function') : undefined;
    return fn?.type === 'func_literal' ? fn : undefined;
  }

  private assignment(node: CodeNode): Step[] {
    const base = { range: this.range(node), gap: false };
    const left = field(node, 'left')?.children ?? [];
    const right = field(node, 'right');
    const [value] = right?.type === 'expression_list' ? right.children : [right];
    const from = value && this.say(value);
    const op = left[0] && right ? this.tree.text.slice(left[left.length - 1]!.end, right.start).trim() : '=';
    const target = left.length === 1 ? left[0] : undefined;
    const call = value?.type === 'call_expression' ? value : undefined;
    const [grown, added] = field(call, 'arguments')?.children ?? [];
    if (target && grown && op === '=' && this.text(grown) === this.text(target)) {
      // `teas = append(teas, tea)`, `name = strings.TrimSpace(name)`
      return this.text(field(call, 'function')) === 'append' && added
        ? [{ ...base, s: 'set', target: this.say(target), op: '+=', value: this.say(added) }]
        : [{ ...base, s: 'do', what: from ?? NOTHING }];
    }
    const isNew = op === ':=' || left.every((at) => at.type === 'identifier');
    if (op !== '=' && op !== ':=') {
      return target && from ? [{ ...base, s: 'set', target: this.say(target), op, value: from }] : [];
    }
    if (!isNew && left[0]) {
      return [{ ...base, s: 'set', target: this.say(left[0]), op: '=', value: from ?? NOTHING }];
    }
    // Whether it went well isn't what the line is about.
    const names = left.map((at) => this.text(at)).filter((name) => name !== '_');
    this.ask(left, value);
    const told = names.filter((name) => !/^(err|ok|errs?\w?)$/i.test(name));
    if (told.length === 0 && (from?.t === 'call' || from?.t === 'phrase'))
      return [{ ...base, s: 'do', what: from }];
    // `_, ok := teas[id]` only asks. The question is said where it's used.
    if (told.length === 0 && names.length === 1 && this.asked.has(names[0] ?? '')) return [];
    const makes = told.length > 0 ? told : names;
    return op === '=' && from && makes[0]
      ? [{ ...base, s: 'set', target: { t: 'name', name: makes[0] }, op: '=', value: from }]
      : [{ ...base, s: 'make', names: makes, from, taken: false }];
  }

  private ask(left: CodeNode[], value: CodeNode | undefined) {
    const [what, ok] = left;
    if (!what || !ok || !value || left.length !== 2) return;
    this.asked.delete(this.text(ok));
    if (!/^(index|type_assertion)_expression$/.test(value.type)) return;
    const index = field(value, 'index');
    const list = field(value, 'operand');
    if (this.text(what) !== '_') this.asked.set(this.text(ok), this.say(what));
    else if (index && list) {
      this.asked.set(this.text(ok), { t: 'pair', op: 'in', a: this.say(index), b: this.say(list) });
    }
  }
  private condition(node: CodeNode): Say {
    if (node.type === 'identifier') return this.asked.get(this.text(node)) ?? this.say(node);
    if (node.type === 'unary_expression' && this.tree.text[node.start] === '!' && node.children[0]) {
      return { t: 'not', of: this.condition(node.children[0]) };
    }
    const left = field(node, 'left');
    const right = field(node, 'right');
    const op = left && right ? this.tree.text.slice(left.end, right.start).trim() : '';
    if (left && right && (op === '&&' || op === '||')) {
      return { t: 'pair', op, a: this.condition(left), b: this.condition(right) };
    }
    return this.say(node);
  }

  private choice(node: CodeNode): Step[] {
    const base = { range: this.range(node), gap: false };
    const start = field(node, 'initializer');
    const cond = field(node, 'condition');
    const yes = field(node, 'consequence');
    const other = field(node, 'alternative');
    const before = start ? this.step(start) : [];
    const body = this.body(yes);
    // `if err != nil { ... }` is how Go says that something went wrong.
    if (cond && !other && /^(\w+\.)?\w*[eE]rr\w*\s*!=\s*nil$/.test(this.text(cond))) {
      return [...before, { ...base, s: 'try', body: [], caught: { range: this.range(yes ?? node), body } }];
    }
    const no = other ? (other.type === 'if_statement' ? this.choice(other) : this.body(other)) : [];
    if (other?.type === 'if_statement' && no.length === 1 && no[0]?.s === 'if') no[0].inline = true;
    return [
      ...before,
      {
        ...base,
        s: 'if',
        cond: cond ? this.condition(cond) : { t: 'word', value: 'true' },
        yes: body,
        yesRange: this.range(yes ?? node),
        no,
        noRange: other && this.range(other),
      },
    ];
  }

  private loop(node: CodeNode): Step {
    const base = { range: this.range(node), gap: false };
    const body = this.body(field(node, 'body'));
    const head = node.children.find((child) => child.type !== 'comment' && child.field !== 'body');
    if (head?.type === 'range_clause') {
      const right = field(head, 'right');
      const left = (field(head, 'left')?.children ?? []).map((at) => this.text(at));
      const of: Say = right ? this.say(right) : { t: 'other', code: '' };
      // `for i := range 10`
      if (of.t === 'number')
        return {
          ...base,
          s: 'each',
          names: left,
          of: { t: 'call', fn: { t: 'name', name: 'range' }, args: [of] },
          body,
        };
      // The place in the list says nothing next to the thing itself.
      const names = left.filter(
        (name) => name !== '_' && !(left.length > 1 && /^(i|j|k|idx|index)$/.test(name)),
      );
      return { ...base, s: 'each', names, of, body };
    }
    if (head?.type === 'for_clause') {
      const start = field(head, 'initializer');
      const cond = field(head, 'condition');
      const name = start && field(start, 'left')?.children[0];
      const from = start && field(start, 'right')?.children[0];
      const to = cond?.type === 'binary_expression' ? field(cond, 'right') : undefined;
      const isCount = name && from && to && field(cond, 'left')?.type === 'identifier';
      if (isCount && this.text(field(cond, 'left')) === this.text(name)) {
        return { ...base, s: 'count', name: this.text(name), from: this.say(from), to: this.say(to), body };
      }
      return { ...base, s: 'while', cond: cond ? this.say(cond) : { t: 'word', value: 'true' }, body };
    }
    return { ...base, s: 'while', cond: head ? this.say(head) : { t: 'word', value: 'true' }, body };
  }

  private giving(node: CodeNode): Step {
    const base = { range: this.range(node), gap: false };
    const all = (node.children[0]?.children ?? []).filter((child) => child.type !== 'comment');
    const last = all[all.length - 1];
    const isError = (at: CodeNode) =>
      /^(\w+\.)?(err|Err[A-Z]\w*|err[A-Z]\w*)$/.test(this.text(at)) ||
      /^(fmt\.Errorf|errors\.New|errors\.Join)\(|\.Err\(\)$/.test(this.text(at));
    if (last && isError(last)) {
      const said = this.say(last);
      // Only a text that is whole without its values.
      const text = said.t === 'call' && said.args[0]?.t === 'text' ? said.args[0].value : undefined;
      const isWhole = text !== undefined && !text.includes('%');
      return { ...base, s: 'throw', what: isWhole ? said : undefined };
    }
    const values = all.filter(
      (at, index) => !(index > 0 && index === all.length - 1 && this.text(at) === 'nil'),
    );
    const [only] = values;
    if (values.length <= 1) return { ...base, s: 'return', what: only && this.say(only) };
    return { ...base, s: 'return', what: { t: 'list', items: values.map((at) => this.say(at)) } };
  }

  /** `ch` in `case x := <-ch:` */
  private places(node: CodeNode | undefined): Say[] {
    const at = node && (field(node, 'channel') ?? field(node, 'right') ?? node);
    if (!at) return [];
    const inner = at.type === 'expression_statement' ? at.children[0] : at;
    const from = inner?.type === 'unary_expression' ? field(inner, 'operand') : inner;
    const code = this.text(from);
    if (/\bDone\(\)$/.test(code)) return [{ t: 'phrase', words: 'When it has to stop' }];
    if (/^time\.After\(/.test(code)) return [{ t: 'phrase', words: 'When the time is up' }];
    const clock = /(\w+)\.C$/.exec(code)?.[1];
    if (clock) return [{ t: 'phrase', words: `When the ${words(clock)} goes off` }];
    return from ? [this.say(from)] : [];
  }

  /** `err == nil` and `err == io.EOF` ask how the step before went. */
  private wentWell(left: string, right: string, isSame: boolean): string | undefined {
    if (!/^(\w+\.)*\w*[eE]rr\w*$/.test(left)) return undefined;
    if (right === 'nil') return isSame ? 'that worked' : 'that failed';
    if (right === 'io.EOF') return isSame ? 'that was the end' : "that wasn't the end";
    return undefined;
  }

  /** Calls whose name says little, or something else than what they do. */
  private library(name: string, args: CodeNode[]): Say | undefined {
    const said = (words: string): Say => ({ t: 'phrase', words });
    const [first, second] = args.map((arg) => this.say(arg));
    const about = (say: Say | undefined) => (say && thing(say)) || 'it';
    if (/^(json|xml|yaml|toml)\./.test(name) || /^json\.New(De|En)coder/.test(name)) {
      const kind = name.slice(0, name.indexOf('.')).toUpperCase();
      if (/\.(Unmarshal|Decode)\w*$/.test(name)) return said(`Read the ${kind}`);
      if (/\.(Marshal|Encode)\w*$/.test(name)) return said(`Write it as ${kind}`);
    }
    if (/^[tb]\.(Fatal|Error|Fail)/.test(name)) return said('Fail the test');
    // `tea.NewShelf()` and `shelf.New()` are how Go makes things.
    const made = /(?:^|\.)[nN]ew(\p{Lu}\w*)$/u.exec(name)?.[1] ?? /^(?!errors\.)(\w+)\.New$/.exec(name)?.[1];
    if (made)
      return { t: 'call', fn: { t: 'name', name: made }, args: args.map((arg) => this.say(arg)), made: true };
    if (name === 'recover') return said('Catch a crash');
    if (/(^|\.)[lL]ogf?$/.test(name)) return said('Log a message');
    if (/^fmt\.Print/.test(name)) return said('Print a message');
    if (/^fmt\.Fprint/.test(name)) return said('Write a message');
    if (/^fmt\.Sprint/.test(name)) return { t: 'other', code: '' };
    if (/^(log|slog|logger)\.(Print|Info|Debug)/.test(name)) return said('Log a message');
    if (/^(slog|logger)\.(Warn|Error)/.test(name))
      return said(`Log ${name.includes('Warn') ? 'a warning' : 'an error'}`);
    if (name === 'errors.Is' && args[0] && args[1]) {
      const how = this.wentWell(this.text(args[0]), this.text(args[1]), true);
      if (how) return said(how);
    }
    if (name === 'errors.Is' && first && second) return { t: 'pair', op: '==', a: first, b: second };
    if (name === 'http.Error') {
      return said(second?.t === 'text' ? `Answer with an error: ${second.value}` : 'Answer with an error');
    }
    const written = /^([\w.]+)\.Write(String|Byte|Rune)$/.exec(name)?.[1];
    if (written) return said(`Add to ${words(written.replace(/^.*\./, ''))}`);
    if (/\.WriteHeader$/.test(name)) return said('Answer with a status');
    if (/\.Header\(\)\.(Set|Add)$/.test(name) && first?.t === 'text')
      return said(`Set the ${first.value} header`);
    const inText = /^(?:strings|bytes)\.(\w+)$/.exec(name)?.[1];
    const asked = { HasPrefix: 'startsWith', HasSuffix: 'endsWith', Contains: 'includes' }[inText ?? ''];
    if (asked && first && second) {
      return { t: 'call', fn: { t: 'member', of: first, name: asked }, args: [second] };
    }
    if (inText && /^(Last)?Index/.test(inText)) {
      return said(`Look for ${second?.t === 'function' ? 'a place' : about(second)} in ${about(first)}`);
    }
    if (inText && /^(Split|Fields|Cut|Join|Replace)/.test(inText)) {
      if (/^Replace/.test(inText)) return said(`Replace parts of ${about(first)}`);
      return said(`${inText === 'Join' ? 'Join' : 'Split'} ${about(first)}`);
    }
    if (/^strings\.ToLower$/.test(name)) return said(`Make ${about(first)} lowercase`);
    if (/^strings\.ToUpper$/.test(name)) return said(`Make ${about(first)} uppercase`);
    if (/^strings\.Trim/.test(name)) return said(`Trim ${about(first)}`);
    if (args.length === 0 && /[mM]u(tex)?\.R?Lock$/.test(name)) return said('Wait for its turn');
    if (args.length === 0 && /[mM]u(tex)?\.R?Unlock$/.test(name)) return said('Let others have their turn');
    if (/^(sort|slices)\.(Sort|Slice|Strings|Ints|SortFunc|SliceStable)$/.test(name))
      return said(`Sort ${about(first)}`);
    if (name === 'close' && first) return said(`Close ${about(first)}`);
    if (name === 'delete' && first && second) return said(`Remove ${about(second)} from ${about(first)}`);
    if (name === 'copy' && first && second) return said(`Copy ${about(second)} to ${about(first)}`);
    return undefined;
  }

  override say(node: CodeNode): Say {
    const { children } = node;
    const at = (name: string): Say => {
      const found = field(node, name);
      return found ? this.say(found) : { t: 'other', code: '' };
    };
    switch (node.type) {
      case 'identifier':
        if (this.self && this.text(node) === this.self) return { t: 'name', name: 'this' };
        return { t: 'name', name: plainName(this.text(node)) };
      case 'field_identifier':
        return { t: 'name', name: plainName(this.text(node)) };
      case 'type_identifier':
      case 'package_identifier':
        return { t: 'name', name: this.text(node) };
      case 'nil':
        return NOTHING;
      case 'true':
      case 'false':
        return { t: 'word', value: node.type };
      case 'int_literal':
      case 'float_literal':
        return { t: 'number', value: this.text(node) };
      case 'interpreted_string_literal':
      case 'raw_string_literal':
      case 'rune_literal':
        return { t: 'text', value: textIn(this.text(node)) };
      case 'parenthesized_expression':
      case 'pointer_type':
      case 'literal_element':
        return children[0] ? this.say(children[0]) : this.other(node);
      case 'qualified_type':
        return at('name');
      case 'generic_type':
        return at('type');
      case 'selector_expression':
        return { t: 'member', of: at('operand'), name: plainName(this.text(field(node, 'field'))) };
      case 'index_expression':
        return { t: 'index', of: at('operand'), at: at('index') };
      case 'slice_expression':
        return at('operand');
      case 'type_assertion_expression':
        return at('operand');
      case 'type_conversion_expression':
        return at('operand');
      case 'call_expression': {
        const fn = field(node, 'function');
        const args = (field(node, 'arguments')?.children ?? []).filter((child) => child.type !== 'comment');
        const [first] = args;
        const word = this.text(fn);
        if (word === 'len' && first) return { t: 'member', of: this.say(first), name: 'length' };
        // `string(b)` is still b.
        if (/^(string|int\d*|uint\d*|float\d+|byte|rune|\[\]byte|\[\]rune)$/.test(word) && first)
          return this.say(first);
        if (word === 'new' && first) return { t: 'call', fn: this.say(first), args: [], made: true };
        if (word === 'make' && first)
          return /^map/.test(this.text(first)) ? { t: 'object', keys: [] } : { t: 'list', items: [] };
        const known = this.library(word, args);
        if (known) return known;
        return { t: 'call', fn: at('function'), args: args.map((child) => this.say(child)) };
      }
      case 'composite_literal': {
        const type = field(node, 'type');
        const items = field(node, 'body')?.children.filter((child) => child.type !== 'comment') ?? [];
        if (type?.type === 'map_type') {
          const keys = items.flatMap((item) => field(item, 'key') ?? []);
          return { t: 'object', keys: keys.map((key) => textIn(this.text(key))) };
        }
        if (/array|slice/.test(type?.type ?? ''))
          return { t: 'list', items: items.map((item) => this.say(item)) };
        return { t: 'call', fn: at('type'), args: [], made: true };
      }
      case 'unary_expression': {
        const sign = this.tree.text[node.start];
        if (sign === '!') return { t: 'not', of: at('operand') };
        if (sign === '&' || sign === '*') return at('operand');
        if (sign === '<') return { t: 'phrase', words: `Wait for ${thing(at('operand')) || 'it'}` };
        const text = this.text(node);
        return /^-[\d.]+$/.test(text) ? { t: 'number', value: text } : this.other(node);
      }
      case 'binary_expression': {
        const left = field(node, 'left');
        const right = field(node, 'right');
        if (!left || !right) return this.other(node);
        const op = this.tree.text
          .slice(left.end, right.start)
          .replace(/\/\/.*|\/\*.*?\*\//g, '')
          .trim();
        const how =
          (op === '==' || op === '!=') && this.wentWell(this.text(left), this.text(right), op === '==');
        if (how) return { t: 'phrase', words: how };
        return { t: 'pair', op, a: this.say(left), b: this.say(right) };
      }
      case 'func_literal':
        return {
          t: 'function',
          params: this.params(node),
          body: this.body(field(node, 'body')),
          range: this.range(node),
        };
      default:
        return this.other(node);
    }
  }
}

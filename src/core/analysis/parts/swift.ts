/** Reads Swift into the same steps as `script.ts`, and what a SwiftUI view shows into the same tags. */
import { type CodeNode, field } from '../tree';
import type { Say, Step, Tag } from './model';
import { TreeSteps } from './tree';
import { thing } from './words';

const NOTHING: Say = { t: 'word', value: 'nothing' };
const EMPTY: Say = { t: 'other', code: '' };
const said = (words: string): Say => ({ t: 'phrase', words });
/** Between a value and what is done with it. */
const SILENT = /^(lazy|wrappedValue|projectedValue|rawValue|description|localizedDescription)$/;
const LOGS = /^(log|logger|Logger)$/;
type Base = { range: Step['range']; gap: boolean };

/** What the building blocks of SwiftUI are called elsewhere. */
const BLOCKS: Record<string, string> = {
  Button: 'button',
  Text: 'span',
  Label: 'span',
  Image: 'img',
  AsyncImage: 'img',
  TextField: 'input',
  SecureField: 'input',
  TextEditor: 'textarea',
  Toggle: 'input',
  Slider: 'input',
  Picker: 'select',
  Menu: 'select',
  ProgressView: 'progress',
  Gauge: 'progress',
  Link: 'a',
  NavigationLink: 'a',
  List: 'ul',
  Form: 'form',
  Section: 'section',
  Table: 'table',
  Divider: 'hr',
  VideoPlayer: 'video',
  Canvas: 'canvas',
};
const KINDS: Record<string, string> = { Toggle: 'checkbox', Slider: 'range' };
/** They change how something looks or when something runs, and show nothing themselves. */
const SHOWS_MORE =
  /^(overlay|background|sheet|popover|fullScreenCover|toolbar|safeAreaInset|alert|contextMenu|swipeActions|confirmationDialog|searchSuggestions)$/;

export class SwiftSteps extends TreeSteps {
  /** Views of the project, by the words that stand for them in the code. */
  screens = new Set<string>();

  params(fn: CodeNode): string[] {
    return fn.children
      .filter((child) => child.type === 'parameter')
      .map((child) =>
        this.text(child.children.find((c) => c.field === 'name' && c.type === 'simple_identifier')),
      )
      .filter((name) => name !== '_');
  }
  /** What stands between the brackets, whatever kind of body it is. */
  body(node: CodeNode | undefined): Step[] {
    const list = node?.children.find((child) => child.type === 'statements');
    if (list) return this.steps(list);
    const getter = node?.children.find((child) => child.type === 'computed_getter');
    return getter ? this.body(getter) : [];
  }

  /** Several values on one line of `let` share their brackets, so they're put together here. */
  private made(node: CodeNode) {
    const found: Array<{ names: string[]; value?: CodeNode; isTaken: boolean }> = [];
    for (const child of node.children) {
      if (child.field === 'name' && child.type === 'pattern') {
        const own = child.children.find((c) => c.field === 'bound_identifier');
        const inner = child.children.filter((c) => c.type === 'pattern');
        const names = own ? [this.text(own)] : inner.map((c) => this.text(c)).filter((name) => name !== '_');
        found.push({ names, isTaken: !own });
      } else if (child.field === 'value') {
        const last = found[found.length - 1];
        if (last) last.value = child;
      }
    }
    return found;
  }

  protected override step(node: CodeNode): Step[] {
    const base: Base = { range: this.range(node), gap: false };
    switch (node.type) {
      case 'property_declaration':
        return this.made(node).map(({ names, value, isTaken }) => ({
          ...base,
          s: 'make',
          names,
          from: value && this.value(value),
          taken: isTaken,
        }));
      case 'function_declaration': {
        const name = this.text(field(node, 'name'));
        return [
          { ...base, s: 'function', name, params: this.params(node), body: this.body(field(node, 'body')) },
        ];
      }
      case 'if_statement':
        return [this.choice(node)];
      case 'guard_statement': {
        const { cond } = this.asked(node);
        const other = node.children.find((child) => child.type === 'statements');
        return [
          {
            ...base,
            s: 'if',
            cond: { t: 'not', of: cond },
            yes: other ? this.steps(other) : [],
            no: [],
            yesRange: this.range(other ?? node),
          },
        ];
      }
      case 'for_statement': {
        const item = field(node, 'item');
        const list = field(node, 'collection');
        const body = this.body(node);
        const own = item?.children.find((child) => child.field === 'bound_identifier');
        const names = own
          ? [this.text(own)]
          : (item?.children ?? []).map((c) => this.text(c)).filter((n) => n !== '_');
        const [from, to] = [field(list, 'start'), field(list, 'end')];
        if (list?.type === 'range_expression' && from && to)
          return [
            { ...base, s: 'count', name: names[0] ?? '', from: this.say(from), to: this.say(to), body },
          ];
        return [{ ...base, s: 'each', names, of: list ? this.say(list) : EMPTY, body }];
      }
      case 'while_statement':
        return [{ ...base, s: 'while', cond: this.asked(node).cond, body: this.body(node) }];
      case 'repeat_while_statement': {
        const cond = field(node, 'condition');
        return [{ ...base, s: 'while', cond: cond ? this.say(cond) : EMPTY, body: this.body(node) }];
      }
      case 'do_statement': {
        const caught = node.children.find((child) => child.type === 'catch_block');
        const body = this.body(node);
        if (!caught) return body;
        return [{ ...base, s: 'try', body, caught: { range: this.range(caught), body: this.body(caught) } }];
      }
      case 'switch_statement':
        return [this.choosing(node)];
      case 'control_transfer_statement':
        return this.leaving(node, base);
      case 'assignment': {
        const [target, result] = [field(node, 'target'), field(node, 'result')];
        if (!target || !result) return [];
        const op = this.tree.text.slice(target.end, result.start).trim();
        return [{ ...base, s: 'set', target: this.say(target), op, value: this.value(result) }];
      }
      case 'call_expression': {
        const [fn] = node.children;
        // `defer { }` runs last, whatever happens before.
        if (this.text(fn) === 'defer') return [];
        if (this.text(fn) === 'Task') {
          const block = this.closures(node)[0]?.node;
          return block ? this.body(block) : [];
        }
        return [{ ...base, s: 'do', what: this.value(node) }];
      }
      case 'class_declaration':
      case 'protocol_declaration':
      case 'typealias_declaration':
      case 'directive':
      case 'macro_invocation':
      case 'type_annotation':
        return [];
      default:
        return [{ ...base, s: 'do', what: this.value(node) }];
    }
  }
  private leaving(node: CodeNode, base: Base): Step[] {
    const word = /^\w+/.exec(this.text(node))?.[0];
    const value = field(node, 'result') ?? node.children.find((child) => child.type !== 'throw_keyword');
    if (word === 'throw') return [{ ...base, s: 'throw', what: value && this.say(value) }];
    if (word === 'break') return [{ ...base, s: 'stop', next: false }];
    if (word === 'continue') return [{ ...base, s: 'stop', next: true }];
    if (value?.type === 'switch_statement') return [this.choosing(value)];
    if (value?.type === 'if_statement') return [this.choice(value)];
    return [{ ...base, s: 'return', what: value && this.value(value) }];
  }

  /** The question of `if`, `guard` and `while`, with the names it makes. */
  private asked(node: CodeNode): { cond: Say; names: string[] } {
    const parts: CodeNode[] = [];
    for (const child of node.children) {
      if (child.type === 'statements' || child.type === 'else') break;
      if (child.type !== 'comment') parts.push(child);
    }
    const all: Say[] = [];
    const names: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (part.type === 'value_binding_pattern') continue;
      if (part.field === 'bound_identifier') {
        let next = parts[i + 1];
        if (next?.type === 'type_annotation') {
          next = parts[i + 2];
          i++;
        }
        names.push(this.text(part));
        const from = parts[i]!.end;
        const isMade = next && this.tree.text.slice(from, next.start).includes('=');
        if (isMade) i++;
        // `if let tea = teas.first` asks whether there is one.
        all.push(isMade && next ? this.say(next) : { t: 'name', name: this.text(part) });
        continue;
      }
      if (/\bcase\b[^=]*$/.test(this.tree.text.slice(parts[i - 1]?.end ?? node.start, part.start))) {
        const at = parts.findIndex(
          (other, j) => j > i && other.field === 'condition' && other.type !== 'pattern',
        );
        const on = parts[at];
        if (!on) break;
        all.push({ t: 'pair', op: '==', a: this.say(on), b: { t: 'name', name: this.text(part) } });
        i = at;
        continue;
      }
      all.push(this.say(part));
    }
    const [first, ...rest] = all;
    const cond = rest.reduce<Say>((a, b) => ({ t: 'pair', op: '&&', a, b }), first ?? EMPTY);
    return { cond, names };
  }
  private choice(node: CodeNode): Extract<Step, { s: 'if' }> {
    const [yes, ...more] = node.children.filter((child) => child.type === 'statements');
    const hasElse = node.children.some((child) => child.type === 'else');
    const other = node.children.find((child) => child.type === 'if_statement') ?? more[0];
    return {
      s: 'if',
      range: this.range(node),
      gap: false,
      cond: this.asked(node).cond,
      yes: yes ? this.steps(yes) : [],
      no:
        !hasElse || !other
          ? []
          : other.type === 'if_statement'
            ? [{ ...this.choice(other), inline: true }]
            : this.steps(other),
      yesRange: this.range(yes ?? node),
      noRange: hasElse && other ? this.range(other) : undefined,
    };
  }
  private choosing(node: CodeNode): Step {
    const on = field(node, 'expr');
    const cases = node.children
      .filter((child) => child.type === 'switch_entry')
      .map((entry) => ({
        range: this.range(entry),
        values: entry.children
          .filter((child) => child.type === 'switch_pattern')
          .map((child) => this.pattern(child)),
        body: this.body(entry).filter((step) => step.s !== 'stop'),
      }));
    return { range: this.range(node), gap: false, s: 'switch', on: on ? this.say(on) : EMPTY, cases };
  }
  /** `.brewed(let tea)` is about being brewed. */
  private pattern(node: CodeNode): Say {
    const at = node.children[0];
    const name = at?.children.find((child) => child.type === 'simple_identifier' && !child.field);
    if (name) return { t: 'name', name: this.text(name) };
    const [only] = at?.children ?? [];
    return only && !/pattern/.test(only.type) ? this.say(only) : { t: 'other', code: this.text(at ?? node) };
  }

  /** The functions between braces that a call is given. */
  private closures(call: CodeNode) {
    const suffix = call.children.find((child) => child.type === 'call_suffix');
    const found: Array<{ label: string; node: CodeNode }> = [];
    let label = '';
    for (const child of suffix?.children ?? []) {
      if (child.type === 'simple_identifier') label = this.text(child);
      else if (child.type === 'lambda_literal') {
        found.push({ label, node: child });
        label = '';
      }
    }
    return found;
  }
  private given(call: CodeNode) {
    const suffix = call.children.find((child) => child.type === 'call_suffix');
    const list = suffix?.children.find((child) => child.type === 'value_arguments');
    return (list?.children ?? [])
      .filter((child) => child.type === 'value_argument')
      .map((child) => ({ label: this.text(field(child, 'name')).trim(), value: field(child, 'value') }))
      .filter((one): one is { label: string; value: CodeNode } => one.value !== undefined);
  }

  /** The value of a whole statement, where a call is something that's done. */
  private value(node: CodeNode): Say {
    return this.say(node);
  }
  private call(node: CodeNode): Say {
    const [fn] = node.children;
    if (!fn) return this.other(node);
    const suffix = node.children.find((child) => child.type === 'call_suffix');
    const list = suffix?.children.find((child) => child.type === 'value_arguments');
    const given = this.given(node);
    // `teas[0]`
    if (list && this.tree.text[list.start] === '[')
      return { t: 'index', of: this.say(fn), at: given[0] ? this.say(given[0].value) : EMPTY };
    if (fn.type === 'array_literal') return { t: 'list', items: [] };
    if (fn.type === 'dictionary_literal') return { t: 'object', keys: [] };
    const args = [
      ...given.map((one) => this.say(one.value)),
      ...this.closures(node).map((one) => this.say(one.node)),
    ];
    if (fn.type === 'navigation_expression') {
      const target = field(fn, 'target');
      const name = this.text(field(field(fn, 'suffix'), 'suffix'));
      const known = this.library(target, name, given);
      if (known) return known;
      return { t: 'call', fn: { t: 'member', of: target ? this.say(target) : EMPTY, name }, args };
    }
    const name = this.text(fn);
    if (fn.type !== 'simple_identifier') return { t: 'call', fn: this.say(fn), args };
    if (/^(print|debugPrint|NSLog|dump)$/.test(name)) return said('Print a message');
    if (/^(fatalError|preconditionFailure|assertionFailure)$/.test(name)) return said('Stop the program');
    if (/^(precondition|assert)$/.test(name) && args[0]) return said('Make sure that all is well');
    if (name === 'withAnimation') {
      const [block] = this.closures(node);
      const [first] = block ? this.body(block.node) : [];
      if (first?.s === 'do') return first.what;
    }
    const isMade = /^[A-Z]/.test(name);
    return { t: 'call', fn: { t: 'name', name }, args, ...(isMade ? { made: true } : {}) };
  }
  /** Calls whose name says little, or something else than what they do. */
  private library(
    target: CodeNode | undefined,
    name: string,
    given: Array<{ label: string; value: CodeNode }>,
  ): Say | undefined {
    const of = this.text(target);
    if (LOGS.test(of.split('.').pop() ?? '')) {
      if (/^(error|critical|fault)$/.test(name)) return said('Log an error');
      if (/^(debug|info|notice|trace|log|warning)$/.test(name))
        return said(`Log a ${name === 'warning' ? 'warning' : 'message'}`);
    }
    if (of === 'Task' && name === 'sleep') return said('Wait a moment');
    if (name === 'toggle' && target) return said(`Switch ${thing(this.say(target)) || 'it'} on or off`);
    if (/^(lock|unlock)$/.test(name) && /[lL]ock$/.test(of))
      return said(name === 'lock' ? 'Wait for its turn' : 'Let others have their turn');
    // `teas.append(contentsOf: more)`, `teas.insert(tea, at: 0)`
    if (/^(append|insert)$/.test(name) && target && given[0]) {
      return {
        t: 'call',
        fn: { t: 'member', of: this.say(target), name: 'add' },
        args: [this.say(given[0].value)],
      };
    }
    if (/^super$/.test(of)) return { t: 'call', fn: { t: 'name', name: 'super' }, args: [] };
    return undefined;
  }

  override say(node: CodeNode): Say {
    const at = (name: string): Say => {
      const found = field(node, name);
      return found ? this.say(found) : EMPTY;
    };
    switch (node.type) {
      case 'simple_identifier':
        return { t: 'name', name: this.text(node).replace(/[`$]/g, '') };
      case 'self_expression':
      case 'super_expression':
        return { t: 'name', name: 'this' };
      case 'boolean_literal':
        return { t: 'word', value: this.text(node) === 'true' ? 'true' : 'false' };
      case 'integer_literal':
      case 'real_literal':
        return { t: 'number', value: this.text(node).replace(/_/g, '') };
      case 'line_string_literal':
      case 'multi_line_string_literal':
      case 'raw_string_literal': {
        if (!node.children.some((child) => child.type === 'interpolated_expression'))
          return { t: 'text', value: this.text(node).replace(/^#*"+\s*|\s*"+#*$/g, '') };
        const pieces = node.children.flatMap((child): Array<Say | string> => {
          const value = child.type === 'interpolated_expression' ? field(child, 'value') : undefined;
          return value ? [this.say(value)] : child.field === 'text' ? [this.text(child)] : [];
        });
        return { t: 'template', pieces };
      }
      case 'navigation_expression': {
        const name = this.text(field(field(node, 'suffix'), 'suffix'));
        const target = field(node, 'target');
        if (!target || target.type === 'key_path_expression') return { t: 'name', name };
        if (name === 'self' || SILENT.test(name)) return this.say(target);
        if (name === 'count') return { t: 'member', of: this.say(target), name: 'length' };
        return { t: 'member', of: this.say(target), name };
      }
      case 'call_expression':
        return this.call(node);
      case 'constructor_expression': {
        const type = this.text(field(node, 'constructed_type')).replace(/<[\s\S]*$/, '');
        if (/^(Set|Array)$/.test(type)) return { t: 'list', items: [] };
        return type === 'Dictionary'
          ? { t: 'object', keys: [] }
          : { t: 'call', fn: { t: 'name', name: type }, args: [], made: true };
      }
      case 'directly_assignable_expression':
      case 'try_expression':
      case 'await_expression':
      case 'as_expression':
      case 'optional_chaining_expression':
      case 'postfix_expression': {
        const inner =
          field(node, 'expr') ??
          field(node, 'target') ??
          node.children.find((c) => c.type !== 'try_operator');
        return inner ? this.say(inner) : this.other(node);
      }
      case 'tuple_expression': {
        const inner = node.children.filter((child) => child.type !== 'comment' && child.field !== 'name');
        return inner.length === 1 && inner[0] ? this.say(inner[0]) : this.other(node);
      }
      case 'prefix_expression': {
        const text = this.text(node);
        if (text.startsWith('!')) return { t: 'not', of: at('target') };
        if (text.startsWith('.')) return { t: 'name', name: text.slice(1) };
        return /^-[\d._]+$/.test(text)
          ? { t: 'number', value: text }
          : text.startsWith('&')
            ? at('target')
            : this.other(node);
      }
      case 'ternary_expression':
        return { t: 'choice', when: at('condition'), yes: at('if_true'), no: at('if_false') };
      case 'nil_coalescing_expression':
        return { t: 'pair', op: '??', a: at('value'), b: at('if_nil') };
      case 'check_expression':
        return { t: 'type', of: at('target'), name: this.text(field(node, 'name')).split('.').pop() ?? '' };
      case 'array_literal':
        return {
          t: 'list',
          items: node.children.filter((child) => child.type !== 'comment').map((child) => this.say(child)),
        };
      case 'dictionary_literal':
        return { t: 'object', keys: [] };
      case 'lambda_literal': {
        const list = field(node, 'type')?.children.find((c) => c.type === 'lambda_function_type_parameters');
        const params = (list?.children ?? []).flatMap((child) => {
          const name = child.children.find((c) => c.type === 'simple_identifier');
          return name ? [this.text(name).replace(/^\$/, '')] : [];
        });
        const body = this.body(node);
        const [only] = body;
        // One line gives back what it comes to.
        const steps: Step[] =
          only?.s === 'do' && body.length === 1
            ? [{ s: 'return', what: only.what, range: only.range, gap: false, brief: true }]
            : body;
        return { t: 'function', params, body: steps, range: this.range(node) };
      }
      case 'selector_expression':
      case 'macro_invocation':
        return EMPTY;
      default: {
        if (this.text(node) === 'nil') return NOTHING;
        const [left, right] = [field(node, 'lhs'), field(node, 'rhs')];
        if (!left || !right) return this.other(node);
        const op = this.tree.text
          .slice(left.end, right.start)
          .replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')
          .trim();
        return { t: 'pair', op, a: this.say(left), b: this.say(right) };
      }
    }
  }

  // What a view shows

  /** The tags in a list of statements, as SwiftUI builds them. */
  tags(list: CodeNode | undefined): Tag[] {
    return (list?.children ?? []).flatMap((node) => this.tag(node));
  }
  private wrap(node: CodeNode, children: Tag[], more: Partial<Tag> = {}): Tag {
    return { name: '', isOwn: false, range: this.range(node), children, ...more };
  }
  private tag(node: CodeNode): Tag[] {
    switch (node.type) {
      case 'if_statement': {
        const { cond } = this.asked(node);
        const [yes, ...more] = node.children.filter((child) => child.type === 'statements');
        const other = node.children.find((child) => child.type === 'if_statement') ?? more[0];
        const found = yes ? [this.wrap(yes, this.tags(yes), { when: { cond, no: false } })] : [];
        if (other?.type === 'if_statement') found.push(...this.tag(other));
        else if (other) found.push(this.wrap(other, this.tags(other), { when: { cond, no: true } }));
        return found;
      }
      case 'switch_statement': {
        const on = field(node, 'expr');
        return node.children
          .filter((child) => child.type === 'switch_entry')
          .map((entry) => {
            const [first] = entry.children.filter((child) => child.type === 'switch_pattern');
            const list = entry.children.find((child) => child.type === 'statements');
            const cond: Say | undefined = on &&
              first && { t: 'pair', op: '==', a: this.say(on), b: this.pattern(first) };
            return this.wrap(entry, this.tags(list), cond ? { when: { cond, no: false } } : {});
          });
      }
      case 'call_expression':
        return this.element(node);
      case 'control_transfer_statement': {
        const value = field(node, 'result');
        return value ? this.tag(value) : [];
      }
      case 'simple_identifier':
      case 'navigation_expression': {
        // `header`, a part of the view that has a box of its own.
        const say = this.say(node);
        const isPart =
          say.t === 'name' || (say.t === 'member' && say.of.t === 'name' && say.of.name === 'this');
        return isPart ? [this.wrap(node, [], { name: say.name, isOwn: true })] : [];
      }
      default:
        return [];
    }
  }
  private element(node: CodeNode): Tag[] {
    const [fn] = node.children;
    if (!fn) return [];
    const closures = this.closures(node);
    const listOf = (block: CodeNode | undefined) =>
      block?.children.find((child) => child.type === 'statements');
    if (fn.type === 'navigation_expression') {
      const target = field(fn, 'target');
      const name = this.text(field(field(fn, 'suffix'), 'suffix'));
      // `.padding()` changes what's before it, `.sheet { }` shows something more.
      const before = target ? this.tag(target) : [];
      if (!SHOWS_MORE.test(name)) return before;
      const more = closures.flatMap((block) => this.tags(listOf(block.node)));
      const [asked] = this.given(node);
      const cond = asked && /^(isPresented|item)$/.test(asked.label) ? this.say(asked.value) : undefined;
      if (more.length === 0) return before;
      return [...before, this.wrap(node, more, cond ? { when: { cond, no: false } } : {})];
    }
    if (fn.type !== 'simple_identifier') return [];
    const name = this.text(fn);
    const given = this.given(node);
    if (/^[a-z]/.test(name)) return [this.wrap(node, [], { name, isOwn: true })];
    if (this.screens.has(name))
      return [
        this.wrap(
          node,
          closures.flatMap((c) => this.tags(listOf(c.node))),
          { name, isOwn: true },
        ),
      ];
    const [first] = given;
    const isAction = /^(Button|Toggle)$/.test(name) && first !== undefined && !first.label;
    const shown = closures.filter((block, i) => {
      if (block.label)
        return /^(label|content|header|footer|detail|sidebar|destination|placeholder)$/.test(block.label);
      // `Button("Add") { add() }` does something, `Button(action: add) { Text("Add") }` shows something.
      return i === 0 && !isAction && !(name === 'Button' && closures.length > 1);
    });
    const children = shown.flatMap((block) => this.tags(listOf(block.node)));
    if (/^(ForEach|List|Table)$/.test(name) && first && !first.label && closures[0]) {
      const block = closures[0].node;
      const list = field(block, 'type')?.children.find((c) => c.type === 'lambda_function_type_parameters');
      const names = (list?.children ?? []).map((c) => this.text(c).replace(/^\$/, '').split(':')[0] ?? '');
      return [this.wrap(node, children, { each: { of: this.say(first.value), names } })];
    }
    const text = first && (!first.label || first.label === 'verbatim') ? this.say(first.value) : undefined;
    const known = BLOCKS[name] ?? 'div';
    const more: Partial<Tag> = { name: known, type: KINDS[name] };
    if (known !== 'div' && known !== 'img') {
      if (text?.t === 'text') more.text = text.value;
      else if (
        text &&
        text.t !== 'function' &&
        text.t !== 'template' &&
        (known === 'span' || known === 'button')
      )
        children.unshift(this.wrap(node, [], { name: '{}', shows: text }));
    }
    // What only puts things in a row or on top of each other isn't a part.
    return known === 'div' ? children : [this.wrap(node, children, more)];
  }
  /** Everything a list of statements shows, as one. */
  shown(list: CodeNode | undefined): Tag | undefined {
    const tags = this.tags(list);
    const [only] = tags;
    if (!list || !only) return undefined;
    const isWhole = tags.length === 1 && only.isOwn && !only.when && !only.each;
    return isWhole ? only : this.wrap(list, tags);
  }
}

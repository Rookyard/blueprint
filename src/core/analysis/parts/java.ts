/** Reads Java into the same steps as `script.ts`. */
import { type CodeNode, field, fields } from '../tree';
import type { Say, Step } from './model';
import { TreeSteps } from './tree';
import { condition, thing } from './words';

const NOTHING: Say = { t: 'word', value: 'nothing' };
const lowered = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
/** `mTeas` is what Android calls its own `teas`. */
const plainName = (name: string) =>
  /^m[A-Z]/.test(name) ? (/^m[A-Z][a-z]/.test(name) ? lowered(name.slice(1)) : name.slice(1)) : name;
/** Between a list and what is done with it. */
const SILENT =
  /^(stream|parallelStream|collect|toList|iterator|boxed|sequential|intValue|toString|trim|strip|of|ofNullable|asList|unmodifiableList|requireNonNull|valueOf)$/;
const LOGS = /^(log|LOG|logger|LOGGER|Log|FLog|LOGGER_|slf4j|console)$/;

export class JavaSteps extends TreeSteps {
  params(fn: CodeNode): string[] {
    return (field(fn, 'parameters')?.children ?? []).flatMap((child) => {
      if (child.type !== 'formal_parameter' && child.type !== 'spread_parameter') return [];
      const at = field(child, 'name') ?? child.children.find((c) => c.type === 'variable_declarator');
      return at ? this.text(field(at, 'name') ?? at) : [];
    });
  }
  /** A body with or without brackets. */
  body(node: CodeNode | undefined): Step[] {
    if (!node) return [];
    return /^(block|constructor_body|switch_block_statement_group)$/.test(node.type)
      ? this.steps(node)
      : this.step(node);
  }

  protected override step(node: CodeNode): Step[] {
    const base = { range: this.range(node), gap: false };
    switch (node.type) {
      case 'local_variable_declaration':
        return fields(node, 'declarator').map((one) => {
          const value = field(one, 'value');
          const from = value && this.value(value);
          return { ...base, s: 'make', names: [this.text(field(one, 'name'))], from, taken: false };
        });
      case 'expression_statement': {
        const [only] = node.children;
        return only ? this.doing(only, base) : [];
      }
      case 'if_statement':
        return [this.choice(node)];
      case 'enhanced_for_statement': {
        const value = field(node, 'value');
        return [
          {
            ...base,
            s: 'each',
            names: [this.text(field(node, 'name'))],
            of: value ? this.say(value) : { t: 'other', code: '' },
            body: this.body(field(node, 'body')),
          },
        ];
      }
      case 'for_statement': {
        const start = field(node, 'init');
        const cond = field(node, 'condition');
        const body = this.body(field(node, 'body'));
        const one = start?.type === 'local_variable_declaration' ? field(start, 'declarator') : undefined;
        const name = one && field(one, 'name');
        const from = one && field(one, 'value');
        const to = cond?.type === 'binary_expression' ? field(cond, 'right') : undefined;
        if (name && from && to && this.text(field(cond, 'left')) === this.text(name)) {
          return [
            { ...base, s: 'count', name: this.text(name), from: this.say(from), to: this.say(to), body },
          ];
        }
        return [{ ...base, s: 'while', cond: cond ? this.say(cond) : { t: 'word', value: 'true' }, body }];
      }
      case 'while_statement':
      case 'do_statement': {
        const cond = field(node, 'condition');
        const what: Say = cond ? this.say(cond) : { t: 'word', value: 'true' };
        return [{ ...base, s: 'while', cond: what, body: this.body(field(node, 'body')) }];
      }
      case 'try_statement':
      case 'try_with_resources_statement': {
        const opened = (field(node, 'resources')?.children ?? []).flatMap((one): Step[] => {
          const value = field(one, 'value');
          if (!value) return [];
          const names = [this.text(field(one, 'name'))];
          return [
            { range: this.range(one), gap: false, s: 'make', names, from: this.value(value), taken: false },
          ];
        });
        const caught = node.children.find((child) => child.type === 'catch_clause');
        const last = node.children.find((child) => child.type === 'finally_clause');
        return [
          {
            ...base,
            s: 'try',
            body: [...opened, ...this.body(field(node, 'body'))],
            caught: caught && { range: this.range(caught), body: this.body(field(caught, 'body')) },
            last: last && {
              range: this.range(last),
              body: this.body(last.children.find((c) => c.type === 'block')),
            },
          },
        ];
      }
      case 'switch_expression':
        return [this.choosing(node)];
      case 'return_statement': {
        const value = node.children.find((child) => child.type !== 'comment');
        if (value?.type === 'switch_expression') return [this.choosing(value)];
        return [{ ...base, s: 'return', what: value && this.value(value) }];
      }
      case 'throw_statement': {
        const [value] = node.children;
        return [{ ...base, s: 'throw', what: value && this.say(value) }];
      }
      case 'break_statement':
        return [{ ...base, s: 'stop', next: false }];
      case 'continue_statement':
        return [{ ...base, s: 'stop', next: true }];
      case 'synchronized_statement': {
        const what: Say = { t: 'phrase', words: 'Wait for its turn' };
        return [{ ...base, s: 'do', what }, ...this.body(field(node, 'body'))];
      }
      case 'labeled_statement': {
        const inner = node.children[node.children.length - 1];
        return inner && inner.type !== 'identifier' ? this.step(inner) : [];
      }
      case 'explicit_constructor_invocation': {
        const isAbove = field(node, 'constructor')?.type === 'super';
        const what: Say = isAbove
          ? { t: 'call', fn: { t: 'name', name: 'super' }, args: [] }
          : { t: 'phrase', words: 'Set it up the usual way' };
        return [{ ...base, s: 'do', what }];
      }
      case 'block':
        return this.steps(node);
      default:
        return [];
    }
  }

  private doing(node: CodeNode, base: { range: Step['range']; gap: boolean }): Step[] {
    if (node.type === 'parenthesized_expression' && node.children[0])
      return this.doing(node.children[0], base);
    if (node.type === 'assignment_expression') {
      const left = field(node, 'left');
      const right = field(node, 'right');
      if (!left || !right) return [];
      const op = this.tree.text.slice(left.end, right.start).trim();
      return [{ ...base, s: 'set', target: this.say(left), op, value: this.value(right) }];
    }
    if (node.type === 'update_expression') {
      const [target] = node.children;
      const op = this.text(node).includes('--') ? '-=' : '+=';
      return target
        ? [{ ...base, s: 'set', target: this.say(target), op, value: { t: 'number', value: '1' } }]
        : [];
    }
    if (node.type === 'switch_expression') return [this.choosing(node)];
    if (node.type === 'method_invocation') {
      const checked =
        /[nN]o[tn]Null$/.test(this.text(field(node, 'name'))) && field(node, 'arguments')?.children[0];
      if (checked) {
        const what: Say = { t: 'phrase', words: `Make sure ${thing(this.say(checked)) || 'it'} is there` };
        return [{ ...base, s: 'do', what }];
      }
      // `tea.setName(name)`
      const object = field(node, 'object');
      const [only, ...more] = field(node, 'arguments')?.children ?? [];
      const name = /^set([A-Z]\w*)$/.exec(this.text(field(node, 'name')))?.[1];
      if (name && only && more.length === 0 && only.type !== 'lambda_expression') {
        const of: Say = object ? this.say(object) : { t: 'name', name: 'this' };
        return [
          {
            ...base,
            s: 'set',
            target: { t: 'member', of, name: lowered(name) },
            op: '=',
            value: this.say(only),
          },
        ];
      }
    }
    return [{ ...base, s: 'do', what: this.value(node) }];
  }

  private choice(node: CodeNode): Extract<Step, { s: 'if' }> {
    const cond = field(node, 'condition');
    const yes = field(node, 'consequence');
    const other = field(node, 'alternative');
    return {
      s: 'if',
      range: this.range(node),
      gap: false,
      cond: cond ? this.say(cond) : { t: 'word', value: 'true' },
      yes: this.body(yes),
      no: !other
        ? []
        : other.type === 'if_statement'
          ? [{ ...this.choice(other), inline: true }]
          : this.body(other),
      yesRange: this.range(yes ?? node),
      noRange: other && this.range(other),
    };
  }

  private choosing(node: CodeNode): Step {
    const on = field(node, 'condition');
    const cases: Extract<Step, { s: 'switch' }>['cases'] = [];
    let waiting: Say[] = [];
    for (const one of field(node, 'body')?.children ?? []) {
      if (one.type !== 'switch_rule' && one.type !== 'switch_block_statement_group') continue;
      const labels = one.children.filter((child) => child.type === 'switch_label');
      const isRest = labels.some((label) => /^default\b/.test(this.text(label)));
      waiting.push(...labels.flatMap((label) => label.children.map((child) => this.pattern(child))));
      const rest = one.children.filter((child) => child.type !== 'switch_label');
      if (rest.every((child) => child.type === 'comment')) continue;
      const [first] = rest;
      const isGiven =
        one.type === 'switch_rule' && first?.type === 'expression_statement' && first.children[0];
      const body: Step[] =
        isGiven && !/invocation|assignment|update/.test(isGiven.type)
          ? [{ range: this.range(first), gap: false, s: 'return', what: this.value(isGiven) }]
          : one.type === 'switch_rule' && first?.type === 'block'
            ? this.steps(first)
            : this.steps({ ...one, children: rest });
      cases.push({
        range: this.range(one),
        values: isRest ? [] : waiting,
        body: body.filter((step) => step.s !== 'stop'),
      });
      waiting = [];
    }
    return {
      range: this.range(node),
      gap: false,
      s: 'switch',
      on: on ? this.say(on) : { t: 'other', code: '' },
      cases,
    };
  }
  /** `Tea tea` in `case Tea tea ->` */
  private pattern(node: CodeNode): Say {
    let at = node;
    while (/pattern$/.test(at.type) && at.children[0]) at = at.children[0];
    return at.type === 'type_identifier' ? { t: 'name', name: this.text(at) } : this.say(at);
  }

  /** The value of a whole statement, where `getTeas()` is something that's done. */
  private value(node: CodeNode): Say {
    if (node.type !== 'method_invocation') return this.say(node);
    const object = field(node, 'object');
    const name = this.text(field(node, 'name'));
    const args = (field(node, 'arguments')?.children ?? []).filter((child) => child.type !== 'comment');
    const known = this.library(object, name, args);
    if (known) return known;
    if (SILENT.test(name) && object?.type === 'method_invocation') return this.value(object);
    if (SILENT.test(name) && object) return this.say(node);
    const isAbove = node.children.some((child) => child.type === 'super');
    if (isAbove && object?.type !== 'method_invocation') {
      return { t: 'call', fn: { t: 'name', name: 'super' }, args: [] };
    }
    return {
      t: 'call',
      fn: object ? { t: 'member', of: this.say(object), name } : { t: 'name', name },
      args: args.map((child) => this.say(child)),
    };
  }

  /** Calls whose name says little, or something else than what they do. */
  private library(object: CodeNode | undefined, name: string, args: CodeNode[]): Say | undefined {
    const said = (phrase: string): Say => ({ t: 'phrase', words: phrase });
    const of = this.text(object);
    const [first, second] = args;
    if (/^System\.(out|err)$/.test(of) && /^print/.test(name)) return said('Print a message');
    if (name === 'printStackTrace') return said('Print the error');
    if (LOGS.test(of.split('.').pop() ?? '')) {
      if (/^(e|error|severe|wtf|fatal)$/.test(name)) return said('Log an error');
      if (/^(w|warn|warning)$/.test(name)) return said('Log a warning');
      if (/^(d|i|v|debug|info|trace|log|fine|finer|finest|config)$/.test(name)) return said('Log a message');
    }
    if (of === 'Objects' && name === 'equals' && first && second) return this.same(first, second);
    if (/^(equals|equalsIgnoreCase|contentEquals)$/.test(name) && object && first)
      return this.same(object, first);
    if (of === 'String' && name === 'format') return { t: 'other', code: '' };
    if (of === 'Thread' && name === 'sleep' && first) {
      const long = thing(this.say(first));
      return said(long ? `Wait ${long} ms` : 'Wait a moment');
    }
    if (of === 'Collections' && name === 'sort' && first)
      return said(`Sort ${thing(this.say(first)) || 'it'}`);
    if (/^(List|Set|Arrays)$/.test(of) && /^(of|asList)$/.test(name)) {
      return { t: 'list', items: args.map((arg) => this.say(arg)) };
    }
    if (/^(size|length)$/.test(name) && object && args.length === 0) {
      return { t: 'member', of: this.say(object), name: 'length' };
    }
    if (/[lL]ock$/.test(of) && args.length === 0 && /^(lock|unlock)$/.test(name)) {
      return said(name === 'lock' ? 'Wait for its turn' : 'Let others have their turn');
    }
    // `teas.add(0, tea)`
    if (name === 'add' && object && args.length === 2 && second) {
      const list: Say = { t: 'member', of: this.say(object), name };
      return { t: 'call', fn: list, args: [this.say(second)] };
    }
    if (/^(assertNotNull|checkNotNull|requireNonNull|notNull)$/.test(name) && first) return this.say(first);
    if (/^(assertCondition|checkArgument|checkState|assertTrue|isTrue)$/.test(name) && first) {
      return said(`Make sure that ${condition(this.say(first))}`);
    }
    return undefined;
  }
  private same(a: CodeNode, b: CodeNode): Say {
    // `"tea".equals(name)` asks about the name.
    const [left, right] = a.type === 'string_literal' ? [b, a] : [a, b];
    return { t: 'pair', op: '==', a: this.say(left), b: this.say(right) };
  }

  override say(node: CodeNode): Say {
    const { children } = node;
    const at = (name: string): Say => {
      const found = field(node, name);
      return found ? this.say(found) : { t: 'other', code: '' };
    };
    switch (node.type) {
      case 'identifier':
        return { t: 'name', name: plainName(this.text(node)) };
      case 'type_identifier':
        return { t: 'name', name: this.text(node) };
      case 'this':
        return { t: 'name', name: 'this' };
      case 'super':
        return { t: 'name', name: 'this' };
      case 'null_literal':
        return NOTHING;
      case 'true':
      case 'false':
        return { t: 'word', value: node.type };
      case 'decimal_integer_literal':
      case 'hex_integer_literal':
      case 'decimal_floating_point_literal':
        return { t: 'number', value: this.text(node).replace(/[lLfFdD]$/, '') };
      case 'string_literal':
        return { t: 'text', value: this.text(node).replace(/^"""\s*|\s*"""$|^"|"$/g, '') };
      case 'character_literal':
        return { t: 'text', value: this.text(node).slice(1, -1) };
      case 'parenthesized_expression': {
        const inner = children.find((child) => child.type !== 'comment');
        return inner ? this.say(inner) : this.other(node);
      }
      case 'cast_expression':
        return at('value');
      case 'field_access':
        return { t: 'member', of: at('object'), name: plainName(this.text(field(node, 'field'))) };
      case 'array_access':
        return { t: 'index', of: at('array'), at: at('index') };
      case 'method_invocation': {
        const object = field(node, 'object');
        const name = this.text(field(node, 'name'));
        const args = (field(node, 'arguments')?.children ?? []).filter((child) => child.type !== 'comment');
        const known = this.library(object, name, args);
        if (known) return known;
        // `tea.getName()` is the name of the tea.
        const gets = /^get([A-Z]\w*)$/.exec(name)?.[1];
        if (gets && args.length === 0) {
          return {
            t: 'member',
            of: object ? this.say(object) : { t: 'name', name: 'this' },
            name: lowered(gets),
          };
        }
        if (
          /^(of|ofNullable|requireNonNull|valueOf|copyOf|unmodifiableList)$/.test(name) &&
          args.length === 1 &&
          args[0]
        )
          return this.say(args[0]);
        if (SILENT.test(name) && object) return this.say(object);
        return this.value(node);
      }
      case 'object_creation_expression': {
        const type = this.text(field(node, 'type')).replace(/<[\s\S]*$/, '');
        const list = node.children.find((child) => child.type === 'argument_list')?.children ?? [];
        const args = list.filter((child) => child.type !== 'comment').map((child) => this.say(child));
        if (args.length === 0 && /(List|Set|Queue|Deque|Stack|Vector)$/.test(type))
          return { t: 'list', items: [] };
        if (args.length === 0 && /Map$|Hashtable$/.test(type)) return { t: 'object', keys: [] };
        const own = node.children.find((child) => child.type === 'class_body');
        const methods = own?.children.filter((child) => child.type === 'method_declaration') ?? [];
        // A class with one method is a function in a coat.
        if (methods.length === 1 && methods[0]) {
          const body = this.body(field(methods[0], 'body'));
          return { t: 'function', params: this.params(methods[0]), body, range: this.range(node) };
        }
        return { t: 'call', fn: { t: 'name', name: type.split('.').pop() ?? type }, args, made: true };
      }
      case 'array_creation_expression':
      case 'array_initializer':
        return { t: 'list', items: [] };
      case 'instanceof_expression': {
        const right = field(node, 'right') ?? node.children.find((child) => /pattern$/.test(child.type));
        const name =
          this.text(right)
            .replace(/<[\s\S]*$/, '')
            .split(/[\s(]/)[0] ?? '';
        return { t: 'type', of: at('left'), name: name.split('.').pop() ?? name };
      }
      case 'ternary_expression':
        return { t: 'choice', when: at('condition'), yes: at('consequence'), no: at('alternative') };
      case 'unary_expression': {
        const text = this.text(node);
        if (text.startsWith('!')) return { t: 'not', of: at('operand') };
        return /^-[\d.]+[lLfFdD]?$/.test(text)
          ? { t: 'number', value: text.replace(/[lLfFdD]$/, '') }
          : this.other(node);
      }
      case 'binary_expression': {
        const left = field(node, 'left');
        const right = field(node, 'right');
        if (!left || !right) return this.other(node);
        const op = this.tree.text
          .slice(left.end, right.start)
          .replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')
          .trim();
        return { t: 'pair', op, a: this.say(left), b: this.say(right) };
      }
      case 'assignment_expression':
        return at('left');
      case 'lambda_expression': {
        const list = field(node, 'parameters');
        const body = field(node, 'body');
        const params =
          list?.type === 'formal_parameters'
            ? this.params(node)
            : list?.type === 'identifier'
              ? [this.text(list)]
              : (list?.children ?? []).map((child) => this.text(child));
        const steps: Step[] = !body
          ? []
          : body.type === 'block'
            ? this.steps(body)
            : [{ s: 'return', what: this.value(body), range: this.range(body), gap: false, brief: true }];
        return { t: 'function', params, body: steps, range: this.range(node) };
      }
      case 'method_reference':
        return { t: 'name', name: this.text(children[children.length - 1]) };
      case 'switch_expression':
        return { t: 'other', code: '' };
      default:
        return this.other(node);
    }
  }
}

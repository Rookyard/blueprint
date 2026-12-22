/** Reads Python into the same steps as `script.ts`. */
import type { Range } from '../../../shared';
import { field, type PyNode, type PyTree, pyBare } from '../python/tree';
import { firstSentence } from '../text';
import type { Plain, Say, Step } from './model';

export class PythonSteps {
  constructor(private tree: PyTree) {}

  range(node: PyNode): Range {
    return this.tree.lines.range(node.start, node.end);
  }
  private text(node: PyNode | undefined) {
    return node ? this.tree.text.slice(node.start, node.end) : '';
  }

  /** What a function takes, without `self` and `cls`. */
  params(fn: PyNode, isMethod: boolean): string[] {
    const names = (field(fn, 'parameters')?.children ?? []).flatMap((child) => {
      if (/^(comment|keyword_separator|positional_separator)$/.test(child.type)) return [];
      const at = field(child, 'name') ?? (child.type === 'typed_parameter' ? child.children[0] : child);
      return this.text(at).replace(/^\*+/, '');
    });
    return isMethod && /^(self|cls)$/.test(names[0] ?? '') ? names.slice(1) : names;
  }

  steps(block: PyNode | undefined): Step[] {
    if (!block) return [];
    const found: Step[] = [];
    let comments: PyNode[] = [];
    let end = block.start;
    for (const node of block.children) {
      if (node.type === 'comment') {
        // One at the end of a line belongs to that line.
        const isOwn =
          this.tree.text.slice(this.tree.text.lastIndexOf('\n', node.start) + 1, node.start).trim() === '';
        if (isOwn) comments.push(node);
        continue;
      }
      const from = comments[0]?.start ?? node.start;
      const gap = /\n[ \t]*\r?\n/.test(this.tree.text.slice(end, from)) || comments.length > 0;
      const said = comments.map((c) => this.text(c).replace(/^#+:?\s?/, '')).join('\n');
      const isProse =
        /[a-z]{2}/i.test(said) &&
        !/^(type:|noqa|pylint|todo|fixme|[-=#*]{3})/i.test(said) &&
        !/[=(:]\s*$/.test(said);
      const steps = this.step(node);
      const [first] = steps;
      if (first) {
        first.gap = gap;
        if (isProse) first.comment = firstSentence(said);
      }
      found.push(...steps);
      comments = [];
      end = node.end;
    }
    return found;
  }

  private step(node: PyNode): Step[] {
    const base = { range: this.range(node), gap: false };
    switch (node.type) {
      case 'expression_statement': {
        const [only] = node.children;
        if (!only) return [];
        if (only.type === 'assignment') return [{ ...base, ...this.assignment(only) }];
        if (only.type === 'augmented_assignment') {
          const target = field(only, 'left');
          const value = field(only, 'right');
          const op =
            this.text(field(only, 'operator')) || (this.text(only).match(/[-+*/%|&^@]+=/)?.[0] ?? '+=');
          if (target && value)
            return [{ ...base, s: 'set', target: this.say(target), op, value: this.say(value) }];
        }
        if (only.type === 'string') return [];
        if (only.type === 'yield') {
          const value = only.children[0];
          return [
            {
              ...base,
              s: 'do',
              what: { t: 'call', fn: { t: 'name', name: 'handOver' }, args: value ? [this.say(value)] : [] },
            },
          ];
        }
        return [{ ...base, s: 'do', what: this.say(only) }];
      }
      case 'if_statement': {
        const yes = field(node, 'consequence');
        const others = node.children.filter((child) => child.field === 'alternative');
        const chain = (at: number): { no: Step[]; noRange?: Range } => {
          const next = others[at];
          if (!next) return { no: [] };
          if (next.type === 'elif_clause') {
            const body = field(next, 'consequence');
            const rest = chain(at + 1);
            return {
              no: [
                {
                  s: 'if',
                  gap: false,
                  inline: true,
                  range: this.range(next),
                  cond: this.sayField(next, 'condition'),
                  yes: this.steps(body),
                  yesRange: this.range(body ?? next),
                  ...rest,
                },
              ],
              noRange: this.range(next),
            };
          }
          const body = field(next, 'body');
          return { no: this.steps(body), noRange: this.range(body ?? next) };
        };
        return [
          {
            ...base,
            s: 'if',
            cond: this.sayField(node, 'condition'),
            yes: this.steps(yes),
            yesRange: this.range(yes ?? node),
            ...chain(0),
          },
        ];
      }
      case 'for_statement': {
        const left = field(node, 'left');
        const names = left ? this.names(left) : [];
        return [
          {
            ...base,
            s: 'each',
            names,
            of: this.sayField(node, 'right'),
            body: this.steps(field(node, 'body')),
          },
        ];
      }
      case 'while_statement':
        return [
          {
            ...base,
            s: 'while',
            cond: this.sayField(node, 'condition'),
            body: this.steps(field(node, 'body')),
          },
        ];
      case 'try_statement': {
        const caught = node.children.find((child) => /^except/.test(child.type));
        const last = node.children.find((child) => child.type === 'finally_clause');
        const blockOf = (at: PyNode) => at.children.find((child) => child.type === 'block');
        return [
          {
            ...base,
            s: 'try',
            body: this.steps(field(node, 'body')),
            caught: caught && { range: this.range(caught), body: this.steps(blockOf(caught)) },
            last: last && { range: this.range(last), body: this.steps(blockOf(last)) },
          },
        ];
      }
      case 'with_statement': {
        const items = node.children.find((child) => child.type === 'with_clause')?.children ?? [];
        const [item] = items;
        const value = field(item, 'value');
        const isNamed = value?.type === 'as_pattern';
        const what = isNamed ? value.children[0] : value;
        const alias = isNamed ? field(value, 'alias') : undefined;
        return [
          {
            ...base,
            s: 'with',
            what: what ? this.say(what) : { t: 'other', code: '' },
            names: alias ? this.names(alias) : [],
            body: this.steps(field(node, 'body')),
          },
        ];
      }
      case 'match_statement': {
        const cases = (field(node, 'body')?.children ?? []).filter((child) => child.type === 'case_clause');
        return [
          {
            ...base,
            s: 'switch',
            on: this.sayField(node, 'subject'),
            cases: cases.map((one) => {
              const patterns = one.children.filter((child) => child.type === 'case_pattern');
              const isRest = patterns.length === 1 && this.text(patterns[0]) === '_';
              return {
                range: this.range(one),
                values: isRest ? [] : patterns.map((p) => this.say(p.children[0] ?? p)),
                body: this.steps(field(one, 'consequence')),
              };
            }),
          },
        ];
      }
      case 'return_statement': {
        const value = node.children.find((child) => child.type !== 'comment');
        return [{ ...base, s: 'return', what: value && this.say(value) }];
      }
      case 'raise_statement': {
        const [value] = node.children;
        return [{ ...base, s: 'throw', what: value && this.say(value) }];
      }
      case 'break_statement':
        return [{ ...base, s: 'stop', next: false }];
      case 'continue_statement':
        return [{ ...base, s: 'stop', next: true }];
      case 'delete_statement': {
        const [value] = node.children;
        return value ? [{ ...base, s: 'delete', what: this.say(value) }] : [];
      }
      case 'decorated_definition': {
        const inner = field(node, 'definition');
        return inner ? this.step(inner).map((step) => ({ ...step, range: base.range })) : [];
      }
      case 'function_definition': {
        const body = field(node, 'body');
        return [
          {
            ...base,
            s: 'function',
            name: this.text(field(node, 'name')),
            params: this.params(node, false),
            body: this.steps(body),
            doc: this.documentation(body),
          },
        ];
      }
      case 'assert_statement': {
        const [value] = node.children;
        if (!value) return [];
        return [
          {
            ...base,
            s: 'if',
            cond: { t: 'not', of: this.say(value) },
            yes: [{ ...base, s: 'throw' }],
            no: [],
            yesRange: base.range,
          },
        ];
      }
      default:
        return [];
    }
  }
  documentation(body: PyNode | undefined): string | undefined {
    const first = body?.children.find((child) => child.type !== 'comment')?.children[0];
    if (first?.type !== 'string') return undefined;
    return firstSentence(this.text(first).replace(/^[a-zA-Z]*("""|'''|"|')|("""|'''|"|')$/g, ''));
  }

  private assignment(node: PyNode): Plain<Extract<Step, { s: 'make' | 'set' }>> {
    const left = field(node, 'left');
    const right = field(node, 'right');
    const value = right && this.say(right);
    if (left && (left.type === 'attribute' || left.type === 'subscript')) {
      return { s: 'set', target: this.say(left), op: '=', value: value ?? { t: 'word', value: 'nothing' } };
    }
    return { s: 'make', names: left ? this.names(left) : [], from: value, taken: false };
  }
  names(node: PyNode): string[] {
    if (node.type === 'identifier') return [this.text(node)];
    return node.children.flatMap((child) => this.names(child));
  }
  private sayField(node: PyNode, name: string): Say {
    const found = field(node, name);
    return found ? this.say(found) : { t: 'other', code: '' };
  }

  say(input: PyNode): Say {
    const node = pyBare(input);
    const { children } = node;
    switch (node.type) {
      case 'identifier':
        return { t: 'name', name: this.text(node) };
      case 'none':
        return { t: 'word', value: 'nothing' };
      case 'true':
      case 'false':
        return { t: 'word', value: node.type };
      case 'integer':
      case 'float':
        return { t: 'number', value: this.text(node) };
      case 'unary_operator': {
        const text = this.text(node);
        return /^-[\d.]+$/.test(text) ? { t: 'number', value: text } : this.other(node);
      }
      case 'string': {
        const code = children.filter((child) => child.type === 'interpolation');
        if (code.length > 0) {
          const pieces: Array<Say | string> = [];
          for (const child of children) {
            if (child.type === 'string_content') pieces.push(this.text(child));
            else if (child.type === 'interpolation') {
              pieces.push(child.children[0] ? this.say(child.children[0]) : this.other(child));
            }
          }
          return { t: 'template', pieces };
        }
        return { t: 'text', value: this.text(node).replace(/^[a-zA-Z]*("""|'''|"|')|("""|'''|"|')$/g, '') };
      }
      case 'attribute':
        return { t: 'member', of: this.sayField(node, 'object'), name: this.text(field(node, 'attribute')) };
      case 'subscript': {
        const [, at] = children;
        return at ? { t: 'index', of: this.sayField(node, 'value'), at: this.say(at) } : this.other(node);
      }
      case 'call': {
        const fn = this.sayField(node, 'function');
        const list = field(node, 'arguments');
        const args =
          list?.type === 'generator_expression'
            ? [this.say(list)]
            : (list?.children ?? []).flatMap((child) =>
                child.type === 'comment'
                  ? []
                  : [this.say(child.type === 'keyword_argument' ? (field(child, 'value') ?? child) : child)],
              );
        const name = fn.t === 'name' ? fn.name : '';
        return { t: 'call', fn, args, made: /^[A-Z][a-z]/.test(name) || undefined };
      }
      case 'not_operator':
        return { t: 'not', of: this.sayField(node, 'argument') };
      case 'boolean_operator': {
        const [a, b] = children;
        const op = /\bor\b/.test(this.tree.text.slice(a?.end ?? 0, b?.start ?? 0)) ? '||' : '&&';
        return a && b ? { t: 'pair', op, a: this.say(a), b: this.say(b) } : this.other(node);
      }
      case 'comparison_operator': {
        const [a, b, c] = children;
        if (!a || !b || c) return this.other(node);
        const op = this.tree.text.slice(a.end, b.start).trim().replace(/\s+/g, ' ');
        const pair = (name: string): Say => ({ t: 'pair', op: name, a: this.say(a), b: this.say(b) });
        if (op === 'not in') return { t: 'not', of: pair('in') };
        if (op === 'is not') return pair('!=');
        return pair(op === 'is' ? '==' : op);
      }
      case 'binary_operator': {
        const [a, b] = children;
        const op = a && b ? this.tree.text.slice(a.end, b.start).trim() : '';
        return a && b ? { t: 'pair', op, a: this.say(a), b: this.say(b) } : this.other(node);
      }
      case 'conditional_expression': {
        const [yes, when, no] = children;
        if (!yes || !when || !no) return this.other(node);
        return { t: 'choice', when: this.say(when), yes: this.say(yes), no: this.say(no) };
      }
      case 'list':
      case 'tuple':
      case 'set':
      case 'expression_list':
        return { t: 'list', items: children.filter((c) => c.type !== 'comment').map((c) => this.say(c)) };
      case 'dictionary':
        return {
          t: 'object',
          keys: children.flatMap((child) => {
            const key = field(child, 'key');
            return key ? this.text(key).replace(/^['"]|['"]$/g, '') : [];
          }),
        };
      case 'list_comprehension':
      case 'set_comprehension':
      case 'dictionary_comprehension':
      case 'generator_expression': {
        const loop = children.find((child) => child.type === 'for_in_clause');
        const test = children.find((child) => child.type === 'if_clause')?.children[0];
        const left = field(loop, 'left');
        return {
          t: 'each',
          of: loop ? this.sayField(loop, 'right') : { t: 'other', code: '' },
          names: left ? this.names(left) : [],
          body: this.sayField(node, 'body'),
          when: test && this.say(test),
        };
      }
      case 'lambda': {
        const body = field(node, 'body');
        const range = this.range(node);
        return {
          t: 'function',
          params: (field(node, 'parameters')?.children ?? []).map((child) => this.text(child)),
          body: body ? [{ s: 'return', what: this.say(body), range: this.range(body), gap: false }] : [],
          range,
        };
      }
      case 'named_expression':
        return this.sayField(node, 'value');
      case 'list_splat':
      case 'dictionary_splat':
        return children[0] ? this.say(children[0]) : this.other(node);
      default:
        return this.other(node);
    }
  }
  private other(node: PyNode): Say {
    return { t: 'other', code: this.text(node).replace(/\s+/g, ' ') };
  }
}

/**
 * Statements of a language that's described in a `Spec`, as the same steps as everything else in
 * `parts/`. Most grammars call the same things by nearly the same names, so those are known here, and
 * `Spec.steps` says what's different.
 */
import type { Say, Step } from '../parts/model';
import { TreeSteps } from '../parts/tree';
import { type CodeNode, type CodeTree, field } from '../tree';
import { lastName } from './read';
import type { StepSpec } from './spec';

export const NOTHING: Say = { t: 'word', value: 'nothing' };
const TRUE: Say = { t: 'word', value: 'true' };
const EMPTY: Say = { t: 'other', code: '' };
/** `(a)` around a condition says nothing. */
const AROUND = /^(parenthesized_\w+|condition_clause|condition|expression|primary_expression)$/;
const SAME =
  /^(await|reference|try|cast|pointer|unsafe|clone|non_null|spread|named_argument|argument|value_argument|splat)_?(expression|argument)?$/;

/** `teaCount`, whether it's written `tea_count`, `TeaCount` or `TEA_COUNT`. Verbs are told by small letters. */
export const plainName = (name: string) =>
  /^\p{Lu}[\p{Lu}\p{N}_]+$/u.test(name) ? name : name.replace(/^\p{Lu}(?=\p{Ll})/u, (a) => a.toLowerCase());

export class CommonSteps extends TreeSteps {
  constructor(
    tree: CodeTree,
    readonly spec: StepSpec = {},
  ) {
    super(tree);
  }
  /** What `Self` stands for. */
  selfName = '';
  code(node: CodeNode | undefined): string {
    return this.text(node);
  }
  /** The text of the file. */
  get whole(): string {
    return this.tree.text;
  }
  /** What stands between the two sides: `+=`. */
  signOf(node: CodeNode, left: CodeNode, right: CodeNode): string {
    return (
      this.text(field(node, 'operator')) ||
      this.tree.text
        .slice(left.end, right.start)
        .replace(/\/\/.*|\/\*.*?\*\//g, '')
        .replace(/[()\s]/g, '')
    );
  }
  base(node: CodeNode) {
    return { range: this.range(node), gap: false };
  }
  does(node: CodeNode, what: Say = this.say(node)): Step[] {
    return [{ ...this.base(node), s: 'do', what }];
  }

  /** The statements in a block, or the only one where there are no brackets. */
  body(node: CodeNode | undefined, isFunction = false): Step[] {
    if (!node) return [];
    const [only] = node.children.filter((child) => child.type !== 'comment');
    const isList = /block|body|compound|statements|statement_list|suite|declaration_list|^program$/.test(
      node.type,
    );
    if (only && isList && node.children.length === 1 && /^(statements|statement_list|block)$/.test(only.type))
      return this.body(only, isFunction);
    const steps = isList ? this.steps(node) : this.own(node);
    if (!isFunction || !this.spec.givesLast) return steps;
    const last = isList ? node.children.filter((child) => child.type !== 'comment').pop() : node;
    return last ? this.given(steps, last) : steps;
  }
  /** In Rust and its like the last line is what a function gives back, without a word for it. */
  private given(steps: Step[], last: CodeNode): Step[] {
    const step = steps[steps.length - 1];
    if (step?.s !== 'do' || /statement|declaration/.test(last.type)) return steps;
    if (this.spec.isQuiet?.(last, this)) return steps.slice(0, -1);
    if (this.spec.givesNothing?.(last, this)) return steps;
    const { range, gap, comment, what } = step;
    return [...steps.slice(0, -1), { s: 'return', what, range, gap, comment, brief: true }];
  }

  protected override step(node: CodeNode): Step[] {
    return this.own(node);
  }
  own(node: CodeNode): Step[] {
    const special = this.spec.step?.(node, this);
    if (special) return special;
    const base = this.base(node);
    const { type } = node;
    const at = (...names: string[]) => names.map((name) => field(node, name)).find((found) => found);
    const inner = node.children.find((child) => child.type !== 'comment');

    if (/^(expression_statement|statement|simple_statement|local_declaration_statement)$/.test(type))
      return inner ? this.own(inner) : [];
    if (/^(empty_statement|comment)$/.test(type) || type.endsWith('_directive')) return [];
    if (/^(if|unless)(_statement|_expression|_modifier)?$/.test(type)) return this.choice(node);
    if (/^(while|until|do|do_while|repeat)(_statement|_expression|_loop)?$/.test(type)) {
      const cond = at('condition');
      const body = this.body(at('body') ?? node.children.find((child) => child !== cond));
      return [{ ...base, s: 'while', cond: cond ? this.condition(cond) : TRUE, body }];
    }
    if (/^(loop_expression|loop_statement)$/.test(type))
      return [{ ...base, s: 'while', cond: TRUE, body: this.body(at('body')) }];
    if (/^(for|foreach|for_in|for_each|for_range|enhanced_for)(_statement|_expression|_loop)?$/.test(type))
      return [this.loop(node)];
    if (
      /^(switch|match|when|case)(_statement|_expression)?$/.test(type) &&
      at('body', 'value', 'condition', 'subject')
    ) {
      return [this.switch(node)];
    }
    if (/^return(_statement|_expression)?$/.test(type))
      return [{ ...base, s: 'return', what: inner && this.say(inner) }];
    if (/^(throw|raise)(_statement|_expression)?$/.test(type))
      return [{ ...base, s: 'throw', what: inner && this.say(inner) }];
    if (/^break(_statement|_expression)?$/.test(type)) return [{ ...base, s: 'stop', next: false }];
    if (/^(continue|next)(_statement|_expression)?$/.test(type)) return [{ ...base, s: 'stop', next: true }];
    if (/^try(_statement|_block|_expression)?$/.test(type) && at('body')) return [this.attempt(node)];
    if (
      /^(assignment_expression|assignment|assignment_statement|compound_assignment_expr|augmented_assignment(_expression)?)$/.test(
        type,
      )
    ) {
      const left = at('left', 'name');
      const right = at('right', 'value');
      if (!left || !right) return [];
      return [
        {
          ...base,
          s: 'set',
          target: this.say(left),
          op: this.signOf(node, left, right),
          value: this.say(right),
        },
      ];
    }
    if (/^(update_expression|postfix_unary_expression|prefix_unary_expression)$/.test(type) && inner) {
      const text = this.text(node);
      if (/\+\+|--/.test(text)) {
        const op = text.includes('++') ? '+=' : '-=';
        return [{ ...base, s: 'set', target: this.say(inner), op, value: { t: 'number', value: '1' } }];
      }
    }
    if (/^((compound_)?statement(s|_list|_block)?|block)$/.test(type)) return this.body(node);
    if (/^(labeled_statement)$/.test(type)) {
      const last = node.children[node.children.length - 1];
      return last ? this.own(last) : [];
    }
    if (/(declaration|definition|_item)$/.test(type)) return [];
    return this.does(node);
  }

  condition(node: CodeNode): Say {
    const inner = node.children.filter((child) => child.type !== 'comment');
    return AROUND.test(node.type) && inner.length === 1 && inner[0]
      ? this.condition(inner[0])
      : this.say(node);
  }
  choice(node: CodeNode): Step[] {
    const cond = field(node, 'condition');
    const yes = field(node, 'consequence') ?? field(node, 'body') ?? field(node, 'then');
    let other = field(node, 'alternative') ?? field(node, 'else');
    if (other && /^(else|else_clause|else_block|else_statement)$/.test(other.type)) {
      const inside = other.children.filter((child) => child.type !== 'comment');
      if (inside.length === 1) other = inside[0];
    }
    const isIf = other && /^(if|elsif|elif|else_if)/.test(other.type);
    const no = other ? (isIf ? this.choice(other) : this.body(other)) : [];
    if (isIf && no.length === 1 && no[0]?.s === 'if') no[0].inline = true;
    const said = cond ? this.condition(cond) : TRUE;
    return [
      {
        ...this.base(node),
        s: 'if',
        cond: node.type.startsWith('unless') ? { t: 'not', of: said } : said,
        yes: this.body(yes),
        yesRange: this.range(yes ?? node),
        no,
        noRange: other && this.range(other),
      },
    ];
  }
  /** Names a pattern makes: `(i, tea)` makes two. */
  namesIn(node: CodeNode | undefined): string[] {
    if (!node) return [];
    if (node.children.length === 0)
      return /identifier|name|variable|word/.test(node.type) && !/type_identifier/.test(node.type)
        ? [this.text(node)].filter((name) => name !== '_')
        : [];
    return node.children.filter((child) => child.field !== 'type').flatMap((child) => this.namesIn(child));
  }
  loop(node: CodeNode): Step {
    const base = this.base(node);
    const body = this.body(field(node, 'body'));
    const left = field(node, 'pattern') ?? field(node, 'left') ?? field(node, 'name');
    const right = field(node, 'right') ?? field(node, 'value') ?? field(node, 'collection');
    if (left && right) {
      const names = this.namesIn(left);
      // The place in the list says nothing next to the thing itself.
      const told = names.length > 1 ? names.filter((name) => !/^(i|j|k|n|idx|index)$/.test(name)) : names;
      return { ...base, s: 'each', names: told, of: this.say(right), body };
    }
    // `for (i = 0; i < 10; i++)`
    const start = field(node, 'initializer') ?? field(node, 'init');
    const cond = field(node, 'condition');
    const set =
      start &&
      (field(start, 'left')
        ? start
        : (field(start, 'declarator') ?? start.children.find((c) => field(c, 'value'))));
    const name = set && (field(set, 'left') ?? field(set, 'declarator') ?? field(set, 'name'));
    const from = set && (field(set, 'right') ?? field(set, 'value'));
    const isSame = cond && name && this.text(field(cond, 'left')) === this.text(name);
    const to = isSame ? field(cond, 'right') : undefined;
    if (name && from && to && !/^(NULL|0|null)$/.test(this.text(to)))
      return { ...base, s: 'count', name: this.text(name), from: this.say(from), to: this.say(to), body };
    return { ...base, s: 'while', cond: cond ? this.condition(cond) : TRUE, body };
  }
  /** Cases are whatever in there has a body or values. */
  switch(node: CodeNode): Step {
    const on = field(node, 'value') ?? field(node, 'condition') ?? field(node, 'subject');
    const list = field(node, 'body') ?? node;
    const cases = list.children.filter((child) => /case|_arm$|when|_entry$|_section$/.test(child.type));
    const read = cases.map((one) => {
      const value = field(one, 'pattern') ?? field(one, 'value');
      const body = field(one, 'body') ?? (field(one, 'pattern') ? field(one, 'value') : undefined);
      const rest = one.children.filter((child) => child !== value);
      const steps = body ? this.body(body) : this.steps({ ...one, children: rest });
      return {
        range: this.range(one),
        values: value && !/^(_|else|default)$/.test(this.text(value).trim()) ? this.valuesOf(value) : [],
        body: steps.filter((step) => step.s !== 'stop' || step.next),
      };
    });
    // `case 1: case 2: go()` is one case with two values.
    const joined: typeof read = [];
    let waiting: Say[] = [];
    for (const one of read) {
      if (one.body.length === 0 && one !== read[read.length - 1]) {
        waiting.push(...one.values);
        continue;
      }
      joined.push({ ...one, values: one.values.length > 0 ? [...waiting, ...one.values] : [] });
      waiting = [];
    }
    return { ...this.base(node), s: 'switch', on: on ? this.condition(on) : EMPTY, cases: joined };
  }
  /** A `switch` that gives a value: what stands for each case is what comes back. */
  answers(node: CodeNode): Step {
    const made = this.switch(node);
    if (made.s !== 'switch') return made;
    const cases = made.cases.map((one) => ({
      ...one,
      body: one.body.map((step): Step => (step.s === 'do' ? { ...step, s: 'return', brief: true } : step)),
    }));
    return { ...made, cases };
  }
  protected valuesOf(node: CodeNode): Say[] {
    if (
      /or_pattern|pattern_list|expression_list/.test(node.type) ||
      (/_pattern$/.test(node.type) &&
        node.children.length === 1 &&
        node.children[0] &&
        /or_pattern/.test(node.children[0].type))
    )
      return node.children.flatMap((child) => this.valuesOf(child));
    return [this.say(node)];
  }
  attempt(node: CodeNode): Step {
    const caught = node.children.find((child) => /catch|rescue|except/.test(child.type));
    const last = node.children.find((child) => /finally|ensure/.test(child.type));
    const inside = (at: CodeNode) =>
      field(at, 'body') ?? at.children.find((child) => /block|body|compound/.test(child.type)) ?? at;
    return {
      ...this.base(node),
      s: 'try',
      body: this.body(field(node, 'body')),
      ...(caught ? { caught: { range: this.range(caught), body: this.body(inside(caught)) } } : {}),
      ...(last ? { last: { range: this.range(last), body: this.body(inside(last)) } } : {}),
    };
  }

  override say(node: CodeNode): Say {
    const special = this.spec.say?.(node, this);
    if (special) return special;
    const { type } = node;
    const children = node.children.filter((child) => child.type !== 'comment');
    const [first] = children;
    const at = (...names: string[]) => names.map((name) => field(node, name)).find((found) => found);
    const text = this.text(node);

    if (
      /^(null|nil|none|nullptr|null_literal|nothing|undefined)$/i.test(type) ||
      /^(NULL|nullptr|nil|null|None)$/.test(text)
    )
      return NOTHING;
    if (/^(true|false)$/.test(text)) return { t: 'word', value: text as 'true' | 'false' };
    if (/^(YES|NO|TRUE|FALSE)$/.test(text))
      return { t: 'word', value: /^(YES|TRUE)$/.test(text) ? 'true' : 'false' };
    if (/number|integer|float|int_literal|real_literal/.test(type) && children.length === 0)
      return { t: 'number', value: text };
    if (/string|char_literal|character_literal|heredoc/.test(type)) return this.words(node);
    if (
      /(identifier|^name|^self|^this|^variable_name|^word|^constant|^simple_name)$/.test(type) &&
      children.length === 0
    )
      return { t: 'name', name: text === 'self' ? 'this' : plainName(text.replace(/^[$@]+/, '')) };
    if (children.length === 1 && first && (AROUND.test(type) || SAME.test(type))) return this.say(first);
    if (/^(scoped|qualified)_/.test(type)) return this.say(lastName(node));

    const fn = at('function', 'method', 'macro', 'callee');
    const args = at('arguments', 'argument_list');
    if (fn && /call|invocation/.test(type)) {
      const list = (args?.children ?? children.filter((child) => child !== fn)).filter(
        (child) => child.type !== 'comment',
      );
      const known = this.spec.known?.(this.text(fn).replace(/\s+/g, ''), list, this);
      return known ?? { t: 'call', fn: this.say(fn), args: list.map((arg) => this.say(arg)) };
    }
    if (
      /(field|member|member_access|selector|attribute|navigation)(_expression|_access)?$/.test(type) ||
      type === 'field_access'
    ) {
      const of = at('object', 'operand', 'value', 'argument', 'expression', 'receiver') ?? first;
      const name = at('field', 'property', 'name', 'attribute', 'method') ?? children[children.length - 1];
      if (of && name && of !== name)
        return { t: 'member', of: this.say(of), name: plainName(this.text(name)) };
    }
    if (/^(subscript|index|element_access)(_expression)?$/.test(type)) {
      const [of, index] = [
        at('object', 'argument', 'operand', 'value') ?? first,
        at('index', 'subscript', 'indices') ?? children[1],
      ];
      if (of && index) return { t: 'index', of: this.say(of), at: this.say(index) };
      if (of) return this.say(of);
    }
    if (
      /^(binary|infix|logical|comparison|boolean|additive|multiplicative|equality|conjunction|disjunction|relational)(_expression|_operator|_operation)?$/.test(
        type,
      )
    ) {
      const left = at('left') ?? first;
      const right = at('right') ?? children[children.length - 1];
      if (left && right && left !== right) {
        const sign = this.signOf(node, left, right);
        const op = { and: '&&', or: '||', '~=': '!=' }[sign] ?? sign;
        return { t: 'pair', op, a: this.say(left), b: this.say(right) };
      }
    }
    if (/^(not|(prefix_)?unary|prefix)(_expression|_operator|_op_expression)?$/.test(type) && first) {
      const inner = at('operand', 'argument') ?? children[children.length - 1] ?? first;
      if (/^(!|not\b)/.test(text)) return { t: 'not', of: this.say(inner) };
      if (/^-[\d.]+$/.test(text)) return { t: 'number', value: text };
      if (/^[*&]/.test(text)) return this.say(inner);
    }
    if (/^(conditional|ternary|if)_?(expression)?$/.test(type)) {
      const [when, yes, no] = [at('condition'), at('consequence'), at('alternative')];
      const only = (block: CodeNode): Say => {
        const inside = block.children.filter((child) => child.type !== 'comment');
        return /block|clause|body/.test(block.type) && inside.length === 1 && inside[0]
          ? only(inside[0])
          : this.say(block);
      };
      if (when && yes && no) return { t: 'choice', when: this.condition(when), yes: only(yes), no: only(no) };
    }
    if (
      /^(array|list|tuple|vector|array_literal|list_literal|array_expression|tuple_expression|initializer_list|array_creation_expression)$/.test(
        type,
      )
    )
      return { t: 'list', items: children.map((child) => this.say(child)) };
    if (
      /^(new_expression|object_creation_expression|struct_expression|instance_expression|composite_literal)$/.test(
        type,
      )
    ) {
      const made = at('type', 'name', 'constructor') ?? first;
      if (made && this.selfName && /^(Self|self|static)$/.test(this.text(made)))
        return { t: 'call', fn: { t: 'name', name: this.selfName }, args: [], made: true };
      if (made)
        return {
          t: 'call',
          fn: this.say(lastName(made)),
          args: (args?.children ?? []).map((arg) => this.say(arg)),
          made: true,
        };
    }
    if (
      /^(lambda|closure|anonymous_function|function_literal|lambda_literal|arrow_function)(_expression|_function)?$/.test(
        type,
      )
    ) {
      const body = at('body') ?? children[children.length - 1];
      const names = at('parameters', 'declarator');
      return {
        t: 'function',
        params: this.namesIn(names),
        body: this.body(body, true),
        range: this.range(node),
      };
    }
    return this.other(node);
  }
  /** A text, with the values in it when there are some. */
  private words(node: CodeNode): Say {
    const text = this.text(node)
      .replace(/^[a-zA-Z@$]{0,3}#*("""|'''|["'`])/, '')
      .replace(/("""|'''|["'`])#*$/, '');
    const inner = node.children.filter((child) => /interpolation|substitution/.test(child.type));
    if (inner.length === 0) return { t: 'text', value: text };
    const pieces: Array<Say | string> = [];
    for (const child of node.children) {
      if (!inner.includes(child)) {
        if (/content|text|fragment/.test(child.type)) pieces.push(this.text(child));
        continue;
      }
      const only = child.children.filter((one) => !/^comment$|brace|_clause$|format/.test(one.type));
      pieces.push(only.length === 1 && only[0] ? this.say(only[0]) : EMPTY);
    }
    return { t: 'template', pieces };
  }
}

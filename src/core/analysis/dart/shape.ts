/**
 * The grammar for Dart leaves a lot lying side by side: `cart`, `.add`, `(tea)` for a call, a method's first
 * line and its body, a type and what's in its `<>`. Here they're put together the way other grammars do it.
 */
import { type CodeNode, type CodeTree, field } from '../tree';
import { endOfEnum } from './ready';

const make = (type: string, start: number, end: number, children: CodeNode[], name?: string): CodeNode => {
  const node: CodeNode = { type, start, end, children, field: name };
  for (const child of children) child.parent = node;
  return node;
};
const as = (node: CodeNode | undefined, name: string): CodeNode[] => {
  if (!node) return [];
  node.field = name;
  return [node];
};

const NOT_VALUES =
  /^(final_builtin|const_builtin|inferred_type|type_identifier|generic_type|void_type|function_type|record_type|type_arguments|type_parameters|label|comment|prefix_operator|catch_parameters|.*_operator|.*_selector|formal_parameter.*|switch_label|combinator|marker_annotation|annotation)$/;
const FOLLOWS =
  /^(selector|unconditional_assignable_selector|conditional_assignable_selector|argument_part|index_selector|cascade_section)$/;
const TWO =
  /^(additive|multiplicative|relational|equality|logical_and|logical_or|bitwise_and|bitwise_or|bitwise_xor|shift)_expression$/;
/** What stands around one thing and adds nothing. */
const LOOSE =
  /^(argument|assignable_expression|unary_expression|postfix_expression|function_expression_body)$/;

export function shape(tree: CodeTree) {
  const { text } = tree;
  const typesIn = (from: number, to: number): CodeNode[] => {
    const said = text.slice(from, to);
    if (!/^\s*<[^()]*>\s*$/.test(said)) return [];
    const names = [...said.matchAll(/[\w$]+(?:\.[\w$]+)*/g)].map(({ 0: name, index }) =>
      make('type_identifier', from + index, from + index + name.length, []),
    );
    return [make('type_arguments', from, to, names)];
  };

  /** `cart` and `.add` and `(tea)` become one. */
  const follow = (of: CodeNode, next: CodeNode): CodeNode => {
    const { field: was } = of;
    const done = (node: CodeNode) => {
      node.field = was;
      return node;
    };
    switch (next.type) {
      case 'selector': {
        const [inner] = next.children;
        // `tea!` is the tea, and `of<Cart>` without a call says nothing more.
        if (!inner || inner.type === 'type_arguments') return of;
        return follow(of, inner);
      }
      case 'unconditional_assignable_selector':
      case 'conditional_assignable_selector':
      case 'cascade_selector': {
        const [inner] = next.children;
        if (!inner) return of;
        if (inner.type === 'index_selector') return follow(of, inner);
        const parts = [...as(of, 'object'), ...as(inner, 'property')];
        return done(make('member_expression', of.start, next.end, parts));
      }
      case 'index_selector':
        return done(
          make('index_expression', of.start, next.end, [
            ...as(of, 'object'),
            ...as(next.children[0], 'index'),
          ]),
        );
      case 'argument_part': {
        const args = next.children.find((child) => child.type === 'arguments');
        const types = next.children.find((child) => child.type === 'type_arguments');
        if (!args) return of;
        const said = types ? [types] : typesIn(of.end, args.start);
        for (const one of said) one.field = 'type_arguments';
        const parts = [...as(of, 'function'), ...said, ...as(args, 'arguments')];
        const call = make('call_expression', of.start, next.end, parts);
        if (
          of.type === 'call_expression' &&
          of.children[0] &&
          text.slice(of.start, of.children[0].end) === 'switch'
        )
          return done(choice(of, args));
        return done(call);
      }
      case 'cascade_section': {
        const list = of.type === 'cascade_expression' ? of.children : as(of, 'object');
        return done(make('cascade_expression', of.start, next.end, [...list, ...next.children]));
      }
      default:
        return of;
    }
  };
  /** `switch (shape) { Circle(:var r) => r * 2 }` */
  const choice = (head: CodeNode, args: CodeNode): CodeNode => {
    const on = field(head, 'arguments')?.children[0];
    const cases = args.children.map((one) => {
      const body = field(one, 'body') ?? one;
      const list = field(one, 'parameters');
      const pattern = make('pattern', one.start, list ? text.lastIndexOf('=>', body.start) : one.start, []);
      while (
        /[\s(,]/.test(text[pattern.start] ?? '') &&
        pattern.start < pattern.end &&
        text[pattern.start] !== '('
      )
        pattern.start++;
      while (/\s/.test(text[pattern.end - 1] ?? '') && pattern.start < pattern.end) pattern.end--;
      return make('switch_case', one.start, one.end, [
        ...as(pattern, 'value'),
        ...as(list, 'parameters'),
        ...as(body, 'body'),
      ]);
    });
    const body = make('switch_body', args.start, args.end, cases);
    return make('switch_expression', head.start, args.end, [...as(on, 'value'), ...as(body, 'body')]);
  };

  const chained = (list: CodeNode[]): CodeNode[] => {
    const out: CodeNode[] = [];
    for (const child of list) {
      const last = out[out.length - 1];
      const joins =
        FOLLOWS.test(child.type) && last && (!NOT_VALUES.test(last.type) || last.type === 'cascade_target');
      if (joins) out[out.length - 1] = follow(last, child);
      else out.push(child);
    }
    return out;
  };
  /** `p.Tea<int>` lies there as three things. */
  const typed = (list: CodeNode[]): CodeNode[] => {
    const out: CodeNode[] = [];
    for (const child of list) {
      const last = out[out.length - 1];
      const isType = last?.type === 'type_identifier' || last?.type === 'scoped_type_identifier';
      const isDot = isType && text.slice(last.end, child.start).trim() === '.';
      if (isDot && child.type === 'type_identifier') {
        out[out.length - 1] = make(
          'scoped_type_identifier',
          last.start,
          child.end,
          [last, child],
          last.field,
        );
      } else if (isType && child.type === 'type_arguments') {
        const name = last.field;
        out[out.length - 1] = make('generic_type', last.start, child.end, [...as(last, 'type'), child], name);
      } else out.push(child);
    }
    return out;
  };
  const TYPE = /^(type_identifier|scoped_type_identifier|generic_type|function_type|void_type|record_type)$/;

  const signature = (node: CodeNode): CodeNode => {
    let at = node;
    while (/^(method_signature|declaration)$/.test(at.type) && at.children[0])
      at = at.children.find((child) => /_signature$/.test(child.type)) ?? at.children[0];
    return at;
  };
  /** A first line and the body after it. */
  const method = (from: CodeNode, whole: CodeNode | undefined): CodeNode => {
    const only = whole?.children.filter((child) => child.type !== 'comment') ?? [];
    // `=> total` is the total, `{ ... }` a list of what's done.
    const body = only.length === 1 && only[0] ? only[0] : whole;
    const at = signature(from);
    const end = whole?.end ?? from.end;
    const list = at.children.find((child) => child.type === 'formal_parameter_list');
    const names = at.children.filter(
      (child) => child.type === 'identifier' && child.start < (list?.start ?? at.end),
    );
    const inits = from.children.filter((child) => child.type === 'initializers');
    const bodies = as(body, 'body');
    if (/constructor/.test(at.type)) {
      const [owner] =
        names.length > 0 ? names : (at.children.find((child) => child.type === 'qualified')?.children ?? []);
      const all =
        names.length > 0 ? names : (at.children.find((child) => child.type === 'qualified')?.children ?? []);
      const name = all.length > 1 ? all[all.length - 1] : undefined;
      const made = owner && make('type_identifier', owner.start, owner.end, []);
      const to = at.children.find((child) => TYPE.test(child.type));
      return make('constructor_declaration', from.start, end, [
        ...as(made, 'return_type'),
        ...as(name, 'name'),
        ...as(list, 'parameters'),
        ...as(to, 'to'),
        ...inits,
        ...bodies,
      ]);
    }
    const returns = at.children.find(
      (child) => TYPE.test(child.type) && child.start < (names[0]?.start ?? list?.start ?? at.end),
    );
    const generic = at.children.find((child) => child.type === 'type_parameters');
    const operator =
      at.type === 'operator_signature'
        ? at.children.find((child) => /_operator$|^tilde|^index/.test(child.type))
        : undefined;
    const parts = [
      ...as(returns, 'return_type'),
      ...as(names[names.length - 1] ?? operator, 'name'),
      ...as(generic, 'type_parameters'),
      ...as(list, 'parameters'),
      ...bodies,
    ];
    const kind = /^(getter|setter)/.exec(at.type)?.[1];
    return make(kind ? `${kind}_declaration` : 'function_declaration', from.start, end, parts);
  };
  /** `final List<Tea> teas = [], more = []` */
  const variables = (list: CodeNode[], start: number, end: number): CodeNode => {
    const type = list.find((child) => TYPE.test(child.type));
    const made = list.flatMap((child) =>
      /_list$/.test(child.type) ? child.children : child.type === 'initialized_identifier' ? [child] : [],
    );
    const parts = made.map((one) => {
      const [name, value] = one.children;
      return make('variable_declarator', one.start, one.end, [...as(name, 'name'), ...as(value, 'value')]);
    });
    const name = list.find((child) => child.field === 'name' && child.type === 'identifier');
    const value = list.find((child) => child.field === 'value');
    if (name) {
      const own = make('variable_declarator', name.start, (value ?? name).end, [
        ...as(name, 'name'),
        ...as(value, 'value'),
      ]);
      parts.unshift(own);
    }
    return make('variable_declaration', start, end, [...as(type, 'type'), ...parts]);
  };

  /** What stands in a file or in a class, one after the other. */
  const listed = (list: CodeNode[]): CodeNode[] => {
    const out: CodeNode[] = [];
    let open: CodeNode[] = [];
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      const next = list[i + 1];
      if (/^(method_signature|function_signature|getter_signature|setter_signature)$/.test(node.type)) {
        const body = next?.type === 'function_body' ? next : undefined;
        if (body) i++;
        out.push(method(node, body));
      } else if (node.type === 'declaration') {
        const isMethod = node.children.some((child) => /_signature$/.test(child.type));
        const body = isMethod && next?.type === 'function_body' ? next : undefined;
        if (body) i++;
        out.push(isMethod ? method(node, body) : variables(node.children, node.start, node.end));
      } else if (/^(final_builtin|const_builtin|inferred_type)$/.test(node.type) || TYPE.test(node.type))
        open.push(node);
      else if (/^(static_final_declaration_list|initialized_identifier_list)$/.test(node.type)) {
        const start = open[0]?.start ?? node.start;
        out.push(variables([...open, node], start, node.end));
        open = [];
      } else {
        open = [];
        out.push(node);
      }
    }
    return out;
  };

  const loop = (node: CodeNode) => {
    const parts = node.children.find((child) => child.type === 'for_loop_parts');
    const body = field(node, 'body');
    if (!parts) return;
    const name = field(parts, 'name');
    const value = field(parts, 'value');
    if (name && value) node.children = [...as(name, 'left'), ...as(value, 'right'), ...as(body, 'body')];
    else {
      const start = field(parts, 'init');
      const only =
        start?.type === 'variable_declaration'
          ? start.children.find((child) => child.type === 'variable_declarator')
          : start;
      if (only) only.type = only.type === 'variable_declarator' ? 'variable_declarator' : only.type;
      node.children = [
        ...as(only, 'initializer'),
        ...as(field(parts, 'condition'), 'condition'),
        ...as(field(parts, 'update'), 'update'),
        ...as(body, 'body'),
      ];
    }
    for (const child of node.children) child.parent = node;
  };
  const cases = (node: CodeNode) => {
    const out: CodeNode[] = [];
    let open: CodeNode[] = [];
    const close = () => {
      const [label] = open;
      if (!label) return;
      const value = label.children.find((child) => child.type !== 'case_builtin' && child.type !== 'label');
      const rest = open.filter((child) => child !== label);
      out.push(
        make('switch_case', label.start, open[open.length - 1]!.end, [...as(value, 'value'), ...rest]),
      );
    };
    for (const child of node.children) {
      if (child.type === 'switch_label') {
        close();
        open = [child];
      } else if (open.length > 0) open.push(child);
    }
    close();
    node.children = out;
    for (const one of out) one.parent = node;
  };
  const attempt = (node: CodeNode) => {
    const out: CodeNode[] = [];
    let type: CodeNode | undefined;
    let names: CodeNode[] = [];
    for (const child of node.children) {
      if (child.field === 'body' && out.length === 0) out.push(child);
      else if (TYPE.test(child.type)) type = child;
      else if (child.type === 'catch_clause') names = child.children[0]?.children ?? [];
      else if (child.type === 'block') {
        const start = type?.start ?? names[0]?.start ?? child.start;
        out.push(
          make('catch_block', start, child.end, [
            ...as(type, 'type'),
            ...names.flatMap((name) => as(name, 'name')),
            ...as(child, 'body'),
          ]),
        );
        type = undefined;
        names = [];
      } else if (child.type === 'finally_clause') {
        as(
          child.children.find((one) => one.type === 'block'),
          'body',
        );
        out.push(child);
      }
    }
    node.children = out;
    for (const one of out) one.parent = node;
  };
  /** `a + b + c` in twos. */
  const two = (node: CodeNode): CodeNode => {
    const values = node.children.filter((child) => !/_operator$/.test(child.type));
    const [first, ...rest] = values;
    const all = rest.reduce<CodeNode | undefined>((left, right) => {
      if (!left) return right;
      return make('binary_expression', left.start, right.end, [...as(left, 'left'), ...as(right, 'right')]);
    }, first);
    if (!all) return node;
    all.field = node.field;
    return all;
  };

  const visit = (node: CodeNode): CodeNode => {
    node.children = node.children.map(visit);
    if (node.type === 'cascade_section') {
      const target = make('cascade_target', node.start, node.start, []);
      const [first, ...rest] = node.children;
      const all = first ? chained([follow(target, first), ...rest]) : [];
      const [to, value] = all;
      const isSet = to && value;
      node.children = isSet
        ? [make('assignment_expression', node.start, node.end, [...as(to, 'left'), ...as(value, 'right')])]
        : all;
    } else node.children = chained(typed(node.children));
    if (/^(program|class_body|extension_body)$/.test(node.type)) node.children = listed(node.children);
    for (const child of node.children) child.parent = node;

    switch (node.type) {
      // `.center` is something of the type that's asked for, and nobody says here which that is.
      case 'identifier':
        if (
          text[node.start - 1] === '.' &&
          /(?:[(,:=[{>&|?]|\b(?:return|const|await|case)|^)\s*\.$/.test(
            text.slice(Math.max(0, node.start - 40), node.start),
          ) &&
          !/[\w$)\]]\s*\?\s*\.$/.test(text.slice(Math.max(0, node.start - 40), node.start))
        )
          node.type = 'shorthand';
        return node;
      case 'local_variable_declaration': {
        const inner = node.children.find((child) => child.type === 'initialized_variable_definition');
        return inner ? { ...variables(inner.children, node.start, node.end), field: node.field } : node;
      }
      case 'local_function_declaration': {
        const inner = node.children[0];
        const [head, body] = [inner?.children[0], inner && field(inner, 'body')];
        return head ? method({ ...head, children: head.children }, body) : node;
      }
      case 'function_expression_body': {
        const [only] = node.children;
        return only ? { ...only, field: node.field } : node;
      }
      case 'const_object_expression':
      case 'new_expression':
      case 'constructor_invocation': {
        const type = node.children.find((child) => TYPE.test(child.type));
        const name = node.children.find((child) => child.type === 'identifier');
        const args = node.children.find((child) => child.type === 'arguments');
        const parts = [...as(type, 'type'), ...as(name, 'name'), ...as(args, 'arguments')];
        return make('object_creation_expression', node.start, node.end, parts, node.field);
      }
      case 'named_argument': {
        as(
          node.children.find((child) => child.type !== 'label'),
          'value',
        );
        return node;
      }
      case 'if_null_expression': {
        const [left, right] = node.children;
        return make(
          'binary_expression',
          node.start,
          node.end,
          [...as(left, 'left'), ...as(right, 'right')],
          node.field,
        );
      }
      case 'conditional_expression':
        as(node.children[0], 'condition');
        return node;
      case 'postfix_expression': {
        if (node.children.some((child) => child.type === 'postfix_operator')) {
          node.children = node.children.filter((child) => child.type !== 'postfix_operator');
          node.type = 'postfix_unary_expression';
          return node;
        }
        break;
      }
      case 'unary_expression':
        node.children = node.children.filter(
          (child) => child.type !== 'prefix_operator' && child.type !== 'minus_operator',
        );
        if (/^[!~-]|^(\+\+|--)/.test(text.slice(node.start, node.start + 2))) {
          if (/^(\+\+|--)/.test(text.slice(node.start, node.start + 2)))
            node.type = 'postfix_unary_expression';
          return node;
        }
        break;
      case 'for_statement':
      case 'for_element':
        loop(node);
        return node;
      case 'switch_block':
        cases(node);
        return node;
      case 'try_statement':
        attempt(node);
        return node;
      case 'enum_declaration': {
        const body = field(node, 'body');
        if (body && text[body.end - 1] === ';') node.type = 'enum_declaration';
        return node;
      }
      default:
    }
    if (TWO.test(node.type)) return two(node);
    if (LOOSE.test(node.type) && node.children.length === 1 && node.children[0]) {
      const [only] = node.children;
      only.field = node.field;
      return only;
    }
    return node;
  };
  const root = visit(tree.root);
  root.children = together(root.children, text);
  // The nodes were moved around, so who belongs to whom is written down once more.
  const adopt = (node: CodeNode) => {
    for (const child of node.children) {
      child.parent = node;
      adopt(child);
    }
  };
  adopt(root);
}

/** An enum and the methods that were taken out of it, a widget and the state that belongs only to it. */
function together(list: CodeNode[], text: string): CodeNode[] {
  const out: CodeNode[] = [];
  /** The last one that's no comment and no annotation. */
  let before: CodeNode | undefined;
  for (let i = 0; i < list.length; i++) {
    const node = list[i]!;
    const body = field(node, 'body');
    if (node.type === 'enum_declaration' && body && text[body.end - 1] === ';') {
      const end = endOfEnum(text, body.end - 1);
      while ((list[i + 1]?.start ?? end) < end) body.children.push(list[++i]!);
      body.end = end;
      node.end = end;
    }
    if (node.type === 'class_definition' && /^extension\s+on\b/.test(text.slice(node.start, node.start + 30)))
      node.type = 'extension_declaration';
    if (node.type === 'mixin_declaration' && text.startsWith('typedef', node.start)) {
      // It was written as `mixin Json on Map` for the grammar, a little further to the left.
      const [all = '', name = ''] =
        /^typedef\s+([\w$]+)/.exec(text.slice(node.start, node.start + 200)) ?? [];
      const type = node.children.find((child) =>
        /^(type_identifier|scoped_type_identifier|generic_type)$/.test(child.type),
      );
      const at = node.start + all.length;
      node.type = 'type_alias';
      node.children = [make('identifier', at - name.length, at, []), ...(type ? [type] : [])];
    }
    const own = before?.type === 'class_definition' ? stateOf(before, node, text) : undefined;
    if (before && own) {
      own.children.push(...(body?.children ?? []));
      const mixins = field(node, 'superclass')?.children.find((child) => child.type === 'mixins');
      const widget = field(before, 'superclass');
      if (mixins && widget) widget.children.push(mixins);
      own.end = body?.end ?? own.end;
      before.end = node.end;
      // What stood between them is inside now.
      out.length = out.indexOf(before) + 1;
      continue;
    }
    out.push(node);
    if (!/^(comment|marker_annotation|annotation)$/.test(node.type)) before = node;
  }
  return out;
}
/** The body of a widget, when this is the state right after it: `class _CartState extends State<Cart>`. */
function stateOf(widget: CodeNode, state: CodeNode, text: string): CodeNode | undefined {
  if (state.type !== 'class_definition') return undefined;
  const say = (node: CodeNode | undefined) => (node ? text.slice(node.start, node.end) : '');
  const name = say(field(widget, 'name'));
  const base = say(field(state, 'superclass'));
  const isOwn = new RegExp(`^extends\\s+\\w*State<${name}>`).test(base);
  return isOwn && /Widget\b/.test(say(field(widget, 'superclass'))) ? field(widget, 'body') : undefined;
}

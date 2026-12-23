/**
 * The grammar wraps every value in a dozen nodes, one for each kind of sign that could have stood there.
 * They're taken off here, and what's left gets the names that other grammars use.
 */
import { type CodeNode, type CodeTree, field } from '../tree';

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
/** One of these with one thing in it is that thing. */
const WRAPS =
  /^((logical|bitwise|comparison|additive|multiplicative|format|range|array_literal|unary)(_argument)?_expression|argument_expression|pipeline|pipeline_chain|left_assignment_expression|while_condition|for_(initializer|condition|iterator)|switch_condition|switch_clause_condition|member_name|integer_literal|string_literal|class_method_parameter_list|command_name_expr|key_expression)$/;
const SIDES = /^(logical|bitwise|comparison|additive|multiplicative|format|range)(_argument)?_expression$/;
/** What's in these belongs to what's around them. */
const OPENED =
  /^(statement_list|script_block_body|named_block_list|elseif_clauses|catch_clauses|switch_clauses|argument_expression_list|hash_literal_body)$/;
const FLOW: Record<string, string> = {
  return: 'return_statement',
  throw: 'throw_statement',
  exit: 'return_statement',
  break: 'break_statement',
  continue: 'continue_statement',
};

export function shape(tree: CodeTree) {
  const { text } = tree;
  const of = (node: CodeNode, kind: RegExp) => node.children.find((child) => kind.test(child.type));
  const all = (node: CodeNode, kind: RegExp) => node.children.filter((child) => kind.test(child.type));
  const real = (node: CodeNode) => node.children.filter((child) => child.type !== 'comment');
  const without = (node: CodeNode, ...out: Array<CodeNode | undefined>) =>
    real(node).filter((child) => !out.includes(child));
  const block = (node: CodeNode | undefined, name = 'body'): CodeNode[] =>
    node ? [make('block', node.start, node.end, node.children, name)] : [];

  /** `Get-Cups $shelf.Total()`: among what a command is given, the brackets come apart from the name. */
  const called = (args: CodeNode[]): CodeNode[] =>
    args.flatMap((one, i) => {
      const [before, next] = [args[i - 1], args[i + 1]];
      if (one.type === 'argument_list' && before?.type === 'member_expression') return [];
      if (one.type !== 'member_expression' || next?.type !== 'argument_list' || next.start !== one.end)
        return [one];
      return [
        make('call_expression', one.start, next.end, [...as(one, 'function'), ...as(next, 'arguments')]),
      ];
    });

  const visit = (node: CodeNode): CodeNode => {
    node.children = node.children
      .filter((child) => child.type !== 'command_argument_sep')
      .map(visit)
      .flatMap((child) => (OPENED.test(child.type) ? child.children : [child]));
    for (const child of node.children) child.parent = node;
    const { start, end, field: was } = node;
    const list = real(node);
    const [first, second] = list;
    const made = (type: string, ...children: CodeNode[]) => make(type, start, end, children, was);

    if (WRAPS.test(node.type) && list.length === 1 && first) return Object.assign(first, { field: was });
    if (SIDES.test(node.type) && list.length > 1) {
      const right = list[list.length - 1];
      const sign = of(node, /operator$/);
      return made(
        'binary_expression',
        ...as(first, 'left'),
        ...as(sign, 'operator'),
        ...as(right === sign ? undefined : right, 'right'),
      );
    }
    switch (node.type) {
      case 'program':
      case 'script_block':
      case 'statement_block': {
        // `begin { } process { } end { }` run one after the other.
        const parts = node.children.flatMap((child) =>
          child.type === 'named_block' ? (of(child, /^block$/)?.children ?? []) : [child],
        );
        return made(node.type === 'program' ? 'program' : 'block', ...parts);
      }
      case 'pipeline':
        return made('pipelines', ...node.children);
      case 'pipeline_chain':
        return made('pipe', ...node.children);
      case 'function_statement': {
        const name = of(node, /^function_name$/);
        // Nothing in the brackets is no node at all to the grammar.
        const body = of(node, /^block$/) ?? make('block', end - 1, end, []);
        const given = of(node, /^function_parameter_declaration$/) ?? of(body, /^param_block$/);
        const params = given && of(given, /^parameter_list$/);
        const said = name && text.slice(name.start, name.end);
        const scope = /^(global|script|local|private):/i.exec(said ?? '')?.[0].length ?? 0;
        return made(
          'function_definition',
          ...(name ? [make('identifier', name.start + scope, name.end, [], 'name')] : []),
          ...as(params, 'parameters'),
          ...as(body, 'body'),
        );
      }
      case 'script_parameter':
      case 'class_method_parameter':
      case 'class_property_definition': {
        const name = of(node, /^variable$/);
        const notes = of(node, /^attribute_list$/);
        const types = notes ? all(notes, /^attribute$/).flatMap((one) => all(one, /^type_literal$/)) : [];
        const value = of(node, /^script_parameter_default$/);
        const type = types[types.length - 1] ?? of(node, /^type_literal$/);
        return made(
          node.type === 'class_property_definition' ? 'property' : 'parameter',
          ...as(type, 'type'),
          ...as(name, 'name'),
          ...as(value ? real(value)[0] : without(node, name, notes, type)[0], 'value'),
        );
      }
      case 'class_statement':
      case 'enum_statement': {
        const [name, ...bases] = all(node, /^simple_name$/);
        const inside = node.children.filter((child) => child !== name && !bases.includes(child));
        return made(
          node.type === 'class_statement' ? 'class_definition' : 'enum_definition',
          ...as(name, 'name'),
          ...bases.flatMap((base) => as(base, 'base')),
          make('class_body', inside[0]?.start ?? end, end, inside, 'body'),
        );
      }
      case 'class_method_definition': {
        const type = of(node, /^type_literal$/);
        const params = of(node, /^(class_method_parameter_list|parameter)$/);
        const list =
          params?.type === 'parameter' ? make('parameter_list', params.start, params.end, [params]) : params;
        return made(
          'method_definition',
          // Without its brackets.
          ...(type ? [make('type_literal', type.start + 1, type.end - 1, [], 'return_type')] : []),
          ...as(of(node, /^simple_name$/), 'name'),
          ...as(list, 'parameters'),
          ...as(of(node, /^block$/) ?? make('block', end - 1, end, []), 'body'),
        );
      }
      case 'assignment_expression': {
        const [left, right] = [first, list[list.length - 1]];
        return left && right && left !== right
          ? made(
              'assignment_expression',
              ...as(left, 'left'),
              ...as(of(node, /operator$/), 'operator'),
              ...as(right, 'right'),
            )
          : node;
      }
      case 'member_access':
        return made('member_expression', ...as(first, 'object'), ...as(second, 'property'));
      case 'element_access':
        return made('index_expression', ...as(first, 'object'), ...as(second, 'index'));
      case 'invokation_expression': {
        const args = of(node, /^argument_list$/);
        const [on, name] = without(node, args);
        const fn =
          on &&
          (name
            ? make('member_expression', on.start, name.end, [...as(on, 'object'), ...as(name, 'property')])
            : on);
        return made('call_expression', ...as(fn, 'function'), ...as(args, 'arguments'));
      }
      case 'command': {
        const said = field(node, 'command_name') ?? of(node, /^command_name/);
        const rest = of(node, /^command_elements$/);
        const sign = of(node, /^command_invokation_operator$/);
        const args = rest && make('arguments', rest.start, rest.end, called(real(rest)), 'arguments');
        return made(
          'command',
          ...as(sign, 'operator'),
          ...as(said, 'name'),
          ...(args ? [args] : without(node, said, rest, sign)),
        );
      }
      case 'if_statement': {
        const [cond, yes] = list;
        const others = all(node, /^elseif_clause$/);
        const last = of(node, /^else_clause$/);
        const no = others.reduceRight<CodeNode | undefined>((rest, one) => {
          const [when, then] = real(one);
          return make('if_statement', one.start, end, [
            ...as(when, 'condition'),
            ...as(then, 'consequence'),
            ...as(rest, 'alternative'),
          ]);
        }, last && real(last)[0]);
        return made(
          'if_statement',
          ...as(cond, 'condition'),
          ...as(yes, 'consequence'),
          ...as(no, 'alternative'),
        );
      }
      case 'foreach_statement': {
        const [name, on] = list.filter((child) => !/^(block|foreach_parameter)$/.test(child.type));
        return made(
          'foreach_statement',
          ...as(name, 'left'),
          ...as(on, 'right'),
          ...as(of(node, /^block$/), 'body'),
        );
      }
      case 'for_statement': {
        const [from, to, by] = ['for_initializer', 'for_condition', 'for_iterator'].map((name) =>
          field(node, name),
        );
        return made(
          'for_statement',
          ...as(from, 'initializer'),
          ...as(to, 'condition'),
          ...as(by, 'update'),
          ...as(of(node, /^block$/), 'body'),
        );
      }
      case 'while_statement':
      case 'do_statement': {
        const body = of(node, /^block$/);
        return made(node.type, ...as(without(node, body)[0], 'condition'), ...as(body, 'body'));
      }
      case 'switch_statement': {
        const body = of(node, /^switch_body$/);
        const on = without(node, body).find((child) => !/^switch_param/.test(child.type));
        return made('switch_statement', ...as(on, 'value'), ...as(body, 'body'));
      }
      case 'switch_clause': {
        const body = of(node, /^block$/);
        return made('case_clause', ...as(without(node, body)[0], 'value'), ...as(body, 'body'));
      }
      case 'try_statement':
        return made(
          'try_statement',
          ...as(of(node, /^block$/), 'body'),
          ...all(node, /^(catch|finally)_clause$/),
        );
      case 'catch_clause':
      case 'finally_clause':
        return made(node.type, ...as(of(node, /^block$/), 'body'));
      case 'flow_control_statement': {
        const word = /^\w+/.exec(text.slice(start, start + 12))?.[0].toLowerCase() ?? '';
        return made(FLOW[word] ?? 'return_statement', ...node.children);
      }
      case 'expandable_string_literal':
      case 'expandable_here_string_literal':
        return made('string', ...node.children);
      case 'verbatim_string_characters':
      case 'verbatim_here_string_characters':
        return made('string');
      case 'decimal_integer_literal':
      case 'hexadecimal_integer_literal':
      case 'real_literal':
        return made('number');
      case 'expression_with_unary_operator':
        return first?.type === 'cast_expression'
          ? Object.assign(first, { field: was })
          : made('unary_expression', ...node.children);
      case 'cast_expression':
        return made('cast_expression', ...as(first, 'type'), ...as(second, 'value'));
      case 'script_block_expression': {
        const body = of(node, /^block$/);
        const params = body && of(body, /^param_block$/);
        return made('closure', ...as(params && of(params, /^parameter_list$/), 'parameters'), ...block(body));
      }
      case 'sub_expression':
      case 'array_expression':
        return list.length === 1 && first && node.type === 'sub_expression'
          ? Object.assign(first, { field: was })
          : made(node.type === 'array_expression' ? 'array' : 'block', ...node.children);
      case 'array_literal_expression':
        return made('array', ...node.children);
      default:
        return node;
    }
  };
  tree.root = visit(tree.root);
}

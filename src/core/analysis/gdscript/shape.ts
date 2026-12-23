/** Every file in Godot is a class. Its tree gets one around it here, and `a.b(c).d` becomes one in the other. */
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

export function shape(tree: CodeTree) {
  const { text } = tree;
  const real = (nodes: CodeNode[]) => nodes.filter((child) => child.type !== 'comment');
  const visit = (node: CodeNode): CodeNode => {
    node.children = node.children.map(visit);
    for (const child of node.children) child.parent = node;
    const { start, end, field: was } = node;
    const list = real(node.children);
    switch (node.type) {
      case 'call': {
        const args = field(node, 'arguments');
        const fn = list.find((child) => child !== args);
        return make('call_expression', start, end, [...as(fn, 'function'), ...as(args, 'arguments')], was);
      }
      case 'attribute': {
        const [first, ...rest] = list;
        const all = rest.reduce<CodeNode | undefined>((of, next) => {
          if (!of) return of;
          if (next.type === 'attribute_call' || next.type === 'attribute_subscript') {
            const args = field(next, 'arguments');
            const name = next.children.find((child) => child !== args && child.type !== 'comment');
            const member = make('member_expression', of.start, name?.end ?? next.end, [
              ...as(of, 'object'),
              ...as(name, 'property'),
            ]);
            if (next.type === 'attribute_subscript')
              return make('index_expression', of.start, next.end, [
                ...as(member, 'object'),
                ...as(args, 'index'),
              ]);
            return make('call_expression', of.start, next.end, [
              ...as(member, 'function'),
              ...as(args, 'arguments'),
            ]);
          }
          return make('member_expression', of.start, next.end, [
            ...as(of, 'object'),
            ...as(next, 'property'),
          ]);
        }, first);
        return all ? Object.assign(all, { field: was }) : node;
      }
      case 'subscript': {
        const args = field(node, 'arguments');
        const of = list.find((child) => child !== args);
        return make('index_expression', start, end, [...as(of, 'object'), ...as(args, 'index')], was);
      }
      case 'if_statement': {
        const [cond, body] = [field(node, 'condition'), field(node, 'body')];
        const others = node.children.filter((child) => child.field === 'alternative');
        const other = others.reduceRight<CodeNode | undefined>((no, one) => {
          if (one.type === 'else_clause') return field(one, 'body') ?? one;
          return make('if_statement', one.start, end, [
            ...as(field(one, 'condition'), 'condition'),
            ...as(field(one, 'body'), 'consequence'),
            ...as(no, 'alternative'),
          ]);
        }, undefined);
        return make(
          'if_statement',
          start,
          end,
          [...as(cond, 'condition'), ...as(body, 'consequence'), ...as(other, 'alternative')],
          was,
        );
      }
      case 'conditional_expression':
        as(field(node, 'left'), 'consequence');
        as(field(node, 'right'), 'alternative');
        return node;
      case 'pattern_section': {
        const body = field(node, 'body');
        const patterns = list.filter((child) => child !== body && child.type !== 'pattern_guard');
        const pattern =
          patterns[0] &&
          make('pattern_list', patterns[0].start, patterns[patterns.length - 1]!.end, patterns);
        const guard = list.find((child) => child.type === 'pattern_guard');
        return make('switch_case', start, end, [
          ...as(pattern, 'pattern'),
          ...as(guard, 'guard'),
          ...as(body, 'body'),
        ]);
      }
      case 'binary_operator': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        const sign = left && right ? text.slice(left.end, right.start).trim() : '';
        if (sign === 'as')
          return make('type_cast', start, end, [...as(left, 'value'), ...as(right, 'type')], was);
        if (/^is( not)?$/.test(sign))
          return make('type_test', start, end, [...as(left, 'value'), ...as(right, 'type')], was);
        node.type = 'binary_expression';
        return node;
      }
      case 'unary_operator':
        node.type = 'unary_expression';
        return node;
      default:
        return node;
    }
  };
  const root = visit(tree.root);
  const name = root.children.find((child) => child.type === 'class_name_statement');
  const base =
    root.children.find((child) => child.type === 'extends_statement') ?? (name && field(name, 'extends'));
  const first = real(root.children).find((child) => child.type !== 'annotation');
  if (first) {
    // Without `class_name` it's called what its file is called, and `extends Node` is where that's said.
    const at = field(name, 'name') ?? (base && real(base.children)[0]) ?? first;
    const own = make('name', at.start, at.end, []);
    const body = make('class_body', 0, text.length, root.children);
    root.children = [
      make('script', 0, text.length, [
        ...as(own, 'name'),
        ...(base ? [{ ...base, field: 'extends' }] : []),
        ...as(body, 'body'),
      ]),
    ];
  }
  const adopt = (node: CodeNode) => {
    for (const child of node.children) {
      child.parent = node;
      adopt(child);
    }
  };
  adopt(root);
}

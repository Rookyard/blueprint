/**
 * Gives Zig's tree the names other grammars use. A type in Zig is a value like any other, `const Cart =
 * struct { ... }`, and a whole file can be one. Here both become types with a name and a body.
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
const TYPES = /^(struct|enum|union|opaque|error_set)_declaration$/;

export function shape(tree: CodeTree) {
  const { text } = tree;
  const say = (node: CodeNode | undefined) => (node ? text.slice(node.start, node.end) : '');
  const real = (nodes: CodeNode[]) => nodes.filter((child) => child.type !== 'comment');

  /** `fn List(comptime T: type) type { return struct { ... }; }` makes a type. */
  const typeIn = (body: CodeNode | undefined): CodeNode | undefined => {
    const last = real(body?.children ?? []).pop();
    const value = last?.type === 'expression_statement' ? last.children[0] : last;
    const made = value?.type === 'return_expression' ? value.children[0] : undefined;
    return made && TYPES.test(made.type) ? made : undefined;
  };
  const visit = (node: CodeNode): CodeNode => {
    node.children = node.children.map(visit);
    for (const child of node.children) child.parent = node;
    const { start, end, field: was } = node;
    const list = real(node.children);
    switch (node.type) {
      case 'variable_declaration': {
        const isNew = /^(pub|export|extern|threadlocal|comptime|const|var)\b/.test(
          text.slice(start, start + 12),
        );
        const [name, ...rest] = list.filter((child) => child.field !== 'type');
        const value = rest[rest.length - 1];
        if (!isNew) {
          if (say(name) === '_' && value) return make('unused', start, end, [value], was);
          return make('assignment_expression', start, end, [...as(name, 'left'), ...as(value, 'right')], was);
        }
        const isType = value && TYPES.test(value.type);
        const parts = [
          ...as(name, 'name'),
          ...as(field(node, 'type'), 'type'),
          ...as(value, isType ? 'body' : 'value'),
        ];
        return make(isType ? 'type_declaration' : 'constant_declaration', start, end, parts, was);
      }
      case 'function_declaration': {
        const type = say(field(node, 'type')) === 'type' ? typeIn(field(node, 'body')) : undefined;
        const params = node.children.find((child) => child.type === 'parameters');
        as(params, 'parameters');
        if (!type) return node;
        return make(
          'type_declaration',
          start,
          end,
          [...as(field(node, 'name'), 'name'), ...as(params, 'parameters'), ...as(type, 'body')],
          was,
        );
      }
      case 'call_expression':
      case 'builtin_function': {
        const fn =
          field(node, 'function') ?? node.children.find((child) => child.type === 'builtin_identifier');
        const given =
          node.children.find((child) => child.type === 'arguments')?.children ??
          node.children.filter((child) => child !== fn);
        const args = make(
          'arguments',
          fn?.end ?? start,
          end,
          given.map((child) => ({ ...child, field: undefined })),
        );
        return make(node.type, start, end, [...as(fn, 'function'), ...as(args, 'arguments')], was);
      }
      case 'assignment_expression': {
        const value = field(node, 'right');
        return say(field(node, 'left')) === '_' && value ? make('unused', start, end, [value], was) : node;
      }
      case 'field_expression':
        as(field(node, 'member'), 'property');
        return node;
      case 'struct_initializer': {
        const [type, items] = list;
        return make(
          'object_creation_expression',
          start,
          end,
          [...as(type, 'type'), ...as(items, 'arguments')],
          was,
        );
      }
      case 'if_statement':
      case 'if_expression': {
        const cond = field(node, 'condition');
        const payload = list.find((child) => child.type === 'payload');
        const rest = list.filter((child) => child !== cond && child !== payload);
        const [yes, other] = rest;
        const inner = other?.type === 'else_clause' ? real(other.children) : other ? [other] : [];
        const no = inner[inner.length - 1];
        const error = inner.find((child) => child.type === 'payload');
        return make(
          'if_statement',
          start,
          end,
          [
            ...as(cond, 'condition'),
            ...as(payload, 'payload'),
            ...as(yes, 'consequence'),
            ...as(error !== no ? error : undefined, 'error'),
            ...as(no, 'alternative'),
          ],
          was,
        );
      }
      case 'for_statement':
      case 'for_expression': {
        const payload = list.find((child) => child.type === 'payload');
        const at = payload ? list.indexOf(payload) : 1;
        const [first, ...more] = list.slice(0, at);
        const [body, other] = list.slice(at + 1);
        return make(
          'for_statement',
          start,
          end,
          [
            ...as(payload, 'left'),
            ...as(first, 'right'),
            ...more,
            ...as(body, 'body'),
            ...as(other, 'alternative'),
          ],
          was,
        );
      }
      case 'while_statement':
      case 'while_expression': {
        node.type = 'while_statement';
        as(
          node.children.find((child) => child.type === 'payload'),
          'payload',
        );
        as(
          node.children.find(
            (child) => !child.field && child.type !== 'comment' && child.type !== 'else_clause',
          ),
          'update',
        );
        return node;
      }
      case 'switch_expression': {
        const [on, ...cases] = list;
        const body = make(
          'switch_body',
          cases[0]?.start ?? end,
          end,
          cases.map((one) => {
            const inside = real(one.children);
            const to = text.indexOf(
              '=>',
              inside
                .filter((child) => child.type !== 'payload')
                .slice(0, -1)
                .pop()?.end ?? one.start,
            );
            const patterns = inside.filter((child) => child.end <= to);
            const value = inside.filter((child) => child.start > to && child.type !== 'payload').pop();
            const what = value ?? make('identifier', to + 2, one.end, []);
            while (/\s/.test(text[what.start] ?? '') && what.start < what.end) what.start++;
            const pattern =
              patterns.length > 0
                ? make('pattern_list', patterns[0]!.start, patterns[patterns.length - 1]!.end, patterns)
                : undefined;
            return make('switch_case', one.start, one.end, [
              ...as(pattern, 'pattern'),
              ...as(
                inside.find((child) => child.type === 'payload'),
                'payload',
              ),
              ...as(what, 'body'),
            ]);
          }),
        );
        return make('switch_expression', start, end, [...as(on, 'value'), ...as(body, 'body')], was);
      }
      case 'labeled_statement':
      case 'labeled_type_expression':
      case 'block_expression': {
        const inside = list.filter((child) => child.type !== 'block_label');
        const [only] = inside;
        if (inside.length === 1 && only) {
          only.field = was;
          return only;
        }
        return node;
      }
      default:
        return node;
    }
  };
  const root = visit(tree.root);
  // `const Cart = @This();` with fields beside it: the file is the type.
  const isWhole = root.children.some((child) => child.type === 'container_field');
  const self = root.children.find(
    (child) => child.type === 'constant_declaration' && say(field(child, 'value')) === '@This()',
  );
  const name = field(self, 'name');
  if (isWhole && self && name) {
    const own = make('identifier', name.start, name.end, []);
    const body = make('struct_declaration', root.start, root.end, root.children);
    root.children = [
      make('type_declaration', root.start, root.end, [...as(own, 'name'), ...as(body, 'body')]),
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

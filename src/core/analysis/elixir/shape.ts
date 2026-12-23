/**
 * Everything in Elixir is a call to its grammar: `defmodule`, `def`, `if`. Here they become what people
 * read them as, all clauses of one function become one, and `tea |> pour(3)` becomes `pour(tea, 3)`.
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
const NOTES = /^(doc|spec|impl|deprecated|since|typedoc|dialyzer|tag|attr|slot)$/;
const FUNCTIONS = /^(def|defp|defmacro|defmacrop|defguard|defguardp|defdelegate|defn|defnp)$/;

export function shape(tree: CodeTree) {
  const { text } = tree;
  const say = (node: CodeNode | undefined) => (node ? text.slice(node.start, node.end) : '');
  const real = (node: CodeNode | undefined) =>
    (node?.children ?? []).filter((child) => child.type !== 'comment');
  const keyOf = (pair: CodeNode) =>
    say(field(pair, 'key')).replace(/:\s*$/, '') as 'do' | 'else' | 'after' | 'rescue' | 'catch' | 'for';
  /** `do: x` and `do ... end` say the same. */
  const blocks = (node: CodeNode) => {
    const args = node.children.find((child) => child.type === 'arguments');
    const found: Partial<Record<'do' | 'else' | 'after' | 'rescue' | 'catch', CodeNode>> = {};
    const last = args?.children[args.children.length - 1];
    if (last?.type === 'keywords') {
      for (const pair of real(last)) {
        const key = keyOf(pair);
        if (key !== 'for' && /^(do|else|after|rescue|catch)$/.test(key)) found[key] = field(pair, 'value');
      }
    }
    const block = node.children.find((child) => child.type === 'do_block');
    if (block) {
      for (const child of block.children) {
        const kind = /^(else|after|rescue|catch)_block$/.exec(child.type)?.[1] as 'else' | undefined;
        if (kind) found[kind] = child;
      }
      const inside = block.children.filter((child) => !/^(else|after|rescue|catch)_block$/.test(child.type));
      const end = inside[inside.length - 1]?.end ?? block.end;
      const isWhole = inside.length === block.children.length;
      found.do = make('do_block', block.start, isWhole ? block.end : end, inside);
    }
    const isDone = (child: CodeNode) => child === last && (found.do || found.else) && !block;
    return {
      do: found.do,
      else: found.else,
      after: found.after,
      rescue: found.rescue,
      catch: found.catch,
      args: (args?.children ?? []).filter((child) => !isDone(child)),
      list: args,
    };
  };
  /** `{:ok, tea} -> pour(tea)` */
  const cases = (block: CodeNode | undefined, type = 'case_clause'): CodeNode[] =>
    (block?.type === 'stab_clause' ? [block] : (block?.children ?? []))
      .filter((child) => child.type === 'stab_clause')
      .map((one) => {
        const left = field(one, 'left');
        const [pattern] = real(left);
        const body = field(one, 'right');
        if (body) body.type = 'body';
        return make(type, one.start, one.end, [
          ...as(left?.children.length === 1 ? pattern : left, 'pattern'),
          ...as(body, 'body'),
        ]);
      });

  const definition = (node: CodeNode, word: string): CodeNode | undefined => {
    const { do: body, args } = blocks(node);
    let [head] = args;
    let guard: CodeNode | undefined;
    if (
      head?.type === 'binary_expression' &&
      /\bwhen\b/.test(text.slice(field(head, 'left')?.end ?? 0, field(head, 'right')?.start ?? 0))
    ) {
      guard = field(head, 'right');
      head = field(head, 'left');
    }
    const name = head?.type === 'call_expression' ? field(head, 'function') : head;
    const list = head?.type === 'call_expression' ? field(head, 'arguments') : undefined;
    if (name?.type !== 'identifier') return undefined;
    if (list) list.type = 'parameters';
    const to = word === 'defdelegate' ? args[1] : undefined;
    const parts = [
      ...as(name, 'name'),
      ...as(list, 'parameters'),
      ...as(guard, 'guard'),
      ...as(to, 'to'),
      ...as(body ?? (/^defguard/.test(word) ? guard : to), 'body'),
    ];
    return make('function_definition', node.start, node.end, parts);
  };

  const called = (node: CodeNode): CodeNode => {
    const target = field(node, 'target');
    const args = node.children.find((child) => child.type === 'arguments');
    const block = node.children.find((child) => child.type === 'do_block');
    const word = target?.type === 'identifier' ? say(target) : '';
    const { start, end, field: was } = node;
    const given = blocks(node);
    const [first] = given.args;
    const done = (type: string, parts: CodeNode[]) => make(type, start, end, parts, was);
    if (FUNCTIONS.test(word)) {
      const made = definition(node, word);
      if (made) return Object.assign(made, { field: was });
    }
    switch (word) {
      case 'defmodule':
      case 'defprotocol':
        if (first && given.do)
          return done(word === 'defmodule' ? 'module_definition' : 'protocol_definition', [
            ...as(first, 'name'),
            ...as(given.do, 'body'),
          ]);
        break;
      case 'defimpl': {
        const pair = real(args)
          .flatMap((child) => (child.type === 'keywords' ? real(child) : []))
          .find((one) => keyOf(one) === 'for');
        if (first && given.do)
          return done('impl_definition', [
            ...as(first, 'protocol'),
            ...as(pair && field(pair, 'value'), 'type'),
            ...as(given.do, 'body'),
          ]);
        break;
      }
      case 'alias':
      case 'import':
      case 'require':
      case 'use':
        if (first && /^[A-Z_]/.test(say(first))) return done('import_statement', given.args);
        break;
      case 'if':
      case 'unless':
        if (first && given.do)
          return done(word === 'if' ? 'if_statement' : 'unless_statement', [
            ...as(first, 'condition'),
            ...as(given.do, 'consequence'),
            ...as(given.else, 'alternative'),
          ]);
        break;
      case 'case':
        if (first && given.do) {
          const body = make('case_body', given.do.start, given.do.end, cases(given.do));
          return done('switch_statement', [...as(first, 'value'), ...as(body, 'body')]);
        }
        break;
      case 'receive': {
        const body = given.do && make('case_body', given.do.start, given.do.end, cases(given.do));
        if (body) return done('receive_statement', as(body, 'body'));
        break;
      }
      case 'cond': {
        const all = cases(given.do);
        const chained = all.reduceRight<CodeNode | undefined>((other, one) => {
          const [when, body] = [field(one, 'pattern'), field(one, 'body')];
          if (say(when) === 'true' && !other) return body;
          return make('if_statement', one.start, end, [
            ...as(when, 'condition'),
            ...as(body, 'consequence'),
            ...as(other, 'alternative'),
          ]);
        }, undefined);
        if (chained) return Object.assign(chained, { field: was });
        break;
      }
      case 'with':
        if (given.do) {
          const other = given.else && make('case_body', given.else.start, given.else.end, cases(given.else));
          return done('with_statement', [
            ...given.args,
            ...as(given.do, 'body'),
            ...as(other, 'alternative'),
          ]);
        }
        break;
      case 'for': {
        const from = given.args.find((child) => child.type === 'arrow');
        if (from && given.do)
          return done('for_statement', [
            ...as(field(from, 'left'), 'left'),
            ...as(field(from, 'right'), 'right'),
            ...given.args.filter((child) => child !== from),
            ...as(given.do, 'body'),
          ]);
        break;
      }
      case 'try': {
        if (!given.do) break;
        const caught = given.rescue ?? given.catch;
        const parts = as(given.do, 'body');
        if (caught) {
          const all = cases(caught);
          const only = all.length === 1 && all[0] ? field(all[0], 'body') : undefined;
          const body = only ?? make('do_block', caught.start, caught.end, all);
          const names = all.flatMap((one) => as(field(one, 'pattern'), 'pattern'));
          parts.push(make('catch_block', caught.start, caught.end, [...names, ...as(body, 'body')]));
        }
        if (given.after)
          parts.push(
            make(
              'finally_block',
              given.after.start,
              given.after.end,
              as({ ...given.after, type: 'do_block' }, 'body'),
            ),
          );
        return done('try_statement', parts);
      }
      case 'raise':
      case 'reraise':
      case 'throw':
        return done('raise_statement', given.args);
      default:
    }
    const fn = target?.type === 'dot' ? target : target;
    if (!fn) return node;
    if (fn.type === 'member_expression' && !args) {
      // `cart.teas` keeps something, `Tea.all` is called.
      if (!/^[A-Z_]/.test(say(field(fn, 'object')))) return Object.assign(fn, { field: was });
    }
    const list = args ?? make('arguments', fn.end, fn.end, []);
    return done('call_expression', [...as(fn, 'function'), ...as(list, 'arguments'), ...as(block, 'block')]);
  };

  const visit = (node: CodeNode): CodeNode => {
    node.children = node.children.map(visit);
    for (const child of node.children) child.parent = node;
    switch (node.type) {
      case 'dot': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (right?.type === 'tuple' || !left) return node;
        if (!right) return Object.assign(left, { field: node.field });
        return make(
          'member_expression',
          node.start,
          node.end,
          [...as(left, 'object'), ...as(right, 'property')],
          node.field,
        );
      }
      case 'call':
        return called(node);
      case 'unary_operator': {
        const inner = field(node, 'operand');
        const sign = text[node.start];
        if (sign === '@' && inner?.type === 'call_expression') {
          const name = say(field(inner, 'function'));
          const kind = NOTES.test(name)
            ? 'note'
            : /^(type|typep|opaque)$/.test(name)
              ? 'type_note'
              : /^(callback|macrocallback)$/.test(name)
                ? 'callback'
                : 'attribute';
          return make(
            kind,
            node.start,
            node.end,
            [...as(field(inner, 'function'), 'name'), ...as(field(inner, 'arguments'), 'value')],
            node.field,
          );
        }
        if (sign === '@') return make('attribute_name', node.start, node.end, [], node.field);
        if (sign === '&')
          return make('capture', node.start, node.end, inner ? as(inner, 'body') : [], node.field);
        if (sign === '^') return make('pinned', node.start, node.end, inner ? [inner] : [], node.field);
        return node;
      }
      case 'binary_operator': {
        const [left, right] = [field(node, 'left'), field(node, 'right')];
        if (!left || !right) return node;
        const sign = text
          .slice(left.end, right.start)
          .replace(/#[^\n]*/g, '')
          .replace(/[()\s]/g, '');
        if (sign === '|>') {
          // What comes before is the first thing that's handed over.
          const call =
            right.type === 'call_expression'
              ? right
              : right.type === 'member_expression' || right.type === 'identifier'
                ? make('call_expression', right.start, right.end, [
                    ...as(right, 'function'),
                    ...as(make('arguments', right.end, right.end, []), 'arguments'),
                  ])
                : undefined;
          const args = field(call, 'arguments');
          if (!call || !args) return node;
          left.field = undefined;
          args.children = [left, ...args.children];
          left.parent = args;
          call.type = 'call_expression';
          call.start = node.start;
          call.field = node.field;
          return call;
        }
        if (sign === '=') node.type = 'match';
        else if (sign === '<-') node.type = 'arrow';
        else node.type = 'binary_expression';
        return node;
      }
      case 'anonymous_function': {
        const all = cases(node);
        for (const one of node.children.filter((child) => child.type === 'stab_clause'))
          if (!all.length) all.push(...cases(one));
        const [only] = all;
        const list = only && field(only, 'pattern');
        if (all.length === 1 && only) {
          const params =
            list?.type === 'arguments'
              ? list
              : list
                ? make('arguments', list.start, list.end, [list])
                : undefined;
          return make(
            'anonymous_function',
            node.start,
            node.end,
            [...as(params, 'parameters'), ...as(field(only, 'body'), 'body')],
            node.field,
          );
        }
        return make(
          'anonymous_function',
          node.start,
          node.end,
          as(make('case_body', node.start, node.end, all), 'body'),
          node.field,
        );
      }
      default:
        return node;
    }
  };
  const root = visit(tree.root);
  const adopt = (node: CodeNode) => {
    if (/^(source|do_block)$/.test(node.type)) node.children = joined(node.children, say);
    for (const child of node.children) {
      child.parent = node;
      adopt(child);
    }
  };
  adopt(root);
}

/** `def add(cart, nil)` and `def add(cart, tea)` right after it are one function. */
function joined(list: CodeNode[], say: (node: CodeNode | undefined) => string): CodeNode[] {
  const out: CodeNode[] = [];
  const count = (node: CodeNode) => real(field(node, 'parameters')).length;
  const real = (node: CodeNode | undefined) =>
    (node?.children ?? []).filter((child) => child.type !== 'comment');
  for (const node of list) {
    const before = out.findLast((one) => !/^(comment|note)$/.test(one.type));
    const isSame =
      node.type === 'function_definition' &&
      before?.type === 'function_definition' &&
      field(node, 'body') &&
      say(field(node, 'name')) === say(field(before, 'name')) &&
      count(node) === count(before);
    if (!isSame || !before) {
      out.push(node);
      continue;
    }
    const clause = (one: CodeNode) =>
      make(
        'clause',
        one.start,
        one.end,
        one.children.filter((child) => child.field !== 'name').map((child) => ({ ...child })),
      );
    const body = field(before, 'body');
    if (body?.type === 'clauses') {
      body.children.push(clause(node));
      body.end = node.end;
    } else {
      const both = make(
        'clauses',
        body?.start ?? before.start,
        node.end,
        body ? [clause(before), clause(node)] : [clause(node)],
      );
      before.children = [
        ...before.children.filter((child) => child !== body && child.field !== 'guard'),
        ...as(both, 'body'),
      ];
    }
    before.end = node.end;
    out.length = out.indexOf(before) + 1;
  }
  return out;
}

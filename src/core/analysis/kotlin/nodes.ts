/** Finding things in the tree of Kotlin, whose grammar has few names for the parts of a node. */
import type { CodeNode } from '../tree';

export const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
export const kid = (node: CodeNode | undefined, kind: RegExp) =>
  node?.children.find((child) => kind.test(child.type));
export const TYPE = /^(user|nullable|function|parenthesized|non_nullable|not_nullable)_type$/;

/** `CartRow(item) { ... }` is one call, although the grammar sees two. */
export function pieces(node: CodeNode): { fn?: CodeNode; args: CodeNode[]; types: CodeNode[] } {
  let [fn, ...rest] = real(node);
  if (fn?.type === 'call_expression' && rest.every((child) => /lambda/.test(child.type))) {
    const inner = real(fn);
    if (inner[inner.length - 1]?.type === 'value_arguments') {
      [fn] = inner;
      rest = [...inner.slice(1), ...rest];
    }
  }
  return {
    fn,
    args: rest.flatMap((child) =>
      child.type === 'value_arguments' ? real(child) : /lambda/.test(child.type) ? [child] : [],
    ),
    types: real(rest.find((child) => child.type === 'type_arguments')).flatMap((one) => kid(one, TYPE) ?? []),
  };
}

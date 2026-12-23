/** Source as a small plain tree. The real parser runs in WebAssembly and is asked only once, see `load.ts`. */
import type { TreeCursor } from 'web-tree-sitter';
import { Lines } from './text';

export interface CodeNode {
  type: string;
  /** What it is to its parent: `name`, `body`, `left`. */
  field?: string;
  start: number;
  end: number;
  /** Named children only. Brackets and keywords are left out. */
  children: CodeNode[];
  parent?: CodeNode;
}
export interface CodeToken {
  start: number;
  text: string;
}
export interface CodeTree {
  root: CodeNode;
  text: string;
  lines: Lines;
  /** The code without comments, documentation and layout, for comparing. */
  tokens: CodeToken[];
  problem?: string;
}

export type ReadTree = (text: string) => CodeTree;

/** What is special about the tree of one language. */
export interface TreeOptions {
  /** Hides what the grammar can't follow. Every letter has to stay where it is. */
  ready?: (text: string) => string;
  /** Other ways to make it ready, tried one by one while the grammar still finds something wrong. */
  repairs?: Array<(text: string) => string | undefined>;
  /** Blocks are only indented. */
  indented?: boolean;
  /** Text is one piece, and what's in it doesn't matter. */
  texts?: boolean;
  /** With `texts`: code inside of a text is read all the same, `'${tea.price}'`. */
  codeInTexts?: boolean;
  /** Something the grammar misses here is fine. */
  mayMiss?: (text: string, at: number) => boolean;
  /**
   * For languages with macros, where a grammar never understands everything: says itself whether the
   * code is half written. Gets the text and where the grammar stopped.
   */
  isBroken?: (text: string, at: number) => boolean;
  /** Puts a tree in the shape that other grammars have, right after it was made. */
  shape?: (tree: CodeTree) => void;
}

/** The text is the one from the file, not the one that was made ready. */
export function plain(cursor: TreeCursor, text: string, title: string, options: TreeOptions = {}): CodeTree {
  const lines = new Lines(text);
  const tokens: CodeToken[] = [];
  let problem: string | undefined;
  const root: CodeNode = { type: cursor.nodeType, start: 0, end: text.length, children: [] };

  const enter = (parent: CodeNode) => {
    if (!cursor.gotoFirstChild()) return;
    do {
      const { nodeType, startIndex: start, endIndex: end } = cursor;
      const type = /^(line|block|multiline|documentation|doc)_comment$/.test(nodeType) ? 'comment' : nodeType;
      const isMissing = cursor.nodeIsMissing && !options.mayMiss?.(text, start);
      if ((isMissing || type === 'ERROR') && options.isBroken?.(text, start) !== false) {
        problem ??= `Line ${lines.at(start).line}: this doesn't read as ${title}.`;
      }
      if (type === 'comment') {
        parent.children.push({ type, start, end, children: [], parent });
        continue;
      }
      if (!cursor.nodeIsNamed) {
        if (end > start) tokens.push({ start, text: text.slice(start, end) });
        continue;
      }
      const node: CodeNode = {
        type,
        field: cursor.currentFieldName ?? undefined,
        start,
        end,
        children: [],
        parent,
      };
      parent.children.push(node);
      if (options.texts && type === 'string') {
        // Its pieces matter only for f-strings, which hold code.
        if (isDocumentation(node)) continue;
        tokens.push({ start, text: text.slice(start, end) });
        if (/^[a-zA-Z]*[fF]/.test(text.slice(start, start + 3))) {
          const count = tokens.length;
          enter(node);
          tokens.length = count;
        }
        continue;
      }
      if (options.texts && /^((interpreted_|raw_)?string|rune|character)_literal$/.test(type)) {
        tokens.push({ start, text: text.slice(start, end) });
        if (options.codeInTexts) {
          const count = tokens.length;
          enter(node);
          tokens.length = count;
        }
        continue;
      }
      const isIndented = options.indented && /^(block|(\w+_)?body)$/.test(type);
      if (isIndented) tokens.push({ start, text: '{' });
      const before = tokens.length;
      enter(node);
      if (tokens.length === before && node.children.length === 0 && end > start) {
        tokens.push({ start, text: text.slice(start, end) });
      }
      if (isIndented) tokens.push({ start: end - 1, text: '}' });
    } while (cursor.gotoNextSibling());
    cursor.gotoParent();
  };
  const isLost = root.type === 'ERROR';
  try {
    enter(root);
  } finally {
    cursor.delete();
  }
  // Nothing in it fits together, so there's no better place to point at.
  if (isLost && !problem && options.isBroken?.(text, 0) !== false)
    problem = `Line ${lines.at(root.children[0]?.start ?? 0).line}: this doesn't read as ${title}.`;
  const tree = { root, text, lines, tokens, problem };
  options.shape?.(tree);
  return tree;
}

/** The first statement of a module, class or function, when it's only a string. */
export function isDocumentation(node: CodeNode): boolean {
  const statement = node.parent;
  if (node.type !== 'string' || statement?.type !== 'expression_statement') return false;
  const block = statement.parent;
  if (!block || (block.type !== 'block' && block.type !== 'module')) return false;
  if (block.type === 'block' && !/^(function|class)_definition$/.test(block.parent?.type ?? '')) return false;
  return block.children.find((child) => child.type !== 'comment') === statement;
}

export const field = (node: CodeNode | undefined, name: string) =>
  node?.children.find((child) => child.field === name);
export const fields = (node: CodeNode, name: string) => node.children.filter((child) => child.field === name);

/** Takes off what doesn't change which value it is: `(x)`, `await x`. */
export function pyBare(node: CodeNode): CodeNode {
  let at = node;
  while (at.type === 'parenthesized_expression' || at.type === 'await') {
    const inner = at.children.find((child) => child.type !== 'comment');
    if (!inner) return at;
    at = inner;
  }
  return at;
}

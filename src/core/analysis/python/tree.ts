/** Python source as a small plain tree. The real parser runs in WebAssembly and is asked only once. */
import type { Language, Parser, TreeCursor } from 'web-tree-sitter';
import type { AnalysisAssets } from '../assets';
import { Lines } from '../text';

export interface PyNode {
  type: string;
  /** What it is to its parent: `name`, `body`, `left`. */
  field?: string;
  start: number;
  end: number;
  /** Named children only. Brackets and keywords are left out. */
  children: PyNode[];
  parent?: PyNode;
}
export interface PyToken {
  start: number;
  text: string;
}
export interface PyTree {
  root: PyNode;
  text: string;
  lines: Lines;
  /** The code without comments, documentation and layout, for comparing. */
  tokens: PyToken[];
  problem?: string;
}

export type ReadPython = (text: string) => PyTree;

let loading: Promise<ReadPython> | undefined;

/** Loads the parser the first time a project has Python in it. */
export function loadPython(assets: AnalysisAssets): Promise<ReadPython> {
  loading ??= load(assets).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

async function load(assets: AnalysisAssets): Promise<ReadPython> {
  const [{ Parser, Language }, { engine, grammar }] = await Promise.all([
    import('web-tree-sitter'),
    assets.python(),
  ]);
  await Parser.init({ wasmBinary: engine });
  const language: Language = await Language.load(grammar);
  const parser: Parser = new Parser();
  parser.setLanguage(language);
  return (text) => {
    // Old Windows line ends confuse nothing here, but a tab-only file still needs its real columns.
    const tree = parser.parse(text);
    if (!tree) throw new Error('The Python parser gave no answer.');
    try {
      return plain(tree.walk(), text);
    } finally {
      tree.delete();
    }
  };
}

function plain(cursor: TreeCursor, text: string): PyTree {
  const lines = new Lines(text);
  const tokens: PyToken[] = [];
  let problem: string | undefined;
  const root: PyNode = { type: cursor.nodeType, start: 0, end: text.length, children: [] };

  const enter = (parent: PyNode) => {
    if (!cursor.gotoFirstChild()) return;
    do {
      const { nodeType: type, startIndex: start, endIndex: end } = cursor;
      if (cursor.nodeIsMissing || type === 'ERROR') {
        problem ??= `Line ${lines.at(start).line}: this doesn't read as Python.`;
      }
      if (type === 'comment') {
        parent.children.push({ type, start, end, children: [], parent });
        continue;
      }
      if (!cursor.nodeIsNamed) {
        if (end > start) tokens.push({ start, text: text.slice(start, end) });
        continue;
      }
      const node: PyNode = {
        type,
        field: cursor.currentFieldName ?? undefined,
        start,
        end,
        children: [],
        parent,
      };
      parent.children.push(node);
      if (type === 'string') {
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
      if (type === 'block') tokens.push({ start, text: '{' });
      const before = tokens.length;
      enter(node);
      if (tokens.length === before && node.children.length === 0 && end > start) {
        tokens.push({ start, text: text.slice(start, end) });
      }
      if (type === 'block') tokens.push({ start: end - 1, text: '}' });
    } while (cursor.gotoNextSibling());
    cursor.gotoParent();
  };
  try {
    enter(root);
  } finally {
    cursor.delete();
  }
  return { root, text, lines, tokens, problem };
}

/** The first statement of a module, class or function, when it's only a string. */
export function isDocumentation(node: PyNode): boolean {
  const statement = node.parent;
  if (node.type !== 'string' || statement?.type !== 'expression_statement') return false;
  const block = statement.parent;
  if (!block || (block.type !== 'block' && block.type !== 'module')) return false;
  if (block.type === 'block' && !/^(function|class)_definition$/.test(block.parent?.type ?? '')) return false;
  return block.children.find((child) => child.type !== 'comment') === statement;
}

export const field = (node: PyNode | undefined, name: string) =>
  node?.children.find((child) => child.field === name);
export const fields = (node: PyNode, name: string) => node.children.filter((child) => child.field === name);

/** Takes off what doesn't change which value it is: `(x)`, `await x`. */
export function pyBare(node: PyNode): PyNode {
  let at = node;
  while (at.type === 'parenthesized_expression' || at.type === 'await') {
    const inner = at.children.find((child) => child.type !== 'comment');
    if (!inner) return at;
    at = inner;
  }
  return at;
}

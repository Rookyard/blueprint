/** Python, Go, Java and Swift source as a small plain tree. The real parser runs in WebAssembly and is asked only once. */
import type { Language, Parser, TreeCursor } from 'web-tree-sitter';
import type { AnalysisAssets } from './assets';
import { readySwift } from './swift/ready';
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

export type TreeLanguage = 'python' | 'go' | 'java' | 'swift';
const TITLE: Record<TreeLanguage, string> = { python: 'Python', go: 'Go', java: 'Java', swift: 'Swift' };

const loading = new Map<TreeLanguage, Promise<ReadTree>>();
let starting: Promise<void> | undefined;

/** Loads a parser the first time a project has a file in that language. */
export function loadTree(language: TreeLanguage, assets: AnalysisAssets): Promise<ReadTree> {
  let promise = loading.get(language);
  if (!promise) {
    promise = load(language, assets).catch((error) => {
      loading.delete(language);
      throw error;
    });
    loading.set(language, promise);
  }
  return promise;
}

async function load(name: TreeLanguage, assets: AnalysisAssets): Promise<ReadTree> {
  const [{ Parser, Language }, engine, grammar] = await Promise.all([
    import('web-tree-sitter'),
    assets.engine(),
    assets.grammar(name),
  ]);
  starting ??= Parser.init({ wasmBinary: engine });
  await starting;
  const language: Language = await Language.load(grammar);
  const parser: Parser = new Parser();
  parser.setLanguage(language);
  return (text) => {
    // Old Windows line ends confuse nothing here, but a tab-only file still needs its real columns.
    let tree = parser.parse(name === 'swift' ? readySwift(text) : text);
    if (name === 'swift' && tree?.rootNode.hasError && /#else/.test(text)) {
      // Both sides of an `#else` don't always make sense together.
      const other = parser.parse(readySwift(text, true));
      const isBetter = other && !other.rootNode.hasError;
      (isBetter ? tree : other)?.delete();
      if (isBetter) tree = other;
    }
    if (!tree) throw new Error(`The ${TITLE[name]} parser gave no answer.`);
    try {
      return plain(tree.walk(), text, name);
    } finally {
      tree.delete();
    }
  };
}

function plain(cursor: TreeCursor, text: string, language: TreeLanguage): CodeTree {
  const lines = new Lines(text);
  const tokens: CodeToken[] = [];
  let problem: string | undefined;
  const root: CodeNode = { type: cursor.nodeType, start: 0, end: text.length, children: [] };

  const enter = (parent: CodeNode) => {
    if (!cursor.gotoFirstChild()) return;
    do {
      const { nodeType, startIndex: start, endIndex: end } = cursor;
      const type = /^(line|block|multiline)_comment$/.test(nodeType) ? 'comment' : nodeType;
      // Swift's `()` is nothing at all, and the grammar misses something in it.
      const isEmpty = cursor.nodeIsMissing && language === 'swift' && text[start - 1] === '(';
      if ((cursor.nodeIsMissing && !isEmpty) || type === 'ERROR') {
        problem ??= `Line ${lines.at(start).line}: this doesn't read as ${TITLE[language]}.`;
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
      if (/^((interpreted_|raw_)?string|rune|character)_literal$/.test(type)) {
        tokens.push({ start, text: text.slice(start, end) });
        continue;
      }
      // Python's blocks are only indented.
      const isIndented = type === 'block' && language === 'python';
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
  try {
    enter(root);
  } finally {
    cursor.delete();
  }
  return { root, text, lines, tokens, problem };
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

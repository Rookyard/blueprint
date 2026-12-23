/** Starts the parsers. They run in WebAssembly, and each is loaded when a project has a file for it. */
import type { Parser, Tree } from 'web-tree-sitter';
import type { LanguageId } from '../../shared';
import type { AnalysisAssets } from './assets';
import type { Language } from './language';
import { languageCalled } from './languages';
import { readerFor } from './readers';
import { plain, type ReadTree } from './tree';

/** Everyday files take a hundredth of a second. Some that nobody would write take a grammar for ever. */
const PATIENCE = 8000;

const loading = new Map<LanguageId, Promise<ReadTree>>();
let starting: Promise<void> | undefined;

export function loadTree(id: LanguageId, assets: AnalysisAssets): Promise<ReadTree> {
  let promise = loading.get(id);
  if (!promise) {
    const language = languageCalled(id);
    if (!language) return Promise.reject(new Error(`Nobody reads ${id}.`));
    promise = load(language, assets).catch((error) => {
      loading.delete(id);
      throw error;
    });
    loading.set(id, promise);
  }
  return promise;
}

async function load({ id, title }: Language, assets: AnalysisAssets): Promise<ReadTree> {
  const reader = readerFor(id);
  if (reader?.parse) return reader.parse;
  const options = reader?.tree;
  const [{ Parser, Language: Grammar }, engine, grammar] = await Promise.all([
    import('web-tree-sitter'),
    assets.engine(),
    assets.grammar(id),
  ]);
  starting ??= Parser.init({ wasmBinary: engine });
  await starting;
  const parser: Parser = new Parser();
  parser.setLanguage(await Grammar.load(grammar));
  const parse = (text: string, until: number) => {
    const tree = parser.parse(text, null, { progressCallback: () => performance.now() > until });
    // It would go on where it was with the next file.
    if (!tree) parser.reset();
    return tree;
  };
  return (text) => {
    const until = performance.now() + PATIENCE;
    let tree = parse(options?.ready?.(text) ?? text, until);
    if (tree?.rootNode.hasError && options?.repairs) {
      let wrong = wrongIn(tree);
      for (const repair of options.repairs) {
        const other = repair(text);
        const next = other === undefined ? null : parse(other, until);
        if (!next) continue;
        const left = next.rootNode.hasError ? wrongIn(next) : 0;
        const isBetter = left < wrong;
        (isBetter ? tree : next)?.delete();
        if (!isBetter) continue;
        tree = next;
        wrong = left;
        if (wrong === 0) break;
      }
    }
    if (!tree) throw new Error(`The ${title} parser gave no answer.`);
    try {
      return plain(tree.walk(), text, title, options);
    } finally {
      tree.delete();
    }
  };
}

/** How many letters the grammar found no place for, and what it missed. */
function wrongIn(tree: Tree): number {
  const cursor = tree.walk();
  let wrong = 0;
  const visit = () => {
    do {
      if (cursor.nodeIsMissing) wrong++;
      else if (cursor.nodeType === 'ERROR') wrong += 1 + cursor.endIndex - cursor.startIndex;
      else if (cursor.currentNode.hasError && cursor.gotoFirstChild()) {
        visit();
        cursor.gotoParent();
      }
    } while (cursor.gotoNextSibling());
  };
  try {
    visit();
  } finally {
    cursor.delete();
  }
  return wrong;
}

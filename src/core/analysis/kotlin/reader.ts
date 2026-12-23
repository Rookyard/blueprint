import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import type { CodeTree } from '../tree';
import { ready, repairs } from './ready';
import { spec } from './spec';

const start = startCommon(spec);
/** `main { }` and `register()` in a build file are Gradle's, never the project's own. */
const ownOnly = (tree: CodeTree): CodeTree => ({
  ...tree,
  root: {
    ...tree.root,
    children: tree.root.children.filter((node) => /^(class|object|function)_decl/.test(node.type)),
  },
});

export const reader: LanguageReader = {
  tree: { texts: true, ready, repairs },
  start(shared) {
    const files = start(shared);
    return {
      ...files,
      read: (path, tree) => files.read(path, path.endsWith('.gradle.kts') ? ownOnly(tree) : tree),
    };
  },
};

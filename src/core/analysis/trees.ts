/** Python, Go, Java and Swift behind one shape, so the service needs to know only that. */
import type { Part, ProjectPath, SymbolId, SymbolNode } from '../../shared';
import { GoProject } from './go/links';
import { readGo } from './go/read';
import { JavaProject } from './java/links';
import { readJava } from './java/read';
import type { FileLinks } from './links';
import { type Around, goParts, javaParts, pythonParts, swiftParts } from './parts';
import { PythonProject } from './python/links';
import { readPython } from './python/read';
import { SwiftProject } from './swift/links';
import { readSwift } from './swift/read';
import type { CodeTree, TreeLanguage } from './tree';

export interface TreeModule {
  path: ProjectPath;
  symbols: SymbolNode[];
  lines: number;
  /** Changes when others could notice. */
  shape: string;
  problem?: string;
}
interface Project<M extends TreeModule> {
  modules: Map<ProjectPath, M>;
  set(module: M): void;
  remove(path: ProjectPath): void;
  importsOf(module: M): { imports: ProjectPath[]; packages: string[] };
  links(path: ProjectPath): FileLinks;
}
export interface TreeFiles {
  modules: ReadonlyMap<ProjectPath, TreeModule>;
  /** Nothing changes until `keep` is called. */
  read(path: ProjectPath, tree: CodeTree): { module: TreeModule; keep(): void };
  remove(path: ProjectPath): void;
  importsOf(path: ProjectPath): { imports: ProjectPath[]; packages: string[] } | undefined;
  links(path: ProjectPath): FileLinks;
  parts(id: SymbolId, tree: CodeTree, around: Around): Part[];
  /** Settings of the language itself, like go.mod. */
  setConfigs(configs: Map<ProjectPath, string>): void;
}

function files<M extends TreeModule>(
  project: Project<M>,
  read: (path: ProjectPath, tree: CodeTree) => M,
  parts: TreeFiles['parts'],
  setConfigs: TreeFiles['setConfigs'] = () => {},
): TreeFiles {
  return {
    modules: project.modules,
    read(path, tree) {
      const module = read(path, tree);
      return { module, keep: () => project.set(module) };
    },
    remove: (path) => project.remove(path),
    importsOf(path) {
      const module = project.modules.get(path);
      return module && project.importsOf(module);
    },
    links: (path) => project.links(path),
    parts,
    setConfigs,
  };
}

export function treeLanguages(): Record<TreeLanguage, TreeFiles> {
  const go = new GoProject();
  return {
    python: files(new PythonProject(), readPython, pythonParts),
    go: files(go, readGo, goParts, (configs) => go.setRoots(configs)),
    java: files(new JavaProject(), readJava, javaParts),
    swift: files(new SwiftProject(), readSwift, swiftParts),
  };
}

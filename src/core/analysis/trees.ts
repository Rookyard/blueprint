/** Every language with a syntax tree behind one shape, so the service needs to know only that. */
import type { LanguageId, Part, ProjectPath, SymbolId, SymbolNode } from '../../shared';
import type { FileLinks } from './links';
import type { Around } from './parts/members';
import { LANGUAGES } from './table';
import type { CodeTree } from './tree';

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
  /** Languages of one family see each other's code, like C and C++. */
  family?: string;
}
/** Starts reading for one project. What's `shared` is the same for every language in that project. */
export type Start = (shared: Map<string, unknown>) => TreeFiles;

export function files<M extends TreeModule>(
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

export function startReaders(): Map<LanguageId, TreeFiles> {
  const shared = new Map<string, unknown>();
  return new Map(LANGUAGES.flatMap(({ id, start }) => (start ? [[id, start(shared)] as const] : [])));
}

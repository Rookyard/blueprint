/** Every language with a syntax tree behind one shape, so the service needs to know only that. */
import type { Part, ProjectPath, SymbolId, SymbolNode } from '../../shared';
import type { FileLinks } from './links';
import type { Around } from './parts/members';
import type { CodeTree } from './tree';
import type { WebProject } from './web/project';

export interface TreeModule {
  path: ProjectPath;
  symbols: SymbolNode[];
  lines: number;
  /** Changes when others could notice. */
  shape: string;
  problem?: string;
  /** For pages and stylesheets, which are a box as a whole: what the file says about itself. */
  whole?: { doc?: string };
  /** Boxes that are only there while something leads to them, like the elements of a page. */
  spare?: SymbolNode[];
  /** It holds scripts, which the compiler reads. */
  hasScript?: boolean;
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
  /** Pages and styles, which scripts reach into. The same one for every language that has it. */
  web?: WebProject;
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

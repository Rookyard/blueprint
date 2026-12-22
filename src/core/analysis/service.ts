/** v0 of the graph service. Owned by the `analysis` area. */
import type {
  Area,
  GraphApi,
  GraphFile,
  LanguageId,
  Part,
  ProjectGraph,
  SymbolId,
  SymbolNode,
  Wire,
} from '../../shared';
import { extensionOf, folderOf, joinPath, symbolId } from '../../shared';
import type { Emitter } from '../emitter';
import type { Folder } from '../platform';
import { toText } from '../platform';
import { type ParsedFile, parseTypeScript } from './typescript';

const TS = new Set(['ts', 'tsx', 'mts', 'cts']);
const JS = new Set(['js', 'jsx', 'mjs', 'cjs']);
export function languageOf(path: string): LanguageId {
  const ext = extensionOf(path);
  if (TS.has(ext)) return 'typescript';
  if (JS.has(ext)) return 'javascript';
  if (ext === 'py') return 'python';
  return 'other';
}

export const emptyGraph = (): ProjectGraph => ({
  version: 0,
  status: 'empty',
  files: {},
  symbols: {},
  wires: {},
  areas: [],
});

export class GraphService implements GraphApi {
  private graph = emptyGraph();
  private parsed = new Map<string, ParsedFile>();

  constructor(
    private folder: Folder,
    private listFiles: () => Promise<string[]>,
    private emitter: Emitter,
  ) {}

  async get() {
    if (this.graph.status === 'empty') await this.rebuild();
    return this.graph;
  }

  async rebuild() {
    this.parsed.clear();
    for (const path of await this.listFiles()) await this.readFile(path);
    this.link();
  }

  /** Call with the paths that changed on disk. */
  async filesChanged(paths: string[]) {
    for (const path of paths) await this.readFile(path);
    this.link();
  }

  private async readFile(path: string) {
    const language = languageOf(path);
    if (language !== 'typescript' && language !== 'javascript') return;
    const bytes = await this.folder.read(path);
    if (bytes) this.parsed.set(path, parseTypeScript(path, toText(bytes)));
    else this.parsed.delete(path);
  }

  private resolve(from: string, source: string): string | null {
    if (!source.startsWith('.')) return null;
    let base: string;
    try {
      base = joinPath(folderOf(from), source);
    } catch {
      return null;
    }
    const tries = [
      base,
      ...['ts', 'tsx', 'js', 'jsx'].flatMap((e) => [`${base}.${e}`, `${base}/index.${e}`]),
    ];
    return tries.find((t) => this.parsed.has(t)) ?? null;
  }

  private link() {
    const before = this.graph;
    const files: Record<string, GraphFile> = {};
    const symbols: Record<SymbolId, SymbolNode> = {};
    const wires: Record<string, Wire> = {};
    for (const [path, file] of this.parsed) {
      const imports = file.imports.map((i) => this.resolve(path, i.source)).filter((p) => p !== null);
      files[path] = {
        path,
        language: languageOf(path),
        lines: file.lines,
        symbols: file.symbols.map((s) => s.id),
        imports: [...new Set(imports)],
        packages: [...new Set(file.imports.filter((i) => !i.source.startsWith('.')).map((i) => i.source))],
      };
      for (const s of file.symbols) symbols[s.id] = s;
    }
    for (const [path, file] of this.parsed) {
      for (const use of file.uses) {
        const inner = symbolId(use.from.includes('#') ? use.from : path, use.name).replace(
          /#([^#]*)#/,
          '#$1.',
        );
        const imported = file.imports.find((i) => i.local === use.name);
        const target = imported ? this.resolve(path, imported.source) : path;
        const to = symbols[inner]
          ? inner
          : target
            ? symbolId(target, imported && imported.imported !== 'default' ? imported.imported : use.name)
            : '';
        if (!symbols[to] || to === use.from || symbols[to].kind === 'type') continue;
        const id = `${use.from}>${to}>${use.kind}`;
        const wire = wires[id];
        if (wire) wire.sites.push(use.site);
        else wires[id] = { id, from: use.from, to, kind: use.kind, sites: [use.site], certainty: 'sure' };
      }
    }
    this.graph = {
      version: before.version + 1,
      status: 'ready',
      files,
      symbols,
      wires,
      areas: makeAreas(Object.keys(files)),
    };
    const gone = <T>(old: Record<string, T>, next: Record<string, T>) =>
      Object.fromEntries(
        Object.keys(old)
          .filter((k) => !(k in next))
          .map((k) => [k, null]),
      );
    this.emitter.emit('graph:changed', {
      version: this.graph.version,
      status: 'ready',
      files: { ...gone(before.files, files), ...files },
      symbols: { ...gone(before.symbols, symbols), ...symbols },
      wires: { ...gone(before.wires, wires), ...wires },
      areas: this.graph.areas,
    });
  }

  async parts(id: SymbolId): Promise<Part[]> {
    const graph = await this.get();
    const children = Object.values(graph.symbols).filter((s) =>
      id.includes('#') ? s.parentId === id : s.path === id && !s.parentId,
    );
    return children.map((s) => ({
      id: s.id,
      kind: 'member',
      label: s.name,
      range: s.range,
      children: [],
      uses: [s.id],
    }));
  }
  async symbolAt(path: string, line: number) {
    const graph = await this.get();
    const inside = Object.values(graph.symbols).filter(
      (s) => s.path === path && s.range.start.line <= line && s.range.end.line >= line,
    );
    inside.sort((a, b) => a.lines - b.lines);
    return inside[0]?.id ?? null;
  }
  async parseText(path: string, text: string) {
    const language = languageOf(path);
    if (language !== 'typescript' && language !== 'javascript') return [];
    return parseTypeScript(path, text).symbols;
  }
  async setDraft() {}
  async hover() {
    return null;
  }
  async definition() {
    return [];
  }
  async references() {
    return [];
  }
  async complete() {
    return [];
  }
  async diagnostics() {
    return [];
  }
}

/** Groups files by the first folder that tells them apart. */
export function makeAreas(paths: string[]): Area[] {
  const areas = new Map<string, string[]>();
  for (const path of paths) {
    const parts = path.split('/');
    const deep = parts[0] === 'src' || parts[0] === 'packages' || parts[0] === 'apps';
    const folder = parts.length === 1 ? '' : parts.slice(0, deep && parts.length > 2 ? 2 : 1).join('/');
    areas.set(folder, [...(areas.get(folder) ?? []), path]);
  }
  return [...areas].map(([folder, files]) => ({
    id: `area:${folder}`,
    name: folder === '' ? 'Project root' : (folder.split('/').pop() ?? folder),
    folder,
    files,
  }));
}

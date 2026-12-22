/**
 * The project's graph, looked up from any side: what a box uses in the order it uses it, who uses it,
 * and how files and areas connect. Built once per version of the graph and kept with it.
 */
import type {
  Area,
  ProjectGraph,
  ProjectPath,
  Range,
  SymbolId,
  SymbolNode,
  Wire,
  WireKind,
} from '../../../../shared';
import { nameOfSymbol, pathOfSymbol } from '../../../../shared';

/** `has`: a class and its methods. Everything else comes from the code reader. */
export type LinkKind = WireKind | 'has';

export interface Site {
  range: Range;
  kind: LinkKind;
}
/** Everything that ties one box to another, as one wire. */
export interface Link {
  id: string;
  from: SymbolId;
  to: SymbolId;
  /** The strongest reason: calling beats merely using. */
  kind: LinkKind;
  sites: Site[];
  likely: boolean;
}

const STRENGTH: Record<LinkKind, number> = {
  renders: 6,
  calls: 5,
  creates: 4,
  extends: 3,
  uses: 2,
  has: 1,
};
const byPlace = (a: Site, b: Site) =>
  a.range.start.line - b.range.start.line || a.range.start.column - b.range.start.column;
const firstLine = (link: Link) => link.sites[0]?.range.start.line ?? 0;
const byFirstUse = (a: Link, b: Link) =>
  firstLine(a) - firstLine(b) ||
  (a.sites[0]?.range.start.column ?? 0) - (b.sites[0]?.range.start.column ?? 0);

export class Atlas {
  private outWires = new Map<SymbolId, Wire[]>();
  private inWires = new Map<SymbolId, Wire[]>();
  private uses = new Map<SymbolId, Link[]>();
  private users = new Map<SymbolId, Link[]>();
  private areaByPath = new Map<ProjectPath, Area>();
  private areaById = new Map<string, Area>();
  private symbolsByPath = new Map<ProjectPath, SymbolNode[]>();
  private fileBoxes = new Map<ProjectPath, SymbolNode>();
  private methods = new Map<SymbolId, SymbolNode[]>();

  constructor(readonly graph: ProjectGraph) {
    for (const area of graph.areas) {
      this.areaById.set(area.id, area);
      for (const path of area.files) this.areaByPath.set(path, area);
    }
    for (const symbol of Object.values(graph.symbols)) {
      // A file's own code is a box, but not one of the things inside the file.
      if (symbol.kind !== 'file') push(this.symbolsByPath, symbol.path, symbol);
      if (symbol.kind === 'method' && symbol.parentId) push(this.methods, symbol.parentId, symbol);
    }
    for (const list of this.symbolsByPath.values()) {
      list.sort((a, b) => a.range.start.line - b.range.start.line || b.range.end.line - a.range.end.line);
    }
    for (const wire of Object.values(graph.wires)) {
      if (!this.box(wire.from) || !this.box(wire.to)) continue;
      push(this.outWires, wire.from, wire);
      push(this.inWires, wire.to, wire);
    }
  }

  /** A box by its id. A file's own code, outside any function, is a box too. */
  box(id: SymbolId): SymbolNode | undefined {
    const symbol = this.graph.symbols[id];
    if (symbol) return symbol;
    const file = this.graph.files[id];
    if (!file) return undefined;
    let box = this.fileBoxes.get(id);
    if (!box) {
      const place = { start: { line: 1, column: 0 }, end: { line: 1, column: 0 } };
      box = {
        id,
        name: nameOfSymbol(id),
        kind: 'file',
        path: id,
        range: { start: place.start, end: { line: Math.max(1, file.lines), column: 0 } },
        nameRange: place,
        params: [],
        signature: nameOfSymbol(id),
        exported: false,
        async: false,
        lines: file.lines,
        bodyHash: '',
      };
      this.fileBoxes.set(id, box);
    }
    return box;
  }
  /** Boxes in a file, in the order they're written. */
  inFile(path: ProjectPath): SymbolNode[] {
    return this.symbolsByPath.get(path) ?? [];
  }
  /** What a class can do, in the order it's written. */
  methodsOf(id: SymbolId): SymbolNode[] {
    return this.methods.get(id) ?? [];
  }
  area(id: string): Area | undefined {
    return this.areaById.get(id);
  }
  areaOf(path: ProjectPath): Area | undefined {
    return this.areaByPath.get(path);
  }
  /** Also for a file that's still being written: the area of the files around it. */
  areaAround(path: ProjectPath): Area | undefined {
    const known = this.areaByPath.get(path);
    if (known) return known;
    for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
      const folder = path.slice(0, cut + 1);
      for (const [other, area] of this.areaByPath) if (other.startsWith(folder)) return area;
    }
    return undefined;
  }

  /** What a box uses, in the order it uses it. */
  usedIn(id: SymbolId): Link[] {
    let links = this.uses.get(id);
    if (!links) {
      links = this.merge(this.outWires.get(id) ?? [], 'to').sort(byFirstUse);
      const linked = new Set(links.map((l) => l.to));
      for (const method of this.methods.get(id) ?? []) {
        if (!linked.has(method.id)) links.push(this.has(id, method));
      }
      this.uses.set(id, links);
    }
    return links;
  }
  /** Who uses a box: the ones in the same file first, then by path. */
  usersOf(id: SymbolId): Link[] {
    let links = this.users.get(id);
    if (!links) {
      const home = pathOfSymbol(id);
      const far = (l: Link) => (pathOfSymbol(l.from) === home ? 0 : 1);
      links = this.merge(this.inWires.get(id) ?? [], 'from');
      const box = this.graph.symbols[id];
      if (box?.kind === 'method' && box.parentId && !links.some((l) => l.from === box.parentId)) {
        if (this.box(box.parentId)) links.push(this.has(box.parentId, box));
      }
      links.sort((a, b) => far(a) - far(b) || a.from.localeCompare(b.from));
      this.users.set(id, links);
    }
    return links;
  }
  /** How many other boxes it touches, on both sides. */
  degree(id: SymbolId): number {
    return (this.outWires.get(id)?.length ?? 0) + (this.inWires.get(id)?.length ?? 0);
  }

  private has(from: SymbolId, method: SymbolNode): Link {
    return {
      id: `${from}>${method.id}`,
      from,
      to: method.id,
      kind: 'has',
      sites: [{ range: method.nameRange, kind: 'has' }],
      likely: false,
    };
  }
  private merge(wires: Wire[], side: 'from' | 'to'): Link[] {
    const links = new Map<SymbolId, Link>();
    for (const wire of wires) {
      const sites = wire.sites.map((range) => ({ range, kind: wire.kind }));
      const link = links.get(wire[side]);
      if (!link) {
        links.set(wire[side], {
          id: `${wire.from}>${wire.to}`,
          from: wire.from,
          to: wire.to,
          kind: wire.kind,
          sites,
          likely: wire.certainty === 'likely',
        });
        continue;
      }
      link.sites.push(...sites);
      link.likely &&= wire.certainty === 'likely';
      if (STRENGTH[wire.kind] > STRENGTH[link.kind]) link.kind = wire.kind;
    }
    for (const link of links.values()) link.sites.sort(byPlace);
    return [...links.values()];
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

const kept = new WeakMap<ProjectGraph, Atlas>();
export function atlasOf(graph: ProjectGraph): Atlas {
  let atlas = kept.get(graph);
  if (!atlas) {
    atlas = new Atlas(graph);
    kept.set(graph, atlas);
  }
  return atlas;
}

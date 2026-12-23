/** Holds the graph, puts connections together across files, and works out what really changed. */
import type {
  Area,
  GraphDelta,
  GraphFile,
  ProjectGraph,
  ProjectPath,
  Range,
  SymbolId,
  SymbolNode,
  Wire,
  WireKind,
} from '../../shared';
import { pathOfSymbol } from '../../shared';
import { isTestFile } from './areas';
import type { FileLinks } from './links';

const MOST_SITES = 60;
/** With more makers than this, an interface member says nothing about which one runs. */
const MOST_MAKERS = 3;

const same = (a: unknown, b: unknown) =>
  a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
const wireId = (from: SymbolId, to: SymbolId, kind: WireKind) => `${from}>${to}>${kind}`;

export const emptyGraph = (): ProjectGraph => ({
  version: 0,
  status: 'empty',
  files: {},
  symbols: {},
  wires: {},
  areas: [],
});

export class GraphStore {
  version = 0;
  private status: ProjectGraph['status'] = 'empty';
  private progress: ProjectGraph['progress'];
  readonly files = new Map<ProjectPath, GraphFile>();
  readonly symbols = new Map<SymbolId, SymbolNode>();
  readonly wires = new Map<string, Wire>();
  private areas: Area[] = [];

  /** Boxes that are only there while something leads to them: the elements of a page. */
  private spare = new Map<ProjectPath, Map<SymbolId, SymbolNode>>();
  private wanted = new Map<SymbolId, Set<ProjectPath>>();
  private wants = new Map<ProjectPath, Set<SymbolId>>();
  /** What a file as a whole says about itself: the title of a page. */
  private docs = new Map<ProjectPath, string>();

  private links = new Map<ProjectPath, FileLinks>();
  private wiresOf = new Map<ProjectPath, Set<string>>();
  /** Who makes an interface member real, by the file that says so. */
  private makers = new Map<string, Map<ProjectPath, SymbolId[]>>();
  private users = new Map<string, Set<ProjectPath>>();

  private changedFiles = new Set<ProjectPath>();
  private changedSymbols = new Set<SymbolId>();
  private changedWires = new Set<string>();
  private changedAreas = false;

  setFile(given: GraphFile, own: SymbolNode[], extra?: { spare?: SymbolNode[]; doc?: string }) {
    if (extra) {
      this.spare.set(given.path, new Map((extra.spare ?? []).map((box) => [box.id, box])));
      if (extra.doc) this.docs.set(given.path, extra.doc);
      else this.docs.delete(given.path);
    }
    const { file, symbols } = this.withWanted(given, own);
    const before = this.files.get(file.path);
    if (!same(before, file)) {
      this.files.set(file.path, file);
      this.changedFiles.add(file.path);
    }
    const next = new Set(symbols.map((s) => s.id));
    const gone = (before?.symbols ?? []).filter((id) => !next.has(id));
    for (const symbol of symbols) {
      if (same(this.symbols.get(symbol.id), symbol)) continue;
      this.symbols.set(symbol.id, symbol);
      this.changedSymbols.add(symbol.id);
    }
    this.dropSymbols(gone);
  }

  private withWanted(file: GraphFile, own: SymbolNode[]) {
    const spare = this.spare.get(file.path);
    if (!spare?.size) return { file, symbols: own };
    const symbols = [
      ...own.filter((box) => !spare.has(box.id)),
      ...[...spare.values()].filter((box) => this.wanted.get(box.id)?.size),
    ].sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.column - b.range.start.column);
    return { file: { ...file, symbols: symbols.map((box) => box.id) }, symbols };
  }
  /** Something started or stopped leading to a box that isn't always there. */
  private settle(id: SymbolId) {
    const path = pathOfSymbol(id);
    const file = this.files.get(path);
    if (!file) return;
    if (id !== path) {
      this.setFile(
        file,
        file.symbols.flatMap((own) => this.symbols.get(own) ?? []),
      );
      return;
    }
    const isStart = [...(this.wiresOf.get(path) ?? [])].some((wire) => this.wires.get(wire)?.from === path);
    this.setWhole(file, isStart);
  }
  private setWhole(file: GraphFile, isStart: boolean) {
    const { path } = file;
    if (isStart || this.wanted.get(path)?.size) {
      const box = fileBox(file, this.docs.get(path));
      if (same(this.symbols.get(path), box)) return;
      this.symbols.set(path, box);
      this.changedSymbols.add(path);
    } else if (this.symbols.delete(path)) this.changedSymbols.add(path);
  }
  /** Pages and stylesheets are boxes as a whole, and so is the script that a page loads. */
  private isSpare(id: SymbolId, from: ProjectPath): boolean {
    const path = pathOfSymbol(id);
    if (id !== path) return this.spare.get(path)?.has(id) === true;
    const file = this.files.get(path);
    return file !== undefined && (this.spare.has(path) || this.spare.has(from));
  }

  removeFile(path: ProjectPath) {
    const file = this.files.get(path);
    if (!file) return;
    this.setLinks(path, { wires: [], through: [], gives: [] });
    this.links.delete(path);
    this.wiresOf.delete(path);
    this.files.delete(path);
    this.spare.delete(path);
    this.docs.delete(path);
    this.changedFiles.add(path);
    this.dropSymbols([...file.symbols, path]);
  }

  private dropSymbols(ids: SymbolId[]) {
    const gone = new Set<SymbolId>();
    for (const id of ids) {
      this.wanted.delete(id);
      if (this.symbols.delete(id)) {
        this.changedSymbols.add(id);
        gone.add(id);
      }
    }
    if (gone.size === 0) return;
    for (const [id, wire] of this.wires) {
      if (!gone.has(wire.to) && !gone.has(wire.from)) continue;
      this.wires.delete(id);
      this.changedWires.add(id);
      this.wiresOf.get(pathOfSymbol(wire.from))?.delete(id);
    }
  }

  setLinks(path: ProjectPath, links: FileLinks) {
    const before = this.links.get(path);
    this.links.set(path, links);
    for (const { member } of before?.through ?? []) this.users.get(member)?.delete(path);
    for (const { member } of links.through) {
      const set = this.users.get(member);
      if (set) set.add(path);
      else this.users.set(member, new Set([path]));
    }
    const touched = new Set<ProjectPath>([path]);
    const gives = new Map<string, SymbolId[]>();
    for (const { member, box } of links.gives) {
      const list = gives.get(member);
      if (!list) gives.set(member, [box]);
      else if (!list.includes(box)) list.push(box);
    }
    for (const member of new Set([...(before?.gives ?? []).map((g) => g.member), ...gives.keys()])) {
      const makers = this.makers.get(member) ?? new Map<ProjectPath, SymbolId[]>();
      const now = gives.get(member);
      if (same(makers.get(path), now)) continue;
      if (now) makers.set(path, now);
      else makers.delete(path);
      if (makers.size > 0) this.makers.set(member, makers);
      else this.makers.delete(member);
      for (const user of this.users.get(member) ?? []) touched.add(user);
    }
    for (const file of touched) this.assemble(file);
  }

  /** Turns what a file says about its connections into wires. */
  private assemble(path: ProjectPath) {
    const links = this.links.get(path);
    if (!links) return;
    const next = new Map<string, Wire>();
    const put = (from: SymbolId, to: SymbolId, kind: WireKind, site: Range, sure: boolean) => {
      if (from === to || (from !== path && !this.symbols.has(from))) return;
      if (!this.symbols.has(to) && !this.isSpare(to, path)) return;
      const id = wireId(from, to, kind);
      const wire = next.get(id);
      if (!wire) next.set(id, { id, from, to, kind, sites: [site], certainty: sure ? 'sure' : 'likely' });
      else {
        if (sure) wire.certainty = 'sure';
        const last = wire.sites[wire.sites.length - 1];
        if (wire.sites.length < MOST_SITES && !same(last, site)) wire.sites.push(site);
      }
    };
    const isTest = isTestFile(path);
    for (const wire of links.wires) put(wire.from, wire.to, wire.kind, wire.site, wire.sure);
    for (const use of links.through) {
      const makers = [...(this.makers.get(use.member)?.values() ?? [])].flat();
      // A stand-in written for a test isn't what runs in the app.
      const real = [...new Set(makers)].filter(
        (id) => id !== use.from && (isTest || !isTestFile(pathOfSymbol(id))),
      );
      if (real.length === 0 || real.length > MOST_MAKERS) continue;
      for (const to of real) put(use.from, to, use.kind, use.site, false);
    }

    const old = this.wiresOf.get(path) ?? new Set<string>();
    for (const id of old) {
      if (next.has(id)) continue;
      this.wires.delete(id);
      this.changedWires.add(id);
    }
    for (const [id, wire] of next) {
      if (same(this.wires.get(id), wire)) continue;
      this.wires.set(id, wire);
      this.changedWires.add(id);
    }
    this.wiresOf.set(path, new Set(next.keys()));

    // Code at the top of a file gets a box of its own only when it's connected to something.
    const file = this.files.get(path);
    const isStart = [...next.values()].some((wire) => wire.from === path);
    if (file) this.setWhole(file, isStart);
    this.want(path, new Set([...next.values()].flatMap(({ to }) => (this.isSpare(to, path) ? [to] : []))));
  }
  private want(path: ProjectPath, now: Set<SymbolId>) {
    const before = this.wants.get(path);
    if (now.size > 0) this.wants.set(path, now);
    else this.wants.delete(path);
    for (const id of now) {
      const users = this.wanted.get(id);
      if (users) users.add(path);
      else this.wanted.set(id, new Set([path]));
      if (!this.symbols.has(id)) this.settle(id);
    }
    for (const id of before ?? []) {
      if (now.has(id) || !this.wanted.get(id)?.delete(path) || this.wanted.get(id)?.size) continue;
      this.wanted.delete(id);
      this.settle(id);
    }
  }

  wiresFrom(path: ProjectPath): Wire[] {
    return [...(this.wiresOf.get(path) ?? [])].flatMap((id) => this.wires.get(id) ?? []);
  }

  setAreas(areas: Area[]) {
    if (same(areas, this.areas)) return;
    this.areas = areas;
    this.changedAreas = true;
  }

  /** Everything that changed since the last time, or null when that's nothing. */
  take(status: ProjectGraph['status'], progress?: ProjectGraph['progress']): GraphDelta | null {
    const quiet =
      status === this.status &&
      same(progress, this.progress) &&
      this.changedFiles.size + this.changedSymbols.size + this.changedWires.size === 0 &&
      !this.changedAreas;
    if (quiet) return null;
    this.version++;
    this.status = status;
    this.progress = progress;
    const pick = <T>(ids: Set<string>, from: Map<string, T>) =>
      Object.fromEntries([...ids].map((id) => [id, from.get(id) ?? null]));
    const delta: GraphDelta = {
      version: this.version,
      status,
      progress,
      files: pick(this.changedFiles, this.files),
      symbols: pick(this.changedSymbols, this.symbols),
      wires: pick(this.changedWires, this.wires),
      areas: this.changedAreas ? this.areas : undefined,
    };
    this.changedFiles.clear();
    this.changedSymbols.clear();
    this.changedWires.clear();
    this.changedAreas = false;
    return delta;
  }

  snapshot(): ProjectGraph {
    return {
      version: this.version,
      status: this.status,
      progress: this.progress,
      files: Object.fromEntries(this.files),
      symbols: Object.fromEntries(this.symbols),
      wires: Object.fromEntries(this.wires),
      areas: this.areas,
    };
  }
}

function fileBox(file: GraphFile, doc?: string): SymbolNode {
  const start = { line: 1, column: 0 };
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  return {
    id: file.path,
    name,
    kind: 'file',
    path: file.path,
    range: { start, end: { line: file.lines + 1, column: 0 } },
    nameRange: { start, end: start },
    params: [],
    signature: name,
    ...(doc ? { doc } : {}),
    exported: false,
    async: false,
    lines: file.lines,
    bodyHash: '',
  };
}

/** Puts an update into a copy of the graph. The desktop keeps such a copy next to the window. */
export function applyDelta(graph: ProjectGraph, delta: GraphDelta): ProjectGraph {
  const put = <T>(base: Record<string, T>, change: Record<string, T | null>) => {
    for (const [key, value] of Object.entries(change)) {
      if (value === null) delete base[key];
      else base[key] = value;
    }
    return base;
  };
  return {
    version: delta.version,
    status: delta.status,
    progress: delta.progress,
    files: put(graph.files, delta.files),
    symbols: put(graph.symbols, delta.symbols),
    wires: put(graph.wires, delta.wires),
    areas: delta.areas ?? graph.areas,
  };
}

/** What has to be sent to turn one graph into another. */
export function diffGraphs(before: ProjectGraph, after: ProjectGraph): GraphDelta {
  const diff = <T>(a: Record<string, T>, b: Record<string, T>) => {
    const change: Record<string, T | null> = {};
    for (const key of Object.keys(a)) if (!(key in b)) change[key] = null;
    for (const [key, value] of Object.entries(b)) if (!same(a[key], value)) change[key] = value;
    return change;
  };
  return {
    version: before.version + 1,
    status: after.status,
    progress: after.progress,
    files: diff(before.files, after.files),
    symbols: diff(before.symbols, after.symbols),
    wires: diff(before.wires, after.wires),
    areas: same(before.areas, after.areas) ? undefined : after.areas,
  };
}

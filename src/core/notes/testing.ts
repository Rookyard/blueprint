/** A small stand-in for the blueprint, so tests of notes don't depend on how code is read. */
import {
  type FileChange,
  type GraphDelta,
  type ProjectGraph,
  type Settings,
  type SymbolNode,
  symbolId,
} from '../../shared';
import { Emitter } from '../emitter';
import { toBytes, toText } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { hashText } from './follow';
import { NotesService } from './service';

/** Reads `function name() { ... }` at the start of a line, and nothing else. */
export function readFunctions(path: string, text: string): SymbolNode[] {
  const lines = text.split('\n');
  const found: SymbolNode[] = [];
  lines.forEach((line, index) => {
    const match = /^(export )?function (\w+)/.exec(line);
    if (!match?.[2]) return;
    let end = index;
    while (end < lines.length - 1 && lines[end] !== '}' && !lines[end]?.endsWith(' }')) end += 1;
    const name = match[2];
    const column = line.indexOf(name, line.indexOf('function') + 8);
    const code = lines.slice(index, end + 1).join('\n');
    found.push({
      id: symbolId(path, name),
      name,
      kind: 'function',
      path,
      range: {
        start: { line: index + 1, column: 0 },
        end: { line: end + 1, column: lines[end]?.length ?? 0 },
      },
      nameRange: {
        start: { line: index + 1, column },
        end: { line: index + 1, column: column + name.length },
      },
      params: [],
      signature: name,
      exported: Boolean(match[1]),
      async: false,
      lines: end - index + 1,
      bodyHash: hashText(code.replace(/\s+/g, ' ')).toString(36),
    });
  });
  return found;
}

export class NotesBench {
  readonly emitter = new Emitter();
  graph: ProjectGraph = { version: 0, status: 'empty', files: {}, symbols: {}, wires: {}, areas: [] };
  readonly notes: NotesService;
  keepIn: Settings['notes']['keepIn'];

  constructor(
    readonly folder: MemoryFolder,
    readonly data = new MemoryFolder('data'),
    keepIn: Settings['notes']['keepIn'] = 'app',
  ) {
    this.keepIn = keepIn;
    this.notes = new NotesService({
      emitter: this.emitter,
      folder,
      data,
      graph: async () => this.graph,
      keepIn: () => this.keepIn,
    });
  }
  static async open(
    files: Record<string, string>,
    keepIn?: Settings['notes']['keepIn'],
    data?: MemoryFolder,
  ) {
    const bench = new NotesBench(new MemoryFolder('project', files), data, keepIn);
    await bench.start();
    return bench;
  }
  async start() {
    await this.notes.start();
    await this.read();
  }
  /** Reads the whole project again and says what changed, like the real blueprint does. */
  async read() {
    const before = this.graph;
    const files: ProjectGraph['files'] = {};
    const symbols: ProjectGraph['symbols'] = {};
    for (const path of this.folder.paths()) {
      if (!path.endsWith('.ts')) continue;
      const text = toText((await this.folder.read(path)) ?? new Uint8Array());
      const found = readFunctions(path, text);
      files[path] = {
        path,
        language: 'typescript',
        lines: 1,
        symbols: found.map((s) => s.id),
        imports: [],
        packages: [],
      };
      for (const s of found) symbols[s.id] = s;
    }
    this.graph = { ...before, version: before.version + 1, status: 'ready', files, symbols };
    const changes = <T>(old: Record<string, T>, now: Record<string, T>): Record<string, T | null> => ({
      ...Object.fromEntries(Object.keys(old).flatMap((k) => (k in now ? [] : [[k, null]]))),
      ...Object.fromEntries(
        Object.entries(now).filter(([k, v]) => JSON.stringify(old[k]) !== JSON.stringify(v)),
      ),
    });
    const delta: GraphDelta = {
      version: this.graph.version,
      status: 'ready',
      files: changes(before.files, files),
      symbols: changes(before.symbols, symbols),
      wires: {},
    };
    this.emitter.emit('graph:changed', delta);
    await this.notes.list();
  }
  /** Writes files (null removes one) in one go, and lets everyone know. */
  async write(files: Record<string, string | null>) {
    const changes: FileChange[] = [];
    for (const [path, text] of Object.entries(files)) {
      const there = await this.folder.stat(path);
      if (text === null) await this.folder.remove(path);
      else await this.folder.write(path, toBytes(text));
      const type = text === null ? 'removed' : there ? 'changed' : 'added';
      changes.push({ path, type, kind: 'file', actor: { kind: 'you' } });
    }
    this.emitter.emit('files:changed', changes);
    await this.read();
  }
}

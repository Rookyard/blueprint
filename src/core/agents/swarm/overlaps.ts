/** Notices when two agents in one folder change the same function or the same file. */
import type { ProjectPath, SymbolId, SymbolNode } from '../../../shared';

export interface Overlap {
  path: ProjectPath;
  symbolId?: SymbolId;
  /** Who touched it, in order. The last one is the one that came later. */
  sessionIds: string[];
  /** Same file, different functions: worth knowing, nothing to fix. */
  harmless: boolean;
}

/** Functions whose code differs between two readings of a file, innermost only. */
export function touchedBetween(before: SymbolNode[], after: SymbolNode[]): SymbolId[] {
  const old = new Map(before.map((s) => [s.id, s]));
  const next = new Map(after.map((s) => [s.id, s]));
  const touched = new Set<SymbolId>();
  for (const s of after) if (old.get(s.id)?.bodyHash !== s.bodyHash) touched.add(s.id);
  for (const s of before) if (!next.has(s.id)) touched.add(s.id);
  // A method that changed also changes its class. The method says it better.
  for (const id of [...touched]) {
    let parent = (next.get(id) ?? old.get(id))?.parentId;
    while (parent) {
      touched.delete(parent);
      parent = (next.get(parent) ?? old.get(parent))?.parentId;
    }
  }
  return [...touched];
}

export class OverlapWatch {
  /** The symbols of each file as last seen. */
  private last = new Map<ProjectPath, SymbolNode[]>();
  private texts = new Map<ProjectPath, string | null>();
  private touches = new Map<string, string[]>();

  constructor(
    private parse: (path: ProjectPath, text: string) => Promise<SymbolNode[]>,
    /** The file as it was when the swarm started. */
    private textAtStart: (path: ProjectPath) => Promise<string | null>,
  ) {}

  /** Tell it about every change, in order. Hearing about one twice does nothing. */
  async changed(sessionId: string, path: ProjectPath, text: string | null): Promise<Overlap[]> {
    if (!this.last.has(path)) {
      const start = await this.textAtStart(path);
      this.texts.set(path, start);
      this.last.set(path, start === null ? [] : await this.parse(path, start).catch(() => []));
    }
    if (this.texts.get(path) === text) return [];
    const before = this.last.get(path) ?? [];
    const after = text === null ? [] : await this.parse(path, text).catch(() => before);
    this.texts.set(path, text);
    this.last.set(path, after);

    const found: Overlap[] = [];
    const symbols = touchedBetween(before, after);
    for (const id of symbols) {
      const who = this.touch(`${path}\n${id}`, sessionId);
      if (who.length > 1) found.push({ path, symbolId: id, sessionIds: who, harmless: false });
    }
    const whole = this.touch(path, sessionId);
    // Code outside any function, or a file without functions, counts as the file itself.
    const loose = symbols.length === 0 ? this.touch(`${path}\n`, sessionId) : [];
    if (whole.length > 1 && found.length === 0) {
      found.push({ path, sessionIds: loose.length > 1 ? loose : whole, harmless: loose.length < 2 });
    }
    return found;
  }
  private touch(key: string, sessionId: string): string[] {
    const who = [...(this.touches.get(key) ?? []).filter((id) => id !== sessionId), sessionId];
    this.touches.set(key, who);
    return who;
  }
}

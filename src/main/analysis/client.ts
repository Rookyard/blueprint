/** The desktop's side: passes calls on, keeps a copy of the graph, and starts over after a crash. */
import type { GraphReader } from '../../core/analysis/service';
import { applyDelta, diffGraphs, emptyGraph } from '../../core/analysis/store';
import type { Emitter } from '../../core/emitter';
import {
  AppError,
  type Completion,
  type Diagnostic,
  type GraphDelta,
  type HoverInfo,
  type Location,
  type Part,
  PRODUCT,
  type ProjectGraph,
  type SymbolId,
  type SymbolNode,
  type TouchedSymbol,
} from '../../shared';
import type { FromReader, Line, ToReader } from './protocol';

export interface ReaderProcess extends Line<ToReader, FromReader> {
  onExit(listener: (code: number) => void): void;
  kill(): void;
}
interface Waiting {
  method: string;
  args: unknown[];
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}
const MOST_CRASHES = 3;
/** A file that takes longer than this never ends: twelve looks, five seconds apart. */
const LOOKS = 12;
const LOOK_EVERY = 5000;
/** Somebody who wants the reader to stop can fill a project with such files. */
const MOST_SKIPPED = 8;

export class GraphClient implements GraphReader {
  private process: ReaderProcess | null = null;
  private graph: ProjectGraph = emptyGraph();
  /** After a crash the project is read again into this one, and only the difference is told. */
  private again: ProjectGraph | null = null;
  private waiting = new Map<number, Waiting>();
  private counter = 0;
  private crashes = 0;
  private stopped = false;
  /** The file it's reading now, and how often we looked and it was still that one. */
  private at: string | null = null;
  private looks = 0;
  private skip = new Set<string>();
  private watch: NodeJS.Timeout | undefined;

  constructor(
    private root: string,
    private listFiles: () => Promise<string[]>,
    private emitter: Emitter,
    private start: () => ReaderProcess,
  ) {}

  private open(): ReaderProcess {
    if (this.process) return this.process;
    const process = this.start();
    this.process = process;
    process.listen((message) => {
      if (this.process === process) this.hear(message, process);
    });
    process.onExit((code) => {
      if (this.process === process) this.crashed(code);
    });
    process.send({ say: 'open', root: this.root, skip: [...this.skip] });
    this.at = null;
    // Counted and not timed, because a computer that slept isn't a reader that hangs.
    clearInterval(this.watch);
    this.watch = setInterval(() => {
      if (this.at === null || ++this.looks < LOOKS) return;
      process.kill();
      this.crashed(`it took too long for ${this.at}`);
    }, LOOK_EVERY);
    this.watch.unref();
    return process;
  }

  private hear(message: FromReader, process: ReaderProcess) {
    switch (message.say) {
      case 'delta':
        this.follow(message.delta);
        return;
      case 'at':
        this.at = message.path;
        this.looks = 0;
        return;
      case 'list':
        void this.listFiles()
          .catch(() => [])
          .then((paths) => process.send({ say: 'files', id: message.id, paths }));
        return;
      default: {
        const call = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.say === 'answer') call?.resolve(message.value);
        else call?.reject(new AppError(message.error.code, message.error.message, message.error.hint));
      }
    }
  }

  private follow(delta: GraphDelta) {
    let next = delta;
    if (this.again) {
      this.again = applyDelta(this.again, delta);
      if (delta.status !== 'ready') return;
      next = diffGraphs(this.graph, this.again);
      this.again = null;
    }
    // Counted here, so the numbers keep going up when the other side starts over.
    next = { ...next, version: this.graph.version + 1 };
    this.graph = applyDelta(this.graph, next);
    this.emitter.emit('graph:changed', next);
  }

  private crashed(code: number | string) {
    this.process = null;
    clearInterval(this.watch);
    if (this.stopped) return;
    // Without the file it stopped at, the next one gets further.
    if (this.at !== null && !this.skip.has(this.at) && this.skip.size < MOST_SKIPPED) this.skip.add(this.at);
    else this.crashes++;
    console.error(`[analysis] The code reader stopped (${code}).`);
    if (this.crashes >= MOST_CRASHES) {
      const error = new AppError(
        'reader-stopped',
        `${PRODUCT.name} can't read this project's code right now.`,
        'Open the project again to give it another try.',
      );
      for (const call of this.waiting.values()) call.reject(error);
      this.waiting.clear();
      return;
    }
    this.again = emptyGraph();
    // Everything is read again anyway, and the change may be what it stopped at.
    for (const [id, call] of this.waiting) {
      if (call.method !== 'filesChanged') continue;
      call.resolve(undefined);
      this.waiting.delete(id);
    }
    const process = this.open();
    const calls = [...this.waiting];
    if (!calls.some(([, call]) => call.method === 'get')) void this.call('get').catch(() => {});
    for (const [id, { method, args }] of calls) process.send({ say: 'call', id, method, args });
  }

  private call<T>(method: string, ...args: unknown[]): Promise<T> {
    if (this.stopped) return Promise.reject(new AppError('closed', 'That project is closed.'));
    if (this.crashes >= MOST_CRASHES) {
      return Promise.reject(
        new AppError(
          'reader-stopped',
          `${PRODUCT.name} can't read this project's code right now.`,
          'Open the project again to give it another try.',
        ),
      );
    }
    return new Promise<T>((resolve, reject) => {
      const id = ++this.counter;
      this.waiting.set(id, { method, args, resolve: resolve as (value: unknown) => void, reject });
      this.open().send({ say: 'call', id, method, args });
    });
  }

  async get(): Promise<ProjectGraph> {
    await this.call('get');
    const { files, symbols, wires } = this.graph;
    return { ...this.graph, files: { ...files }, symbols: { ...symbols }, wires: { ...wires } };
  }
  async version(): Promise<number> {
    await this.call('get');
    return this.graph.version;
  }
  /** Doesn't wait: saving a file should never take longer because the project is big. */
  async filesChanged(paths: string[]) {
    if (!this.process) return;
    void this.call('filesChanged', paths).catch(() => {});
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.watch);
    for (const call of this.waiting.values()) call.reject(new AppError('closed', 'That project is closed.'));
    this.waiting.clear();
    this.process?.kill();
    this.process = null;
  }

  rebuild = () => this.call<void>('rebuild');
  parts = (id: SymbolId) => this.call<Part[]>('parts', id);
  symbolAt = (path: string, line: number, column: number) =>
    this.call<SymbolId | null>('symbolAt', path, line, column);
  parseText = (path: string, text: string) => this.call<SymbolNode[]>('parseText', path, text);
  touched = (path: string, before: string | null, after: string | null) =>
    this.call<TouchedSymbol[]>('touched', path, before, after);
  setDraft = (path: string, text: string | null) => this.call<void>('setDraft', path, text);
  hover = (path: string, line: number, column: number) =>
    this.call<HoverInfo | null>('hover', path, line, column);
  definition = (path: string, line: number, column: number) =>
    this.call<Location[]>('definition', path, line, column);
  references = (path: string, line: number, column: number) =>
    this.call<Location[]>('references', path, line, column);
  complete = (path: string, line: number, column: number) =>
    this.call<Completion[]>('complete', path, line, column);
  diagnostics = (path: string) => this.call<Diagnostic[]>('diagnostics', path);
}

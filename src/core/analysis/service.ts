/**
 * Reads the project's code and keeps the graph up to date.
 *
 * Runs in this same thread for tests and the browser preview, and in a process of its own on the
 * desktop (`main/analysis`). Long work is cut into short slices either way.
 */
import ignore from 'ignore';
import type {
  Completion,
  Diagnostic,
  GraphApi,
  HoverInfo,
  LanguageId,
  Location,
  Part,
  ProjectPath,
  SymbolId,
  SymbolNode,
  TouchedSymbol,
} from '../../shared';
import { baseName, folderOf, joinPath, PRODUCT, pathOfSymbol } from '../../shared';
import type { Emitter } from '../emitter';
import type { Folder } from '../platform';
import { looksBinary, toText } from '../platform';
import { makeAreas, readingOrder } from './areas';
import { type AnalysisAssets, builtInAssets } from './assets';
import {
  isLanguageSettings,
  isMadeByTools,
  isScript,
  isTakenByText,
  languageCalled,
  languageOf,
  tooMuch,
} from './languages';
import type { FileLinks } from './links';
import { loadTree } from './load';
import { scriptParts } from './parts';
import { startReaders } from './readers';
import { Slice } from './slices';
import { GraphStore } from './store';
import { contains, sameRange } from './text';
import { touchedIn } from './touched';
import type { ReadTree } from './tree';
import type { TreeFiles } from './trees';
import { ScriptHelpers } from './typescript/helpers';
import { readLinks } from './typescript/links';
import { parseSource, readOutline } from './typescript/outline';
import { type ParsedScript, ScriptProject } from './typescript/project';
import { isConfigFile, type OutsideFiles } from './typescript/resolve';
import { isSingleFile, singleOf } from './typescript/single';
import type { WebProject } from './web/project';
import { readUses } from './web/uses';

export { makeAreas } from './areas';
export { languageOf } from './languages';
export { emptyGraph } from './store';

/** What an open project needs from whoever reads its code. */
export interface GraphReader extends GraphApi {
  /** Call with the paths that changed on disk. */
  filesChanged(paths: ProjectPath[]): Promise<void>;
  /** Which functions differ between two versions of a file, for the timeline. */
  touched(path: ProjectPath, before: string | null, after: string | null): Promise<TouchedSymbol[]>;
  stop(): Promise<void>;
}
export interface GraphOptions {
  /** The project's real folder, absolute and with forward slashes. */
  root?: string;
  /** Reads installed packages, for types. Left out where there is no disk. */
  outside?: OutsideFiles;
  assets?: AnalysisAssets;
  /** How much text to read with types before files are only listed. */
  mostText?: number;
  /** Files that made the reader hang or crash before. */
  skip?: Iterable<ProjectPath>;
  /** Hears which file is worked on, so somebody else can notice when it never ends. Null in between. */
  onFile?: (path: ProjectPath | null) => void;
}

/** Reads a folder's code in this same thread, for tests and the browser preview. */
export const readHere =
  (folder: Folder) =>
  (listFiles: () => Promise<string[]>, emitter: Emitter): GraphReader =>
    new GraphService(folder, listFiles, emitter);

/**
 * Reading with types takes about a hundred times the size of the text in memory. Past this many
 * letters, files are listed but not taken apart, tests first.
 */
const MOST_TEXT = 24_000_000;

/** Settings bigger than this were made by a tool. */
const MOST_SETTINGS = 1_000_000;
/** Nobody reads files like that, and their text wouldn't fit in one piece. */
const MOST_BYTES = 32_000_000;

/** How often an update goes out while a project is read for the first time. */
const BEAT = 120;

export class GraphService implements GraphReader {
  private store = new GraphStore();
  private scripts: ScriptProject;
  private helpers: ScriptHelpers;
  private trees = startReaders();
  private parsers = new Map<LanguageId, ReadTree>();
  private configs = new Map<ProjectPath, string>();
  private ignored: Array<{ folder: ProjectPath; rules: ReturnType<typeof ignore> }> = [];
  private assets: AnalysisAssets;
  private mostText: number;
  private skip: Set<ProjectPath>;
  private onFile: (path: ProjectPath | null) => void;
  private draftBoxes = new Map<ProjectPath, SymbolNode[]>();
  private draftTexts = new Map<ProjectPath, string>();
  /** Pages and styles, which scripts reach into. */
  private web: WebProject | undefined;

  /** Letters read so far, by file, and which files there was no room for. */
  private sizes = new Map<ProjectPath, number>();
  private total = 0;

  /** Set when everything has to be read from the start. */
  private fromStart = true;
  private toRead = new Set<ProjectPath>();
  private toLink = new Set<ProjectPath>();
  /** How many of `toLink` are worth waiting for before saying anything. */
  private first = 0;
  private running: Promise<void> | null = null;
  private stopped = false;
  private lastBeat = 0;
  private beat = BEAT;
  /** Resolves when every file has been looked at once. */
  private allRead: Promise<void>;
  private sayAllRead: () => void = () => {};

  constructor(
    private folder: Folder,
    private listFiles: () => Promise<string[]>,
    private emitter: Emitter,
    options: GraphOptions = {},
  ) {
    this.assets = options.assets ?? builtInAssets;
    this.mostText = options.mostText ?? MOST_TEXT;
    this.skip = new Set(options.skip);
    this.onFile = options.onFile ?? (() => {});
    this.scripts = new ScriptProject(options.root ?? '/project', options.outside);
    this.helpers = new ScriptHelpers(this.scripts);
    this.web = this.readers().find((files) => files.web)?.web;
    this.allRead = new Promise((resolve) => {
      this.sayAllRead = resolve;
    });
  }

  // Keeping up

  /** Resolves when the whole project has been read. Until then, updates arrive as events. */
  async get() {
    await this.settle();
    return this.store.snapshot();
  }
  async version() {
    await this.settle();
    return this.store.version;
  }
  async rebuild() {
    this.fromStart = true;
    await this.settle();
  }
  async filesChanged(paths: ProjectPath[]) {
    // Nobody asked for the graph yet, so the first reading will see these changes anyway.
    if (this.fromStart && !this.running) return;
    for (const path of paths) this.toRead.add(path);
    await this.settle();
  }
  async stop() {
    this.stopped = true;
    this.sayAllRead();
    await this.running;
  }

  private get hasWork() {
    return !this.stopped && (this.fromStart || this.toRead.size > 0 || this.toLink.size > 0);
  }
  private async settle() {
    while (this.hasWork || this.running) {
      this.running ??= this.work().finally(() => {
        this.running = null;
      });
      await this.running;
    }
  }
  private async work() {
    if (this.fromStart) {
      this.fromStart = false;
      await this.readAll();
    }
    while (this.hasWork && !this.fromStart) {
      if (this.toRead.size > 0) await this.takeChanges();
      await this.link('ready');
    }
    if (!this.fromStart) this.say('ready');
  }

  private say(status: 'reading' | 'ready', progress?: { done: number; total: number }) {
    if (this.stopped) return;
    const delta = this.store.take(status, progress);
    this.lastBeat = performance.now();
    if (delta) this.emitter.emit('graph:changed', delta);
  }

  // The first reading

  private async readAll() {
    const listed = await this.listFiles();
    await this.loadIgnored(listed);
    const paths = listed.filter((path) => this.isWanted(path));
    const wanted = new Set(paths);
    for (const path of [...this.store.files.keys()]) if (!wanted.has(path)) this.forget(path);
    this.toRead.clear();
    this.toLink.clear();
    this.store.setAreas(makeAreas(paths));

    this.configs.clear();
    const settings = listed.filter((path) => isSettings(path) && !isMadeByTools(path));
    for await (const [path, bytes] of this.readAhead(settings.slice(0, 2000), MOST_SETTINGS)) {
      if (bytes) this.configs.set(path, toText(bytes));
    }
    this.scripts.resolver.setFiles(listed);
    this.scripts.resolver.setConfigs(this.configs);
    this.scripts.given.setConfigs(this.configs);
    for (const files of this.readers()) files.setConfigs(this.configs);
    const libraries = this.assets.typeLibraries().catch(() => new Map<string, string>());

    const order = new Map(paths.map((path) => [path, readingOrder(path)]));
    paths.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    const total = paths.length;
    // Every update costs the window more, the more there already is. Nobody needs eight a second of a huge one.
    this.beat = Math.min(1500, Math.max(BEAT, total / 8));
    const slice = new Slice();
    let done = 0;
    this.say('reading', { done: 0, total });
    for (const language of new Set(paths.map((path) => languageOf(path)))) await this.prepare(language);
    for await (const [path, bytes] of this.readAhead(paths)) {
      if (this.stopped) return;
      this.onFile(this.skip.has(path) ? null : path);
      if (bytes && isTakenByText(path) && !this.skip.has(path))
        await this.prepare(languageOf(path, toText(bytes)));
      this.takeBytes(path, bytes);
      this.toLink.add(path);
      done++;
      if (performance.now() - this.lastBeat > this.beat) this.say('reading', { done: done >> 1, total });
      await slice.rest();
    }
    this.onFile(null);
    const read = [...this.store.files.keys()];
    for (let i = 0; i < read.length; i += 100) {
      this.refreshImports(new Set(read.slice(i, i + 100)));
      await slice.rest();
    }
    this.sayAllRead();
    this.say('reading', { done: total >> 1, total });
    if (this.stopped) return;
    if (this.scripts.files.size > 0) this.scripts.setLibraries(await libraries);
    this.first = 0;
    await this.link('reading');
  }

  /** Every language but TypeScript has a parser that is loaded when it's first needed. */
  private async prepare(language: LanguageId) {
    if (!this.trees.has(language) || this.parsers.has(language)) return;
    try {
      this.parsers.set(language, await loadTree(language, this.assets));
    } catch (error) {
      console.error(`[analysis] The reader for ${languageCalled(language)?.title} could not start.`, error);
    }
  }

  /** Asks the disk for a few files at a time, but hands them over in order. */
  private async *readAhead(paths: ProjectPath[], most = MOST_BYTES, size = 16) {
    for (let i = 0; i < paths.length; i += size) {
      const some = paths.slice(i, i + size);
      const all = await Promise.all(some.map((path) => this.folder.read(path, most).catch(() => null)));
      for (const [index, path] of some.entries()) yield [path, all[index] ?? null] as const;
    }
  }
  private readers(): TreeFiles[] {
    return [...this.trees.values()];
  }
  /** Whatever reads this file with a syntax tree, once it was read. */
  private readerOf(path: ProjectPath): TreeFiles | undefined {
    const language = this.store.files.get(path)?.language;
    const files = language && this.trees.get(language);
    return files?.modules.has(path) ? files : undefined;
  }
  /** The reader for this file, and those of languages that see each other's code: C and C++. */
  private readersNear(path: ProjectPath): TreeFiles[] {
    const own = this.trees.get(this.store.files.get(path)?.language ?? languageOf(path));
    if (!own) return [];
    return this.readers().filter((files) => files === own || (own.family && files.family === own.family));
  }
  private takeBytes(path: ProjectPath, bytes: Uint8Array | null): 'nothing' | 'inside' | 'outside' {
    if (!bytes || looksBinary(bytes)) return this.forget(path) ? 'outside' : 'nothing';
    return this.takeText(path, toText(bytes));
  }

  private takeText(path: ProjectPath, text: string, ready?: ParsedScript): 'nothing' | 'inside' | 'outside' {
    const isSkipped = this.skip.has(path);
    const language = languageOf(path, isSkipped ? undefined : text);
    const known = this.store.files.get(path);
    // A header can turn into C++ with one more word in it.
    if (known && known.language !== language) this.trees.get(known.language)?.remove(path);
    const skip = isSkipped
      ? 'This file stopped the code reader, so it is only listed.'
      : (tooMuch(text) ?? this.noRoomFor(path, text));
    if (skip) {
      this.scripts.remove(path);
      this.web?.remove(path);
      for (const files of this.readers()) files.remove(path);
      this.store.setLinks(path, { wires: [], through: [], gives: [] });
      const lines = text.split('\n').length;
      this.store.setFile(
        { path, language, lines, symbols: [], imports: [], packages: [], problem: skip },
        [],
      );
      return known && !known.problem ? 'outside' : 'inside';
    }
    try {
      const files = this.trees.get(language);
      if (files) {
        const parse = this.parsers.get(language);
        if (!parse) throw new Error(`The reader for ${language} is missing.`);
        const before = files.modules.get(path);
        const { module, keep } = files.read(path, parse(text));
        if (module.problem && before && !before.problem && before.symbols.length > 0) {
          this.note(path, module.problem);
          return 'nothing';
        }
        keep();
        // The scripts in a page are read by the compiler, like any other.
        if (module.hasScript) this.scripts.take(ready ?? this.scripts.parse(path, text));
        else if (files.web) this.scripts.remove(path);
        this.store.setFile(
          {
            path,
            language,
            lines: module.lines,
            symbols: module.symbols.map((s) => s.id),
            imports: known?.imports ?? [],
            packages: known?.packages ?? [],
            problem: module.problem,
          },
          module.symbols,
          module.whole && { doc: module.whole.doc, spare: module.spare },
        );
        return before?.shape === module.shape ? 'inside' : 'outside';
      }
      const before = this.scripts.files.get(path);
      const parsed = ready ?? this.scripts.parse(path, text);
      const { file, isReshaped } = parsed;
      this.scripts.take(parsed);
      if (file.problem && before && file.source === before.source) {
        this.note(path, file.problem);
        return 'nothing';
      }
      if (file === before && known) return 'nothing';
      this.web?.setScript(path, text, readUses(path, file.source, file.outline));
      this.store.setFile(
        {
          path,
          language: singleOf(file.source)?.language ?? language,
          lines: file.outline.lines,
          symbols: file.outline.symbols.map((s) => s.id),
          imports: known?.imports ?? [],
          packages: known?.packages ?? [],
          problem: file.problem,
        },
        file.outline.symbols,
      );
      return isReshaped ? 'outside' : 'inside';
    } catch (error) {
      console.error(`[analysis] ${path}`, error);
      const lines = text.split('\n').length;
      const problem = `${PRODUCT.name} couldn't read this file.`;
      this.store.setFile({ path, language, lines, symbols: [], imports: [], packages: [], problem }, []);
      return 'outside';
    }
  }
  private noRoomFor(path: ProjectPath, text: string): string | undefined {
    const size = this.trees.has(languageOf(path)) ? text.length / 10 : text.length;
    const others = this.total - (this.sizes.get(path) ?? 0);
    if (others + size > this.mostText) return 'This project is very big, so this file is only listed.';
    this.sizes.set(path, size);
    this.total = others + size;
    return undefined;
  }
  /** The new text doesn't read well, so the last good reading stays, with a word about it. */
  private note(path: ProjectPath, problem: string) {
    const file = this.store.files.get(path);
    if (!file) return;
    const boxes = file.symbols.flatMap((id) => this.store.symbols.get(id) ?? []);
    this.store.setFile({ ...file, problem }, boxes);
  }
  private forget(path: ProjectPath): boolean {
    this.scripts.remove(path);
    this.web?.remove(path);
    for (const files of this.readers()) files.remove(path);
    const known = this.store.files.has(path);
    this.store.removeFile(path);
    this.toLink.delete(path);
    this.total -= this.sizes.get(path) ?? 0;
    this.sizes.delete(path);
    return known;
  }

  // Changes

  private async takeChanges() {
    const paths = await this.unfold([...this.toRead]);
    this.toRead.clear();
    const outside: ProjectPath[] = [];
    const first = new Set<ProjectPath>();
    let configChanged = false;
    let filesChanged = false;

    const texts = new Map<ProjectPath, Uint8Array | null>();
    for (const path of paths) {
      if (baseName(path) === '.gitignore') {
        this.fromStart = true;
        return;
      }
      const isSetting = isSettings(path) && !isMadeByTools(path);
      const most = isSetting ? MOST_SETTINGS : MOST_BYTES;
      const bytes = await this.folder.read(path, most).catch(() => null);
      // It's another file now, so it gets another try.
      this.skip.delete(path);
      if (isSetting) {
        const text = bytes ? toText(bytes) : undefined;
        if (text === this.configs.get(path)) continue;
        if (text === undefined) this.configs.delete(path);
        else this.configs.set(path, text);
        configChanged = true;
      } else if (this.store.files.has(path) || this.isWanted(path)) texts.set(path, bytes);
    }

    // What others can see of these files, before and after.
    const parsed = new Map<ProjectPath, ParsedScript>();
    const before = new Map<ProjectPath, Map<string, string>>();
    for (const [path, bytes] of texts) {
      await this.prepare(languageOf(path, bytes ? toText(bytes) : undefined));
      if (!bytes || !this.scripts.files.has(path) || looksBinary(bytes)) continue;
      const text = toText(bytes);
      if (tooMuch(text)) continue;
      const next = quietly(() => this.scripts.parse(path, text));
      if (!next) continue;
      parsed.set(path, next);
      if (next.isReshaped) {
        const seen = quietly(() => this.scripts.signatures(path));
        if (seen) before.set(path, seen);
      }
    }
    for (const [path, bytes] of texts) {
      const known = this.store.files.has(path);
      const ready = parsed.get(path);
      this.onFile(path);
      const change = ready ? this.takeText(path, ready.file.text, ready) : this.takeBytes(path, bytes);
      const now = this.store.files.has(path);
      if (known !== now) filesChanged = true;
      if (change === 'nothing') continue;
      if (now) first.add(path);
      if (change === 'outside') outside.push(path);
    }
    this.onFile(null);
    if (this.stopped) return;

    // Who used these files before counts too: an import may have just been taken out.
    const users = new Set(this.usersOf(outside));
    if (filesChanged || configChanged) {
      const all = await this.listFiles();
      this.scripts.resolver.setFiles(all);
      if (configChanged) {
        this.scripts.resolver.setConfigs(this.configs);
        this.scripts.given.setConfigs(this.configs);
        for (const files of this.readers()) files.setConfigs(this.configs);
      }
      this.scripts.forgetImports();
      this.store.setAreas(makeAreas([...this.store.files.keys()]));
    }
    for (const path of this.refreshImports(filesChanged || configChanged ? undefined : first))
      first.add(path);
    const near = this.touchedBy(outside, before, users);

    // What was already waiting stays in line behind the news.
    const rest = [...this.toLink];
    this.toLink = new Set([...first, ...near, ...rest].filter((path) => this.store.files.has(path)));
    this.first = first.size;
  }

  /** Files whose connections may be different now, although nobody touched them. */
  private touchedBy(
    changed: ProjectPath[],
    before: Map<ProjectPath, Map<string, string>>,
    users: Set<ProjectPath>,
  ): ProjectPath[] {
    const everyone: ProjectPath[] = [];
    const found = new Set<ProjectPath>();
    for (const path of changed) {
      const old = before.get(path);
      const now = old && quietly(() => this.scripts.signatures(path));
      if (!old || !now) {
        everyone.push(path);
        continue;
      }
      const isOther = [...old].some(([key, value]) => key !== '' && now.get(key) !== value);
      if (isOther) {
        everyone.push(path);
        continue;
      }
      // Something new only matters to files that already say its name.
      const added = [...now.keys()].filter((key) => !old.has(key));
      const names = added.map((key) => (key.split(/[.#]/).pop() ?? key).replace(/~\d+$/, ''));
      const isAnything = old.get('') !== now.get('');
      if (names.length === 0 && !isAnything) continue;
      for (const user of this.usersOf([path])) {
        const text = this.scripts.files.get(user)?.text ?? '';
        if (isAnything || names.some((name) => text.includes(name))) found.add(user);
      }
    }
    if (everyone.length > 0) for (const user of [...users, ...this.usersOf(everyone)]) found.add(user);
    return [...found];
  }

  /** A folder that came or went stands for the files in it. */
  private async unfold(paths: ProjectPath[]): Promise<ProjectPath[]> {
    const found = new Set<ProjectPath>();
    for (const path of paths) {
      if (this.store.files.has(path) || languageOf(path) !== 'other' || isSettings(path)) {
        found.add(path);
        continue;
      }
      if (baseName(path) === '.gitignore') {
        found.add(path);
        continue;
      }
      for (const known of this.store.files.keys()) if (known.startsWith(`${path}/`)) found.add(known);
      if (/\.[a-z\d]+$/i.test(baseName(path)) || isMadeByTools(`${path}/x`)) continue;
      const stat = await this.folder.stat(path).catch(() => null);
      if (stat?.kind === 'folder') await this.walk(path, found);
    }
    return [...found];
  }
  private async walk(folder: ProjectPath, found: Set<ProjectPath>) {
    for (const item of await this.folder.list(folder).catch(() => [])) {
      const path = joinPath(folder, item.name);
      if (item.isLink || isMadeByTools(`${path}/x`)) continue;
      if (item.kind === 'folder') await this.walk(path, found);
      else if (languageOf(path) !== 'other' || isSettings(path)) found.add(path);
    }
  }

  /** Works out again where imports lead, and says which files now lead somewhere else. */
  private refreshImports(only?: Set<ProjectPath>): ProjectPath[] {
    const moved: ProjectPath[] = [];
    for (const path of only ?? this.store.files.keys()) {
      const file = this.store.files.get(path);
      if (!file) continue;
      const found = this.importsOf(path);
      if (!found) continue;
      const imports = found.imports.filter((target) => this.store.files.has(target));
      const isSame =
        imports.join('\n') === file.imports.join('\n') &&
        found.packages.join('\n') === file.packages.join('\n');
      if (isSame) continue;
      const boxes = file.symbols.flatMap((id) => this.store.symbols.get(id) ?? []);
      this.store.setFile({ ...file, imports, packages: found.packages }, boxes);
      moved.push(path);
    }
    return moved;
  }

  private importsOf(path: ProjectPath) {
    const script = this.scripts.files.get(path);
    const own = this.readerOf(path)?.importsOf(path);
    if (!script) return own;
    const { imports, packages } = this.scripts.importsOf(script);
    const others = own?.imports ?? this.web?.importsOf(path) ?? [];
    return { imports: [...new Set([...imports, ...others])], packages };
  }

  /** Files that import these, the closest first. */
  private usersOf(paths: ProjectPath[]): ProjectPath[] {
    if (paths.length === 0) return [];
    const users = new Map<ProjectPath, ProjectPath[]>();
    for (const file of this.store.files.values()) {
      for (const target of file.imports) {
        const list = users.get(target);
        if (list) list.push(file.path);
        else users.set(target, [file.path]);
      }
    }
    const found = new Set<ProjectPath>();
    for (const path of paths) {
      for (const user of users.get(path) ?? []) found.add(user);
      for (const user of this.scripts.given.usersOf(path)) found.add(user);
    }
    for (const path of found) for (const user of users.get(path) ?? []) found.add(user);
    // Calls that were matched by name can change when any class does, and in Go and Java the files
    // of one package see each other without a word about it.
    for (const files of new Set(paths.flatMap((path) => this.readersNear(path)))) {
      for (const path of files.modules.keys()) found.add(path);
    }
    for (const path of this.web?.usersOf(paths) ?? []) found.add(path);
    return [...found];
  }
  private linksOf(path: ProjectPath): FileLinks | undefined {
    const own = this.readerOf(path)?.links(path);
    if (!this.scripts.files.has(path)) return own;
    const read = readLinks(this.scripts, path);
    if (!this.web) return read;
    const { wires, through, gives } = this.web.refine(path, read);
    return { wires: [...wires, ...(own?.wires ?? this.web.links(path))], through, gives };
  }

  /** Follows the calls of every waiting file. Stops early when something newer happened. */
  private async link(status: 'reading' | 'ready') {
    const slice = new Slice();
    const total = this.toLink.size;
    let done = 0;
    if (status === 'ready' && this.first === 0) this.say('ready');
    for (const path of [...this.toLink]) {
      if (this.stopped || this.fromStart || (status === 'ready' && this.toRead.size > 0)) return;
      this.toLink.delete(path);
      try {
        // The compiler can take minutes for the first script of a big project, and does end.
        if (!this.scripts.files.has(path) && !this.skip.has(path)) this.onFile(path);
        // Which file an import means can depend on what is in it: a class that's new, or gone.
        if (status === 'ready' && !this.scripts.files.has(path)) this.refreshImports(new Set([path]));
        const links = this.linksOf(path);
        if (links) this.store.setLinks(path, links);
      } catch (error) {
        // The rest of the project is still worth showing.
        console.error(`[analysis] ${path}`, error);
      }
      this.onFile(null);
      done++;
      if (status === 'ready') {
        // The change itself goes out at once. What it did to others follows.
        if (done === this.first || (done > this.first && performance.now() - this.lastBeat > this.beat))
          this.say('ready');
      } else if (performance.now() - this.lastBeat > this.beat) {
        this.say('reading', { done: (total + done) >> 1, total });
      }
      await slice.rest();
    }
  }

  // Which files count

  private isWanted(path: ProjectPath): boolean {
    return languageOf(path) !== 'other' && !isMadeByTools(path) && !this.isIgnored(path);
  }
  private isIgnored(path: ProjectPath): boolean {
    return this.ignored.some(({ folder, rules }) => {
      if (folder === '') return rules.ignores(path);
      return path.startsWith(`${folder}/`) && rules.ignores(path.slice(folder.length + 1));
    });
  }
  private async loadIgnored(listed: ProjectPath[]) {
    const files = new Set(['.gitignore', ...listed.filter((path) => baseName(path) === '.gitignore')]);
    this.ignored = [];
    for (const file of files) {
      const bytes = await this.folder.read(file).catch(() => null);
      if (bytes) this.ignored.push({ folder: folderOf(file), rules: ignore().add(toText(bytes)) });
    }
  }

  // Questions

  /** Waits only for the first look at every file, not for all connections. */
  private async known(path: ProjectPath) {
    if (this.store.files.has(path) && !this.toRead.has(path)) return;
    void this.settle();
    await (this.toRead.has(path) ? this.settle() : this.allRead);
  }

  async parts(id: SymbolId): Promise<Part[]> {
    const path = pathOfSymbol(id);
    // What a part leads to is only known when everything was followed.
    await this.settle();
    const file = this.store.files.get(path);
    if (!file) return [];
    const around = {
      symbols: file.symbols.flatMap((own) => this.store.symbols.get(own) ?? []),
      wires: this.store.wiresFrom(path),
    };
    try {
      const script = this.scripts.files.get(path);
      const isPagePart = file.language === 'html' && !script?.outline.symbols.some((box) => box.id === id);
      if (script && !isPagePart) return scriptParts(id, script.source, script.outline, around);
      const parse = this.parsers.get(file.language);
      const reader = this.readerOf(path);
      const bytes = parse && reader && (await this.folder.read(path));
      return bytes ? reader.parts(id, parse(toText(bytes)), around) : [];
    } catch (error) {
      // Code a thousand brackets deep is no reason to show nothing at all.
      console.error(`[analysis] ${id} could not be taken apart.`, error);
      return [];
    }
  }

  async symbolAt(path: ProjectPath, line: number, column: number): Promise<SymbolId | null> {
    if (!this.draftBoxes.has(path)) await this.known(path);
    const boxes = this.boxesOf(path);
    const at = { line, column };
    let best: SymbolNode | null = null;
    for (const box of boxes) {
      if (!contains(box.range, at)) continue;
      if (!best || contains(best.range, box.range.start)) best = box;
    }
    return best?.id ?? null;
  }

  async parseText(path: ProjectPath, text: string): Promise<SymbolNode[]> {
    if (tooMuch(text) || this.skip.has(path)) return [];
    const language = languageOf(path, text);
    await this.prepare(language);
    this.onFile(path);
    try {
      if (isScript(path)) return readOutline(path, parseSource(path, text)).symbols;
      const parse = this.parsers.get(language);
      return (parse && this.trees.get(language)?.read(path, parse(text)).module.symbols) ?? [];
    } catch {
      // Thousands of brackets in each other are more than anyone can follow.
      return [];
    } finally {
      this.onFile(null);
    }
  }

  async touched(path: ProjectPath, before: string | null, after: string | null) {
    return touchedIn(path, before, after, this.assets);
  }

  async setDraft(path: ProjectPath, text: string | null) {
    if (text === null) {
      this.draftBoxes.delete(path);
      this.draftTexts.delete(path);
      this.helpers.setDraft(path, null);
      return;
    }
    if (hasHelpers(path)) this.helpers.setDraft(path, text);
    this.draftTexts.set(path, text);
    this.draftBoxes.set(path, await this.parseText(path, text));
  }

  async hover(path: ProjectPath, line: number, column: number): Promise<HoverInfo | null> {
    await this.ready(path);
    const styled = this.inWeb(path, line, column);
    const rule = styled && this.web?.hover(path, styled.offset, styled.draft);
    if (rule) return { ...rule, symbolId: this.store.symbols.has(rule.symbolId) ? rule.symbolId : undefined };
    const found = hasHelpers(path) ? this.helpers.hover(path, line, column) : undefined;
    const [made] = await this.definition(path, line, column);
    const symbolId = made && this.boxNamedAt(made);
    if (found) return { ...found, symbolId };
    if (!symbolId || !made) return null;
    const box = this.store.symbols.get(symbolId);
    const range = this.wordAt(path, line, column);
    return range && box ? { range, code: box.signature, doc: box.doc, symbolId } : null;
  }

  async definition(path: ProjectPath, line: number, column: number): Promise<Location[]> {
    await this.ready(path);
    const styled = this.inWeb(path, line, column);
    const rules = styled && this.web?.definition(path, styled.offset, styled.draft);
    if (rules && rules.length > 0) return rules;
    if (hasHelpers(path)) return this.helpers.definition(path, line, column);
    const at = { line, column };
    const size = (site: Location['range']) =>
      (site.end.line - site.start.line) * 1000 + site.end.column - site.start.column;
    const found = this.store.wiresFrom(path).flatMap((wire) => {
      const site = wire.sites.find((s) => contains(s, at));
      return site ? [{ wire, size: size(site) }] : [];
    });
    // In `Shop().add()`, a pointer on `Shop` means the class.
    const smallest = Math.min(...found.map((f) => f.size));
    const places = found.filter((f) => f.size === smallest).flatMap((f) => this.placeOf(f.wire.to) ?? []);
    if (places.length > 0) return places;
    const own = this.boxesOf(path).find((box) => contains(box.nameRange, at));
    return own ? [{ path, range: own.nameRange }] : [];
  }

  async references(path: ProjectPath, line: number, column: number): Promise<Location[]> {
    await this.ready(path);
    await this.settle();
    const styled = this.inWeb(path, line, column);
    const uses = styled && !styled.draft && this.web?.references(path, styled.offset);
    if (uses) return uses;
    const places = hasHelpers(path) ? this.helpers.references(path, line, column) : [];
    const [made] = await this.definition(path, line, column);
    const id = made && this.boxNamedAt(made);
    if (made && id) {
      if (places.length === 0) places.push(made);
      // Other packages have their own settings, and the graph knows about them too.
      for (const wire of this.store.wires.values()) {
        if (wire.to !== id) continue;
        const from = pathOfSymbol(wire.from);
        for (const site of wire.sites) {
          const range = isScript(from) && isScript(path) ? this.lastName(from, site) : site;
          const isKnown = places.some(
            (p) => p.path === from && (sameRange(p.range, range) || contains(site, p.range.start)),
          );
          if (!isKnown) places.push({ path: from, range });
        }
      }
    }
    return places;
  }

  async complete(path: ProjectPath, line: number, column: number): Promise<Completion[]> {
    if (!hasHelpers(path)) return [];
    await this.ready(path);
    return this.helpers.complete(path, line, column);
  }

  async diagnostics(path: ProjectPath): Promise<Diagnostic[]> {
    await this.ready(path);
    if (hasHelpers(path)) return this.helpers.diagnostics(path);
    const problem = this.store.files.get(path)?.problem;
    const line = Number(/^Line (\d+)/.exec(problem ?? '')?.[1] ?? 0);
    if (!problem || line === 0) return [];
    const range = { start: { line, column: 0 }, end: { line, column: 200 } };
    return [
      {
        path,
        range,
        severity: 'error',
        message: problem.replace(/^Line \d+: /, ''),
        source: languageCalled(languageOf(path))?.title ?? PRODUCT.name,
      },
    ];
  }

  /** Where a place is for pages and styles, with the text that isn't saved yet if there is one. */
  private inWeb(path: ProjectPath, line: number, column: number) {
    const draft = this.draftTexts.get(path);
    const at = this.web?.place(path, { line, column }, draft, (text) => {
      const files = this.trees.get(languageOf(path, text));
      const parse = files?.web && this.parsers.get(languageOf(path, text));
      if (parse) return files.read(path, parse(text)).module;
      const source = parseSource(this.scripts.absolute(path), text);
      return { script: readUses(path, source, readOutline(path, source)) };
    });
    return at;
  }

  /** The language helpers need every file, because types come from anywhere. */
  private async ready(path: ProjectPath) {
    void this.settle();
    await this.allRead;
    if (this.toRead.has(path)) await this.settle();
    if (!this.scripts.hasLibraries && isScript(path)) {
      this.scripts.setLibraries(await this.assets.typeLibraries().catch(() => new Map()));
    }
  }
  private boxesOf(path: ProjectPath): SymbolNode[] {
    const file = this.store.files.get(path);
    return (
      this.draftBoxes.get(path) ?? (file?.symbols ?? []).flatMap((id) => this.store.symbols.get(id) ?? [])
    );
  }
  private placeOf(id: SymbolId): Location | undefined {
    const box = this.store.symbols.get(id);
    return box && { path: box.path, range: box.nameRange };
  }
  private boxNamedAt({ path, range }: Location): SymbolId | undefined {
    return this.boxesOf(path).find((box) => contains(box.nameRange, range.start))?.id;
  }
  private wordAt(path: ProjectPath, line: number, column: number) {
    const at = { line, column };
    const sites = this.store.wiresFrom(path).flatMap((wire) => wire.sites.filter((s) => contains(s, at)));
    sites.sort((a, b) => (contains(a, b.start) && contains(a, b.end) ? 1 : -1));
    if (sites[0]) return sites[0];
    return this.boxesOf(path).find((box) => contains(box.nameRange, at))?.nameRange;
  }
  /** `add` in `cart.add`, because that's the name someone looks for. */
  private lastName(path: ProjectPath, site: Location['range']): Location['range'] {
    const text = this.scripts.files.get(path)?.source.text;
    if (!text || site.start.line !== site.end.line) return site;
    const said = (text.split('\n')[site.start.line - 1] ?? '').slice(site.start.column, site.end.column);
    const name = /[\p{L}\p{N}_$]+$/u.exec(said)?.[0];
    if (!name) return site;
    return { start: { line: site.end.line, column: site.end.column - name.length }, end: site.end };
  }
}

const isSettings = (path: ProjectPath) => isConfigFile(path) || isLanguageSettings(path);

/** Vue and Svelte get their answers from the graph, like Python. Their markup needs tools of its own. */
const hasHelpers = (path: ProjectPath) => isScript(path) && !isSingleFile(path);

/** Some code sends the type checker in circles. That's never a reason to stop reading. */
function quietly<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}

/**
 * What an editor asks while someone types: what is this, where is it made, what can I write here,
 * what's wrong. Uses the project's own settings and installed types, and sees unsaved text.
 */
import ts from 'typescript-api';
import type { Completion, Diagnostic, Location, ProjectPath, Range } from '../../../shared';
import { Lines, shorten } from '../text';
import { LIBRARY_FOLDER, type ScriptProject } from './project';
import type { ScriptConfig } from './resolve';
import { isSingleFile, singleOf } from './single';

interface Draft {
  text: string;
  version: number;
  specs: string[];
  source?: ts.SourceFile;
}
interface Helper {
  service: ts.LanguageService;
  config: ScriptConfig | null;
  lastUsed: number;
}
/** Projects with many configs keep only the ones in use. */
const MOST_HELPERS = 3;
const MOST_COMPLETIONS = 300;

export interface ScriptHover {
  range: Range;
  code: string;
  doc?: string;
}

export class ScriptHelpers {
  private drafts = new Map<ProjectPath, Draft>();
  private helpers = new Map<string, Helper>();
  private broken = new Map<string, { version: string; source: ts.SourceFile }>();
  private names = new Map<string, { version: string; names: string[] }>();
  /** Goes up when unsaved text imports something else. */
  private imports = 0;
  private changes = 0;
  private clock = 0;

  constructor(private project: ScriptProject) {}

  setDraft(path: ProjectPath, text: string | null) {
    const before = this.drafts.get(path);
    if (text === null) {
      if (!this.drafts.delete(path)) return;
    } else {
      if (before?.text === text) return;
      const specs = ts.preProcessFile(text, true, true).importedFiles.map((file) => file.fileName);
      if (specs.join('\n') !== before?.specs.join('\n')) this.imports++;
      this.drafts.set(path, { text, version: (before?.version ?? 0) + 1, specs });
    }
    this.changes++;
  }
  /** The text that lines and columns are counted in: unsaved when there is any. */
  textOf(path: ProjectPath): string | undefined {
    return this.drafts.get(path)?.text ?? this.project.files.get(path)?.text;
  }

  // The service behind it

  private helperFor(path: ProjectPath): Helper {
    const config = this.project.resolver.configFor(path);
    const key = config?.path ?? '';
    let helper = this.helpers.get(key);
    // A changed tsconfig gives a new config object.
    if (helper && helper.config !== config) {
      helper.service.dispose();
      helper = undefined;
    }
    if (!helper) {
      helper = {
        service: ts.createLanguageService(this.host(config), this.registry(config)),
        config,
        lastUsed: 0,
      };
      this.helpers.set(key, helper);
    }
    helper.lastUsed = ++this.clock;
    if (this.helpers.size > MOST_HELPERS) {
      const [oldest] = [...this.helpers].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      if (oldest) {
        oldest[1].service.dispose();
        this.helpers.delete(oldest[0]);
      }
    }
    return helper;
  }

  private optionsFor(config: ScriptConfig | null): ts.CompilerOptions {
    const own = config?.options ?? {};
    const hasTypeScript = [...this.project.files.keys()].some((path) => /\.[mc]?tsx?$/.test(path));
    return {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      esModuleInterop: true,
      // Without a config nobody chose to be strict.
      strict: config ? undefined : false,
      ...own,
      // One syntax tree serves the graph and the helpers, and these change what is in it.
      jsx: own.jsx === ts.JsxEmit.ReactJSXDev ? ts.JsxEmit.ReactJSX : (own.jsx ?? ts.JsxEmit.ReactJSX),
      importHelpers: undefined,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowJs: own.allowJs ?? !hasTypeScript,
      allowImportingTsExtensions: true,
      resolveJsonModule: true,
      noEmit: true,
      composite: undefined,
      incremental: undefined,
      declaration: undefined,
      declarationMap: undefined,
      emitDeclarationOnly: undefined,
      tsBuildInfoFile: undefined,
      outDir: undefined,
      rootDir: undefined,
      skipLibCheck: true,
      skipDefaultLibCheck: true,
      // Named one by one in `filesFor`, for the same reason as in the project itself.
      noResolve: true,
      types: [],
      noLib: this.project.hasLibraries ? own.noLib : true,
    };
  }

  /** The files a config is about, the project files those import, and the types they use. */
  private filesFor(config: ScriptConfig | null): string[] {
    const { project } = this;
    const known = this.names.get(config?.path ?? '');
    const version = `${project.version}:${this.imports}`;
    if (known?.version === version) return known.names;
    const paths = new Set<ProjectPath>();
    for (const path of project.files.keys()) if (project.resolver.configFor(path) === config) paths.add(path);
    const packages = new Set<string>();
    for (const path of paths) {
      for (const spec of this.drafts.get(path)?.specs ?? project.files.get(path)?.specs ?? []) {
        const found = project.resolver.resolve(path, spec);
        if (found.kind === 'project' && project.files.has(found.path)) paths.add(found.path);
        else if (found.kind === 'package' && found.types) packages.add(found.types.resolvedFileName);
      }
    }
    // Older versions of TypeScript used every installed @types package, and most projects count on it.
    const folder = `${project.root}/${config?.folder ?? ''}`.replace(/\/$/, '');
    const wanted = config?.options.types?.filter((name) => name !== '*');
    const isAll = !wanted || config?.options.types?.includes('*');
    for (const name of isAll ? project.resolver.allGlobalTypes(folder) : wanted) {
      const file = project.resolver.globalTypes(`${folder}/x`, name);
      if (file) packages.add(file);
    }
    const names = [...[...paths].map((path) => project.absolute(path)), ...project.withNeeds(packages)];
    this.names.set(config?.path ?? '', { version, names });
    return names;
  }

  private host(config: ScriptConfig | null): ts.LanguageServiceHost {
    const { project } = this;
    const options = this.optionsFor(config);
    return {
      getCompilationSettings: () => options,
      getProjectVersion: () => `${project.version}:${this.changes}`,
      getScriptFileNames: () => this.filesFor(config),
      getScriptVersion: (name) => {
        const path = project.toProject(name);
        if (path === undefined) return '1';
        const draft = this.drafts.get(path);
        return draft ? `draft ${draft.version}` : String(project.files.get(path)?.version ?? 0);
      },
      getScriptSnapshot: (name) => {
        const path = project.toProject(name);
        const text = path === undefined ? project.textOf(name) : project.codeOf(path, this.textOf(path));
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => project.root,
      getDefaultLibFileName: (settings) => `${LIBRARY_FOLDER}/${ts.getDefaultLibFileName(settings)}`,
      useCaseSensitiveFileNames: () => true,
      fileExists: (name) => project.exists(name),
      readFile: (name) => project.textOf(name),
      directoryExists: (name) => project.outside?.folderExists(name) ?? false,
      getDirectories: (name) => project.outside?.folders(name) ?? [],
      realpath: (name) => (project.toProject(name) ? name : (project.outside?.realPath(name) ?? name)),
      resolveModuleNameLiterals: (literals, containing) =>
        literals.map((literal) => ({ resolvedModule: project.resolveModule(containing, literal.text) })),
    };
  }

  /** Hands out the syntax trees that were already made for the graph, so nothing is parsed twice. */
  private registry(config: ScriptConfig | null): ts.DocumentRegistry {
    // The compiler notes in the tree itself where a file's JSX comes from.
    const { project } = this;
    const isShared = (config?.options.jsxImportSource ?? 'react') === this.project.jsxSource;
    const get = (name: string, snapshot: ts.IScriptSnapshot, version: string): ts.SourceFile => {
      const path = this.project.toProject(name);
      const text = () => snapshot.getText(0, snapshot.getLength());
      const parse = () => {
        const source = ts.createSourceFile(name, text(), ts.ScriptTarget.Latest, true);
        (source as { version?: string }).version = version;
        return source;
      };
      if (path === undefined) {
        const source = this.project.sourceOf(name) ?? parse();
        (source as { version?: string }).version = version;
        return source;
      }
      const draft = this.drafts.get(path);
      if (draft && version === `draft ${draft.version}`) {
        if (!isShared) return parse();
        draft.source ??= parse();
        return draft.source;
      }
      const file = this.project.files.get(path);
      const isWhole = file && file.source.text === (singleOf(file.source) ? project.codeOf(path) : file.text);
      if (file && isShared && isWhole) {
        (file.source as { version?: string }).version = version;
        return file.source;
      }
      // Half-written code: the graph holds on to an older tree, but here the real text counts.
      const key = `${config?.path ?? ''}\u0000${path}`;
      const known = this.broken.get(key);
      if (known?.version === version) return known.source;
      const source = parse();
      this.broken.set(key, { version, source });
      return source;
    };
    const acquire = (name: string, snapshot: ts.IScriptSnapshot, version: string) =>
      get(name, snapshot, version);
    return {
      acquireDocument: (name, _settings, snapshot, version) => acquire(name, snapshot, version),
      acquireDocumentWithKey: (name, _path, _host, _key, snapshot, version) =>
        acquire(name, snapshot, version),
      updateDocument: (name, _settings, snapshot, version) => acquire(name, snapshot, version),
      updateDocumentWithKey: (name, _path, _host, _key, snapshot, version) =>
        acquire(name, snapshot, version),
      getKeyForCompilationSettings: () => 'shared' as ts.DocumentRegistryBucketKey,
      releaseDocument: () => {},
      releaseDocumentWithKey: () => {},
      reportStats: () => '',
    };
  }

  /** Runs a question about one place. Answers nothing when the file isn't known. */
  private at<T>(
    path: ProjectPath,
    line: number,
    column: number,
    ask: (service: ts.LanguageService, name: string, offset: number, lines: Lines) => T,
  ): T | undefined {
    const text = this.textOf(path);
    if (text === undefined || !this.project.files.has(path)) return undefined;
    const lines = new Lines(text);
    const { service } = this.helperFor(path);
    return ask(service, this.project.absolute(path), lines.offset({ line, column }), lines);
  }

  // Questions

  hover(path: ProjectPath, line: number, column: number): ScriptHover | undefined {
    return this.at(path, line, column, (service, name, offset, lines) => {
      const info = service.getQuickInfoAtPosition(name, offset);
      if (!info) return undefined;
      const code = ts
        .displayPartsToString(info.displayParts)
        .replace(/^\(alias\) /, '')
        .replace(/\nimport [\s\S]*$/, '')
        .trim();
      if (!code) return undefined;
      const said = ts.displayPartsToString(info.documentation);
      const tags = (info.tags ?? [])
        .filter((tag) => ['param', 'returns', 'deprecated', 'example'].includes(tag.name))
        .map((tag) => `@${tag.name} ${ts.displayPartsToString(tag.text)}`.trim());
      const doc = [said, ...tags].filter(Boolean).join('\n\n');
      return {
        range: lines.range(info.textSpan.start, info.textSpan.start + info.textSpan.length),
        code: shorten(code, 1200),
        doc: doc ? shorten(doc, 2000) : undefined,
      };
    });
  }

  private location(name: string, span: ts.TextSpan): Location | undefined {
    const { root } = this.project;
    if (!name.startsWith(`${root}/`)) return undefined;
    const path = this.project.toProject(name) ?? name.slice(root.length + 1);
    const text = this.textOf(path) ?? this.project.outside?.read(name);
    if (text === undefined) return undefined;
    // Behind the end of a Vue file stands what was added for the compiler: that's the file as a whole.
    if (span.start >= text.length && isSingleFile(path)) {
      const start = { line: 1, column: 0 };
      return { path, range: { start, end: start } };
    }
    return { path, range: new Lines(text).range(span.start, span.start + span.length) };
  }

  definition(path: ProjectPath, line: number, column: number): Location[] {
    return (
      this.at(path, line, column, (service, name, offset) => {
        const found = service.getDefinitionAtPosition(name, offset) ?? [];
        return found.flatMap((d) => this.location(d.fileName, d.textSpan) ?? []);
      }) ?? []
    );
  }

  references(path: ProjectPath, line: number, column: number): Location[] {
    return (
      this.at(path, line, column, (service, name, offset) => {
        const found = service.getReferencesAtPosition(name, offset) ?? [];
        return found
          .filter((r) => !r.fileName.includes('/node_modules/'))
          .flatMap((r) => this.location(r.fileName, r.textSpan) ?? []);
      }) ?? []
    );
  }

  complete(path: ProjectPath, line: number, column: number): Completion[] {
    return (
      this.at(path, line, column, (service, name, offset) => {
        const text = this.textOf(path) ?? '';
        const typed = (
          /[\p{L}\p{N}_$]*$/u.exec(text.slice(Math.max(0, offset - 80), offset))?.[0] ?? ''
        ).toLowerCase();
        const found = service.getCompletionsAtPosition(name, offset, {
          includeCompletionsWithInsertText: true,
          includeCompletionsForModuleExports: false,
          includeSymbol: true,
        });
        if (!found) return [];
        const matches = found.entries.filter((entry) => {
          if (entry.kind === ts.ScriptElementKind.warning) return false;
          return !typed || fits(entry.name.toLowerCase(), typed);
        });
        const rank = (entry: ts.CompletionEntry) => (entry.name.toLowerCase().startsWith(typed) ? 0 : 1);
        matches.sort(
          (a, b) => rank(a) - rank(b) || compare(a.sortText, b.sortText) || compare(a.name, b.name),
        );
        const checker = service.getProgram()?.getTypeChecker();
        const source = service.getProgram()?.getSourceFile(name);
        return matches.slice(0, MOST_COMPLETIONS).map((entry, index): Completion => {
          let detail: string | undefined;
          const { symbol } = entry;
          if (index < 40 && symbol && checker && source) {
            detail = this.typeOf(checker, symbol, source);
          }
          return {
            label: entry.name,
            kind: KINDS[entry.kind] ?? 'text',
            detail,
            insert: entry.insertText && entry.insertText !== entry.name ? entry.insertText : undefined,
            sort: `${rank(entry)}${entry.sortText}`,
          };
        });
      }) ?? []
    );
  }
  private typeOf(checker: ts.TypeChecker, symbol: ts.Symbol, source: ts.SourceFile): string | undefined {
    try {
      const real = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      if (!(real.flags & ts.SymbolFlags.Value)) return undefined;
      const text = checker.typeToString(checker.getTypeOfSymbolAtLocation(real, source));
      return text === 'any' ? undefined : shorten(text.replace(/\s+/g, ' '), 80);
    } catch {
      return undefined;
    }
  }

  diagnostics(path: ProjectPath): Diagnostic[] {
    const text = this.textOf(path);
    if (text === undefined || !this.project.files.has(path)) return [];
    const { service } = this.helperFor(path);
    const name = this.project.absolute(path);
    const lines = new Lines(text);
    const syntax = service.getSyntacticDiagnostics(name);
    // With broken syntax, every other complaint is only noise.
    const meaning = syntax.length > 0 ? [] : service.getSemanticDiagnostics(name);
    const advice = syntax.length > 0 ? [] : service.getSuggestionDiagnostics(name);
    const isInstalled = this.project.resolver.hasPackages(path);
    const source = service.getProgram()?.getSourceFile(name);
    const found: Diagnostic[] = [];
    for (const d of [...syntax, ...meaning, ...advice]) {
      if (d.start === undefined) continue;
      if (!isInstalled && source && blamesMissingPackages(d, source)) continue;
      const isHint =
        d.category === ts.DiagnosticCategory.Suggestion || d.category === ts.DiagnosticCategory.Message;
      if (isHint && !d.reportsUnnecessary && !d.reportsDeprecated) continue;
      found.push({
        path,
        range: lines.range(d.start, d.start + Math.max(d.length ?? 0, 1)),
        severity: isHint
          ? 'hint'
          : d.reportsUnnecessary || d.category === ts.DiagnosticCategory.Warning
            ? 'warning'
            : 'error',
        message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
        source: 'TypeScript',
        code: String(d.code),
      });
    }
    return found;
  }
}

/** Every typed letter appears in order, and the first one starts a word. */
function fits(name: string, typed: string): boolean {
  if (name.includes(typed)) return true;
  if (name[0] !== typed[0]) return false;
  let at = 0;
  for (const char of name) if (char === typed[at]) at++;
  return at === typed.length;
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Complaints that only say a package's types aren't here, directly or as a result. */
const FROM_MISSING_PACKAGES = new Set([
  2304, 2305, 2307, 2347, 2503, 2580, 2581, 2582, 2584, 2591, 2592, 2593, 2686, 2688, 2694, 2741, 2792, 2867,
  2868, 2874, 2875, 7005, 7006, 7016, 7017, 7019, 7026, 7031, 7034, 7053, 17004, 18046,
]);
function blamesMissingPackages(d: ts.Diagnostic, source: ts.SourceFile): boolean {
  // An unknown name is still a mistake, unless it's one that tools and packages bring along.
  if (d.code === 2304 || d.code === 2503) {
    const name = source.text.slice(d.start ?? 0, (d.start ?? 0) + (d.length ?? 0));
    return /^(process|require|module|exports|Buffer|global|__dirname|__filename|describe|it|test|expect|jest|vi|beforeEach|afterEach|beforeAll|afterAll|React|JSX|NodeJS|\$|jQuery)$/.test(
      name,
    );
  }
  if (d.code === 2307) return !/^['"][./#]/.test(source.text.slice(d.start ?? 0));
  if (FROM_MISSING_PACKAGES.has(d.code)) return true;
  // `import.meta.env` comes from the bundler's types.
  if (
    d.code === 2339 &&
    source.text.slice(Math.max(0, (d.start ?? 0) - 12), d.start).endsWith('import.meta.')
  )
    return true;
  // Without React's types, `key` and `children` look like props nobody asked for.
  if (d.code !== 2322 && d.code !== 2559 && d.code !== 2769) return false;
  let isInTag = false;
  const look = (node: ts.Node) => {
    if ((d.start ?? 0) < node.pos || (d.start ?? 0) >= node.end) return;
    if (ts.isJsxOpeningLikeElement(node)) isInTag = true;
    ts.forEachChild(node, look);
  };
  look(source);
  return isInTag;
}

/** TypeScript's names for things, in the words an editor's list uses. */
const KINDS: Record<string, string> = {
  function: 'function',
  'local function': 'function',
  method: 'method',
  construct: 'method',
  call: 'method',
  property: 'property',
  getter: 'property',
  setter: 'property',
  accessor: 'property',
  index: 'property',
  'JSX attribute': 'property',
  const: 'constant',
  let: 'variable',
  var: 'variable',
  'local var': 'variable',
  parameter: 'variable',
  using: 'variable',
  'await using': 'variable',
  class: 'class',
  'local class': 'class',
  interface: 'interface',
  type: 'type',
  'type parameter': 'type',
  'primitive type': 'type',
  enum: 'enum',
  'enum member': 'constant',
  module: 'namespace',
  'external module name': 'namespace',
  alias: 'variable',
  keyword: 'keyword',
  string: 'text',
};

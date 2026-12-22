/**
 * All TypeScript and JavaScript files of a project in one program, so a call in one package can be
 * followed into another. Each file keeps the syntax tree of its last version without syntax
 * problems: half-written code never tears the blueprint apart.
 */
import ts from 'typescript-api';
import type { ProjectPath } from '../../../shared';
import { extensionOf } from '../../../shared';
import { Slice } from '../slices';
import { type Outline, parseSource, readOutline } from './outline';
import { absoluteJoin, type OutsideFiles, Resolver } from './resolve';
import { isSingleFile, splitSingle } from './single';

export interface ScriptFile {
  path: ProjectPath;
  /** What's on disk now. */
  text: string;
  version: number;
  /** The last version that reads well, or the newest when none ever did. */
  source: ts.SourceFile;
  outline: Outline;
  problem?: string;
  /** Names of everything it imports, as written. */
  specs: string[];
}

export interface ParsedScript {
  file: ScriptFile;
  /** The syntax tree is the one from before: same text, or too broken to use. */
  isKept: boolean;
  /** Something that other files may be able to notice is written differently. */
  isReshaped: boolean;
}

export const LIBRARY_FOLDER = '/type-libraries';
/** Parsed once and shared by every project that is opened. */
const librarySources = new Map<string, ts.SourceFile>();

const readLibrary = (file: string, text: string): ts.SourceFile => {
  const source = ts.createSourceFile(`${LIBRARY_FOLDER}/${file}`, text, ts.ScriptTarget.ESNext, false);
  (source as { version?: string }).version = '1';
  librarySources.set(file, source);
  return source;
};
/** Reads the type libraries ahead of time. That's half a second nobody has to wait for later. */
export async function readLibraries(libraries: ReadonlyMap<string, string>): Promise<void> {
  const slice = new Slice();
  for (const [file, text] of libraries) {
    if (!librarySources.has(file)) readLibrary(file, text);
    await slice.rest();
  }
}

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  allowJs: true,
  checkJs: false,
  noEmit: true,
  strict: false,
  skipLibCheck: true,
  skipDefaultLibCheck: true,
  esModuleInterop: true,
  allowImportingTsExtensions: true,
  experimentalDecorators: true,
  maxNodeModuleJsDepth: 0,
  types: [],
  // Every file is named up front. Following imports one inside the other runs out of stack when
  // they form a long chain, and takes longer.
  noResolve: true,
};
/** Types of packages are worth having, but not at any price. */
const MOST_OUTSIDE = 4000;

export class ScriptProject {
  readonly files = new Map<ProjectPath, ScriptFile>();
  readonly resolver: Resolver;
  private program: ts.Program | undefined;
  private outsideSources = new Map<string, ts.SourceFile | null>();
  /** What a file outside the project asks for in turn. */
  private outsideNeeds = new Map<string, string[]>();
  private outsideNames: string[] | undefined;
  private libraries: Map<string, string> | undefined;
  private stale = true;
  /** Goes up with every change to any file. */
  version = 0;
  private host: ts.CompilerHost;

  constructor(
    readonly root: string,
    readonly outside?: OutsideFiles,
  ) {
    this.resolver = new Resolver(root, outside);
    this.host = {
      getSourceFile: (name) => this.sourceOf(name),
      getDefaultLibFileName: () => `${LIBRARY_FOLDER}/lib.esnext.full.d.ts`,
      getDefaultLibLocation: () => LIBRARY_FOLDER,
      getCurrentDirectory: () => root,
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      writeFile: () => {},
      fileExists: (name) => this.exists(name),
      readFile: (name) => this.textOf(name),
      directoryExists: (name) => outside?.folderExists(name) ?? false,
      getDirectories: () => [],
      realpath: (name) => (this.toProject(name) ? name : (outside?.realPath(name) ?? name)),
      resolveModuleNameLiterals: (literals, containing) =>
        literals.map((literal) => ({ resolvedModule: this.resolveModule(containing, literal.text) })),
    };
  }

  setLibraries(libraries: Map<string, string>) {
    this.libraries = libraries.size > 0 ? libraries : undefined;
    this.version++;
    this.stale = true;
  }
  /** `react`, `preact`, `solid-js`: where the project's JSX comes from. */
  get jsxSource(): string {
    return this.resolver.jsxSource;
  }
  get hasLibraries() {
    return this.libraries !== undefined;
  }

  // Files

  absolute(path: ProjectPath): string {
    return isSingleFile(path) ? `${this.root}/${path}.ts` : `${this.root}/${path}`;
  }
  toProject(name: string): ProjectPath | undefined {
    if (!name.startsWith(`${this.root}/`)) return undefined;
    const path = name.slice(this.root.length + 1);
    if (this.files.has(path)) return path;
    const single = path.slice(0, -3);
    return isSingleFile(single) && this.files.has(single) ? single : undefined;
  }

  /** Reads a file's new text without taking it in yet. */
  parse(path: ProjectPath, text: string): ParsedScript {
    const before = this.files.get(path);
    if (before && before.text === text) return { file: before, isKept: true, isReshaped: false };
    const version = (before?.version ?? 0) + 1;
    const source = parseSource(this.absolute(path), text);
    const outline = readOutline(path, source);
    const { problem } = outline;
    if (problem !== undefined && before && !before.outline.problem) {
      return { file: { ...before, text, version, problem }, isKept: true, isReshaped: false };
    }
    return {
      file: { path, text, version, source, outline, problem, specs: importsIn(source) },
      isKept: false,
      isReshaped: before?.outline.shape !== outline.shape,
    };
  }
  take({ file, isKept }: ParsedScript) {
    const before = this.files.get(file.path);
    if (before === file) return;
    if (before?.specs.join('\n') !== file.specs.join('\n')) this.outsideNames = undefined;
    this.files.set(file.path, file);
    this.version++;
    if (!isKept) this.stale = true;
  }

  /**
   * What other files can see of this one: the type of everything at its top and in its classes.
   * Two of these tell whether a change can matter anywhere else.
   */
  signatures(path: ProjectPath): Map<string, string> {
    const found = new Map<string, string>();
    const file = this.files.get(path);
    if (!file) return found;
    const checker = this.checker();
    const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseFullyQualifiedType;
    const { boxes, visible } = file.outline;
    for (const [node, box] of boxes) {
      const text = visible.get(box.id);
      if (text === undefined || found.has(box.id)) continue;
      let type = '';
      if (box.kind !== 'type') {
        const symbol = this.symbolOf(checker, node);
        if (symbol) type = checker.typeToString(checker.getTypeOfSymbol(symbol), undefined, flags);
      }
      // Names a type mentions can be read from the text; what's worked out can't.
      found.set(box.id, type === '' || box.kind === 'class' ? `${text} ${type}` : type);
    }
    found.set('', file.outline.handsOut);
    return found;
  }
  private symbolOf(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
    const { name } = node as { name?: ts.Node };
    return (name && checker.getSymbolAtLocation(name)) ?? (node as { symbol?: ts.Symbol }).symbol;
  }

  remove(path: ProjectPath) {
    if (!this.files.delete(path)) return;
    this.version++;
    this.stale = true;
  }

  // The program

  /** The checker for the current files. Making it takes a moment after a change. */
  checker(): ts.TypeChecker {
    if (!this.program || this.stale) {
      this.program = ts.createProgram({
        rootNames: [...[...this.files.keys()].map((path) => this.absolute(path)), ...this.packageFiles()],
        options: { ...OPTIONS, jsxImportSource: this.jsxSource, noLib: !this.libraries },
        host: this.host,
        oldProgram: this.program,
      });
      this.stale = false;
    }
    return this.program.getTypeChecker();
  }
  /** Imports may lead somewhere else now that files came or went. */
  forgetImports() {
    this.program = undefined;
    this.outsideNames = undefined;
    this.version++;
    this.stale = true;
  }

  /** Type files of every package the project imports, and what those need themselves. */
  packageFiles(): string[] {
    if (!this.outside) return [];
    if (!this.outsideNames) {
      const start = new Set<string>();
      for (const file of this.files.values()) {
        for (const spec of file.specs) {
          const found = this.resolver.resolve(file.path, spec);
          if (found.kind === 'package' && found.types) start.add(found.types.resolvedFileName);
        }
      }
      this.outsideNames = this.withNeeds(start);
    }
    return this.outsideNames;
  }
  /** Adds everything these files lead to, one after the other instead of one inside the other. */
  withNeeds(start: Iterable<string>): string[] {
    const found = new Set(start);
    for (const name of found) {
      if (found.size > MOST_OUTSIDE) break;
      let needs = this.outsideNeeds.get(name);
      if (!needs) {
        needs = this.needsOf(name);
        this.outsideNeeds.set(name, needs);
      }
      for (const need of needs) found.add(need);
    }
    return [...found].filter((name) => this.toProject(name) === undefined);
  }
  private needsOf(name: string): string[] {
    const text = this.outside?.read(name);
    if (text === undefined) return [];
    const info = ts.preProcessFile(text, true, false);
    const folder = name.slice(0, name.lastIndexOf('/'));
    const needs: string[] = [];
    for (const { fileName } of info.referencedFiles) {
      const path = absoluteJoin(folder, fileName);
      if (this.outside?.fileExists(path)) needs.push(path);
    }
    for (const { fileName } of info.importedFiles) {
      const types = this.resolver.typesFrom(name, fileName);
      if (types) needs.push(types.resolvedFileName);
    }
    for (const { fileName } of info.typeReferenceDirectives) {
      const types = this.resolver.globalTypes(name, fileName);
      if (types) needs.push(types);
    }
    return needs;
  }

  sourceOf(name: string): ts.SourceFile | undefined {
    const path = this.toProject(name);
    if (path !== undefined) return this.files.get(path)?.source;
    if (name.startsWith(`${LIBRARY_FOLDER}/`)) {
      const file = name.slice(LIBRARY_FOLDER.length + 1);
      const known = librarySources.get(file);
      if (known) return known;
      const text = this.libraries?.get(file);
      return text === undefined ? undefined : readLibrary(file, text);
    }
    const known = this.outsideSources.get(name);
    if (known !== undefined) return known ?? undefined;
    const text = this.outside?.read(name);
    const source = text === undefined ? null : ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, false);
    if (source) (source as { version?: string }).version = '1';
    this.outsideSources.set(name, source);
    return source ?? undefined;
  }
  textOf(name: string): string | undefined {
    const path = this.toProject(name);
    if (path !== undefined) return this.codeOf(path);
    if (name.startsWith(`${LIBRARY_FOLDER}/`))
      return this.libraries?.get(name.slice(LIBRARY_FOLDER.length + 1));
    return this.outside?.read(name);
  }
  /** A file as the compiler sees it. */
  codeOf(path: ProjectPath, text = this.files.get(path)?.text): string | undefined {
    return text !== undefined && isSingleFile(path) ? splitSingle(path, text).code : text;
  }
  exists(name: string): boolean {
    if (this.toProject(name) !== undefined) return true;
    if (name.startsWith(`${LIBRARY_FOLDER}/`)) {
      return this.libraries?.has(name.slice(LIBRARY_FOLDER.length + 1)) ?? false;
    }
    return this.outside?.fileExists(name) ?? false;
  }

  resolveModule(containing: string, spec: string): ts.ResolvedModuleFull | undefined {
    const from = this.toProject(containing);
    if (from === undefined) {
      const found = this.resolver.typesFrom(containing, spec);
      return found;
    }
    const found = this.resolver.resolve(from, spec);
    if (found.kind === 'package') return found.types;
    if (found.kind !== 'project' || !this.files.has(found.path)) return undefined;
    const ext = isSingleFile(found.path) ? 'ts' : extensionOf(found.path);
    return {
      resolvedFileName: this.absolute(found.path),
      extension: (/\.d\.[mc]?ts$/.test(found.path) ? `.d.${ext}` : `.${ext}`) as ts.Extension,
      isExternalLibraryImport: false,
    };
  }

  /** Project files and packages a file imports. */
  importsOf(file: ScriptFile): { imports: ProjectPath[]; packages: string[] } {
    const imports = new Set<ProjectPath>();
    const packages = new Set<string>();
    for (const spec of file.specs) {
      const found = this.resolver.resolve(file.path, spec);
      if (found.kind === 'project' && found.path !== file.path) imports.add(found.path);
      else if (found.kind === 'package') packages.add(found.name);
    }
    return { imports: [...imports], packages: [...packages] };
  }
}

/** Every module a file asks for: imports, re-exports, `import()` and `require()`. */
function importsIn(source: ts.SourceFile): string[] {
  const specs = new Set<string>();
  const look = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      if (ts.isStringLiteral(node.moduleSpecifier)) specs.add(node.moduleSpecifier.text);
      return;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const { expression } = node.moduleReference;
      if (ts.isStringLiteral(expression)) specs.add(expression.text);
      return;
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      if (ts.isStringLiteral(node.argument.literal)) specs.add(node.argument.literal.text);
    }
    if (ts.isCallExpression(node)) {
      const [first] = node.arguments;
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isImport || isRequire) && first && ts.isStringLiteralLike(first)) specs.add(first.text);
    }
    ts.forEachChild(node, look);
  };
  look(source);
  return [...specs];
}

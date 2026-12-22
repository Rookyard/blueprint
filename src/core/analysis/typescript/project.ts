/**
 * All TypeScript and JavaScript files of a project in one program, so a call in one package can be
 * followed into another. Each file keeps the syntax tree of its last version without syntax
 * problems: half-written code never tears the blueprint apart.
 */
import ts from 'typescript-api';
import type { ProjectPath } from '../../../shared';
import { extensionOf } from '../../../shared';
import { type Outline, parseSource, readOutline } from './outline';
import { type OutsideFiles, Resolver } from './resolve';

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

export const LIBRARY_FOLDER = '/type-libraries';
/** Parsed once and shared by every project that is opened. */
const librarySources = new Map<string, ts.SourceFile>();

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
};

export class ScriptProject {
  readonly files = new Map<ProjectPath, ScriptFile>();
  readonly resolver: Resolver;
  private program: ts.Program | undefined;
  private outsideSources = new Map<string, ts.SourceFile | null>();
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
    return `${this.root}/${path}`;
  }
  toProject(name: string): ProjectPath | undefined {
    if (!name.startsWith(`${this.root}/`)) return undefined;
    const path = name.slice(this.root.length + 1);
    return this.files.has(path) ? path : undefined;
  }

  /** Takes in a file's new text. Says whether other files could notice the difference. */
  set(path: ProjectPath, text: string): { file: ScriptFile; shapeChanged: boolean } {
    const before = this.files.get(path);
    if (before && before.text === text) return { file: before, shapeChanged: false };
    const version = (before?.version ?? 0) + 1;
    const source = parseSource(this.absolute(path), text);
    const outline = readOutline(path, source);
    const { problem } = outline;
    const keepOld = problem !== undefined && before && !before.outline.problem;
    const file: ScriptFile = keepOld
      ? { ...before, text, version, problem }
      : { path, text, version, source, outline, problem, specs: importsIn(source) };
    this.files.set(path, file);
    this.version++;
    if (!keepOld) this.stale = true;
    return { file, shapeChanged: !keepOld && before?.outline.shape !== outline.shape };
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
        rootNames: [...this.files.keys()].map((path) => this.absolute(path)),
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
    this.version++;
    this.stale = true;
  }

  sourceOf(name: string): ts.SourceFile | undefined {
    const path = this.toProject(name);
    if (path !== undefined) return this.files.get(path)?.source;
    if (name.startsWith(`${LIBRARY_FOLDER}/`)) {
      const file = name.slice(LIBRARY_FOLDER.length + 1);
      const known = librarySources.get(file);
      if (known) return known;
      const text = this.libraries?.get(file);
      if (text === undefined) return undefined;
      const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, false);
      (source as { version?: string }).version = '1';
      librarySources.set(file, source);
      return source;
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
    if (path !== undefined) return this.files.get(path)?.text;
    if (name.startsWith(`${LIBRARY_FOLDER}/`))
      return this.libraries?.get(name.slice(LIBRARY_FOLDER.length + 1));
    return this.outside?.read(name);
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
    const ext = extensionOf(found.path);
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

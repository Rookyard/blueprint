/**
 * Finds the file behind an import. TypeScript's own way needs a disk it can read without waiting;
 * this one works from the list of project files, and also knows workspaces, path aliases and the
 * `#` names of package.json. Packages from node_modules go through TypeScript when there's a disk.
 */
import ts from 'typescript-api';
import type { ProjectPath } from '../../../shared';
import { baseName, extensionOf, folderOf } from '../../../shared';

/** Reading what's around the project: node_modules, also above the project's own folder. */
export interface OutsideFiles {
  /** All paths are absolute with forward slashes. */
  read(path: string): string | undefined;
  fileExists(path: string): boolean;
  folderExists(path: string): boolean;
  /** Names of the folders right inside a folder. */
  folders(path: string): string[];
  realPath(path: string): string;
}

export type Resolved =
  | { kind: 'project'; path: ProjectPath }
  | { kind: 'package'; name: string; types?: ts.ResolvedModuleFull }
  | { kind: 'missing' };

export interface ScriptConfig {
  /** Project path of the file, for example `packages/app/tsconfig.json`. */
  path: ProjectPath;
  folder: ProjectPath;
  options: ts.CompilerOptions;
  paths: Array<{ pattern: string; targets: string[]; base: ProjectPath }>;
  baseUrl?: ProjectPath;
  /** Start of the paths this config is for. Empty string is everything in its folder. */
  covers: string[];
}
interface Package {
  folder: ProjectPath;
  name?: string;
  json: Record<string, unknown>;
}

const EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'd.ts', 'json'];
const WRITTEN_AS: Record<string, string[]> = {
  js: ['ts', 'tsx', 'js', 'jsx', 'd.ts'],
  jsx: ['tsx', 'jsx'],
  mjs: ['mts', 'mjs', 'd.mts'],
  cjs: ['cts', 'cjs', 'd.cts'],
};
const CONFIG = /(^|\/)(tsconfig[^/]*|jsconfig)\.json$/;
export const isConfigFile = (path: string) => CONFIG.test(path) || baseName(path) === 'package.json';

export class Resolver {
  private files = new Set<ProjectPath>();
  private configs = new Map<ProjectPath, ScriptConfig>();
  private packages = new Map<ProjectPath, Package>();
  private byName = new Map<string, Package>();
  private cache = new Map<string, Resolved>();
  private nearest = new Map<ProjectPath, ScriptConfig | null>();
  private outsideCache = new Map<string, ts.ResolvedModuleFull | null>();
  private moduleCache: ts.ModuleResolutionCache | undefined;

  constructor(
    readonly root: string,
    readonly outside?: OutsideFiles,
  ) {}

  get jsxSource(): string {
    for (const { options } of this.configs.values())
      if (options.jsxImportSource) return options.jsxImportSource;
    return 'react';
  }
  setFiles(paths: Iterable<ProjectPath>) {
    this.files = new Set(paths);
    this.cache.clear();
  }
  has(path: ProjectPath) {
    return this.files.has(path);
  }
  /** Is any package installed around this project? Without one, missing types mean nothing. */
  hasPackages(from: ProjectPath): boolean {
    if (!this.outside) return false;
    for (let at = `${this.root}/${folderOf(from)}`.replace(/\/$/, ''); at.includes('/'); ) {
      if (this.outside.folderExists(`${at}/node_modules`)) return true;
      at = at.slice(0, at.lastIndexOf('/'));
    }
    return false;
  }

  /** The text of every tsconfig, jsconfig and package.json in the project. */
  setConfigs(texts: Map<ProjectPath, string>) {
    this.cache.clear();
    this.nearest.clear();
    this.outsideCache.clear();
    this.moduleCache = undefined;
    this.configs.clear();
    this.packages.clear();
    this.byName.clear();
    for (const [path, text] of texts) {
      if (baseName(path) !== 'package.json') continue;
      const json = readJson(path, text);
      if (!json) continue;
      const found: Package = {
        folder: folderOf(path),
        name: typeof json.name === 'string' ? json.name : undefined,
        json,
      };
      this.packages.set(found.folder, found);
      if (found.name && !this.byName.has(found.name)) this.byName.set(found.name, found);
    }
    for (const path of texts.keys()) {
      if (CONFIG.test(path)) this.configs.set(path, this.readConfig(path, texts));
    }
  }

  private readConfig(path: ProjectPath, texts: Map<ProjectPath, string>): ScriptConfig {
    const config: ScriptConfig = { path, folder: folderOf(path), options: {}, paths: [], covers: [] };
    const seen = new Set<string>();
    /** Fills in what's still missing, from a config and then from what it extends. */
    const add = (from: string, isOutside: boolean, first: boolean) => {
      if (seen.has(from) || seen.size > 20) return;
      seen.add(from);
      const text = isOutside ? this.outside?.read(from) : texts.get(from);
      const json = text === undefined ? undefined : readJson(from, text);
      if (!json) return;
      const folder = folderOf(from);
      const raw = (json.compilerOptions ?? {}) as Record<string, unknown>;
      const absolute = isOutside ? folder : folder === '' ? this.root : `${this.root}/${folder}`;
      const { options } = ts.convertCompilerOptionsFromJson(raw, absolute, baseName(from));
      config.options = { ...options, ...config.options };
      if (!isOutside) {
        if (config.baseUrl === undefined && typeof raw.baseUrl === 'string') {
          config.baseUrl = join(folder, raw.baseUrl) ?? undefined;
        }
        if (config.paths.length === 0 && raw.paths && typeof raw.paths === 'object') {
          const base = typeof raw.baseUrl === 'string' ? (join(folder, raw.baseUrl) ?? folder) : folder;
          config.paths = Object.entries(raw.paths).map(([pattern, targets]) => ({
            pattern,
            targets: Array.isArray(targets) ? targets.filter((t) => typeof t === 'string') : [],
            base: typeof raw.baseUrl === 'string' ? base : (config.baseUrl ?? base),
          }));
        }
        if (config.covers.length === 0) {
          const files = Array.isArray(json.files) ? json.files : undefined;
          const include = Array.isArray(json.include) ? json.include : undefined;
          const all = [...(files ?? []), ...(include ?? (files ? [] : ['']))];
          config.covers = all
            .filter((entry) => typeof entry === 'string')
            .map((entry) => join(folder, entry.replace(/\/?[^/]*[*?].*$/, '')) ?? '');
          if (all.length === 0 && first) config.covers = [];
        }
      }
      const parents = Array.isArray(json.extends) ? [...json.extends].reverse() : [json.extends];
      for (const parent of parents) {
        if (typeof parent !== 'string') continue;
        if (parent.startsWith('.')) {
          const at = isOutside ? absoluteJoin(folder, parent) : join(folder, parent);
          if (at === null) continue;
          const exists = (p: string) => (isOutside ? this.outside?.fileExists(p) : texts.has(p));
          const found = [at, `${at}.json`, `${at}/tsconfig.json`].find(exists);
          if (found) add(found, isOutside, false);
          continue;
        }
        const own = this.byName.get(packageName(parent));
        if (own) {
          const at = join(own.folder, parent.slice(packageName(parent).length + 1) || 'tsconfig.json');
          const found = at ? [at, `${at}.json`, `${at}/tsconfig.json`].find((p) => texts.has(p)) : undefined;
          if (found) add(found, false, false);
          continue;
        }
        for (let at = absolute; this.outside && at.includes('/'); at = at.slice(0, at.lastIndexOf('/'))) {
          const base = `${at}/node_modules/${parent}`;
          const found = [base, `${base}.json`, `${base}/tsconfig.json`].find((p) =>
            this.outside?.fileExists(p),
          );
          if (found) {
            add(found, true, false);
            break;
          }
        }
      }
    };
    add(path, false, true);
    return config;
  }

  /** The config that decides about a file: the closest one, or the one it points to. */
  configFor(path: ProjectPath): ScriptConfig | null {
    const folder = folderOf(path);
    const known = this.nearest.get(path);
    if (known !== undefined) return known;
    let found: ScriptConfig | null = null;
    for (let at = folder; ; at = folderOf(at)) {
      const prefix = at === '' ? '' : `${at}/`;
      const main = this.configs.get(`${prefix}tsconfig.json`) ?? this.configs.get(`${prefix}jsconfig.json`);
      const others = [...this.configs.values()].filter((c) => c.folder === at && c !== main);
      if (main || others.length > 0) {
        const score = (config: ScriptConfig) =>
          Math.max(-1, ...config.covers.map((start) => (inside(path, start) ? start.length : -1)));
        const candidates = [...(main ? [main] : []), ...others];
        candidates.sort((a, b) => score(b) - score(a));
        const best = candidates[0];
        if (best && score(best) >= 0) {
          found = main && score(main) === score(best) ? main : best;
          break;
        }
        if (main) {
          found = main;
          break;
        }
      }
      if (at === '') break;
    }
    this.nearest.set(path, found);
    return found;
  }

  resolve(from: ProjectPath, spec: string): Resolved {
    const config = this.configFor(from);
    const key = `${folderOf(from)}\u0000${config?.path ?? ''}\u0000${spec}`;
    const known = this.cache.get(key);
    if (known) return known;
    const found = this.find(
      from,
      spec.replace(/[?#][^/]*$/, (m) => (spec.startsWith('#') ? m : '')),
      config,
    );
    this.cache.set(key, found);
    return found;
  }

  private find(from: ProjectPath, spec: string, config: ScriptConfig | null): Resolved {
    const project = (path: string | null): Resolved | null => {
      const file = path === null ? null : this.file(path);
      return file === null ? null : { kind: 'project', path: file };
    };
    if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
      return project(join(folderOf(from), spec)) ?? { kind: 'missing' };
    }
    if (spec.startsWith('/')) return project(spec.slice(1)) ?? { kind: 'missing' };
    if (spec === '') return { kind: 'missing' };
    if (/^(node|bun|deno|npm|jsr|https?|virtual|data):/.test(spec)) return { kind: 'package', name: spec };

    if (config) {
      let best: { target: string; base: string; length: number }[] = [];
      let longest = -1;
      for (const { pattern, targets, base } of config.paths) {
        const middle = match(pattern, spec);
        if (middle === null) continue;
        const length = pattern.includes('*') ? pattern.indexOf('*') : Number.POSITIVE_INFINITY;
        if (length <= longest) continue;
        longest = length;
        best = targets.map((target) => ({ target: target.replace('*', middle), base, length }));
      }
      for (const { target, base } of best) {
        const found = project(join(base, target));
        if (found) return found;
      }
      if (config.baseUrl !== undefined) {
        const found = project(join(config.baseUrl, spec));
        if (found) return found;
      }
    }
    const home = this.packageOf(from);
    if (spec.startsWith('#')) {
      const target = this.fromMap(home?.json.imports, spec);
      const found = target && home ? project(join(home.folder, asSource(target))) : null;
      if (found) return found;
      const plain = target && home ? project(join(home.folder, target)) : null;
      if (plain) return plain;
    }
    const name = packageName(spec);
    const own = this.byName.get(name);
    if (own) {
      const found = this.inWorkspace(own, spec.slice(name.length));
      if (found) return { kind: 'project', path: found };
    }
    // SvelteKit writes the settings that say where `$lib` is only when the app was started once.
    const inLib = /^\$lib(?:\/(.*))?$/.exec(spec);
    if (inLib) return project(join(home?.folder ?? '', `src/lib/${inLib[1] ?? ''}`)) ?? { kind: 'missing' };
    // `@/lib/cart` in a project whose bundler knows the alias but no tsconfig says so.
    const alias = /^(?:[@~]|@@|~~)\/(.+)$/.exec(spec)?.[1];
    if (alias) {
      const at = home?.folder ?? '';
      for (const base of [join(at, 'src'), join(at, 'app'), at, 'src', '']) {
        const found = project(join(base ?? '', alias));
        if (found) return found;
      }
      return { kind: 'missing' };
    }
    return { kind: 'package', name, types: this.types(from, spec) };
  }

  /** A file from a path that may leave out its ending or name a folder. */
  private file(base: string): ProjectPath | null {
    const ext = extensionOf(base);
    const written = WRITTEN_AS[ext];
    if (written) {
      const stem = base.slice(0, -ext.length - 1);
      for (const other of written) if (this.files.has(`${stem}.${other}`)) return `${stem}.${other}`;
    }
    if (this.files.has(base) && ext !== '') return base;
    for (const other of EXTENSIONS) if (this.files.has(`${base}.${other}`)) return `${base}.${other}`;
    const folder = base === '' ? '' : `${base}/`;
    for (const other of EXTENSIONS) {
      if (this.files.has(`${folder}index.${other}`)) return `${folder}index.${other}`;
    }
    const own = this.packages.get(base);
    if (own && base !== '') return this.inWorkspace(own, '');
    return this.files.has(base) ? base : null;
  }

  private packageOf(path: ProjectPath): Package | undefined {
    for (let at = folderOf(path); ; at = folderOf(at)) {
      const found = this.packages.get(at);
      if (found || at === '') return found;
    }
  }

  /** The source file behind `@shop/cart` or `@shop/cart/total` when that package is in this project. */
  private inWorkspace(own: Package, rest: string): ProjectPath | null {
    const { json, folder } = own;
    const wanted: string[] = [];
    if (rest === '') {
      for (const field of ['source', 'types', 'typings', 'module', 'main']) {
        if (typeof json[field] === 'string') wanted.push(json[field]);
      }
    }
    const exported = this.fromMap(json.exports, `.${rest}`);
    if (exported) wanted.unshift(exported);
    const inFolder = (path: string) => (path === '' ? null : this.fileNoPackage(join(folder, path)));
    for (const target of wanted) {
      const found = inFolder(asSource(target)) ?? inFolder(target);
      if (found && !/\.json$/.test(found)) return found;
    }
    const tail = rest.slice(1);
    const guesses = tail
      ? [tail, `src/${tail}`, `lib/${tail}`]
      : ['src/index', 'index', 'src/main', 'lib/index'];
    for (const guess of guesses) {
      const found = inFolder(guess);
      if (found) return found;
    }
    return null;
  }
  private fileNoPackage(path: string | null): ProjectPath | null {
    if (path === null) return null;
    const own = this.packages.get(path);
    if (own) this.packages.delete(path);
    const found = this.file(path);
    if (own) this.packages.set(path, own);
    return found;
  }

  /** Reads the `exports` and `imports` maps of a package.json. */
  private fromMap(map: unknown, name: string): string | null {
    const pick = (value: unknown, star = ''): string | null => {
      if (typeof value === 'string') return value.replaceAll('*', star);
      if (Array.isArray(value)) {
        for (const item of value) {
          const found = pick(item, star);
          if (found) return found;
        }
        return null;
      }
      if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        const order = [
          'source',
          'development',
          'import',
          'module',
          'default',
          'types',
          'require',
          'node',
          'browser',
        ];
        for (const key of [...order, ...Object.keys(record)]) {
          if (!(key in record)) continue;
          const found = pick(record[key], star);
          if (found) return found;
        }
      }
      return null;
    };
    if (typeof map === 'string') return name === '.' ? map : null;
    if (!map || typeof map !== 'object') return null;
    const record = map as Record<string, unknown>;
    const isPlain = !Object.keys(record).some((key) => key.startsWith('.') || key.startsWith('#'));
    if (isPlain) return name === '.' ? pick(record) : null;
    if (name in record) return pick(record[name]);
    for (const [pattern, value] of Object.entries(record)) {
      if (!pattern.includes('*')) continue;
      const middle = match(pattern, name);
      if (middle !== null) return pick(value, middle);
    }
    return null;
  }

  /** The type file of a package, when it's installed. */
  private types(from: ProjectPath, spec: string): ts.ResolvedModuleFull | undefined {
    return this.typesFrom(`${this.root}/${from}`, spec);
  }
  /** The file behind `/// <reference types="node" />` or an entry of `types` in a tsconfig. */
  globalTypes(from: string, name: string): string | undefined {
    for (let at = folderOf(from); this.outside && at.includes('/'); at = folderOf(at)) {
      const scoped = name.startsWith('@') ? name.slice(1).replace('/', '__') : name;
      for (const folder of [`${at}/node_modules/@types/${scoped}`, `${at}/node_modules/${name}`]) {
        if (!this.outside.folderExists(folder)) continue;
        const json = readJson('package.json', this.outside.read(`${folder}/package.json`) ?? '{}');
        const main = json?.types ?? json?.typings;
        const tries = [typeof main === 'string' ? absoluteJoin(folder, main) : '', `${folder}/index.d.ts`];
        const found = tries
          .flatMap((t) => (t === '' ? [] : [t, `${t}.d.ts`]))
          .find((t) => this.outside?.fileExists(t));
        if (found && /\.d\.[mc]?ts$/.test(found)) return this.outside.realPath(found);
      }
    }
    return undefined;
  }
  /** Every installed `@types` package that can be seen from a folder. */
  allGlobalTypes(folder: string): string[] {
    const names = new Set<string>();
    for (let at = folder; this.outside && at.includes('/'); at = folderOf(at)) {
      for (const name of this.outside.folders(`${at}/node_modules/@types`)) {
        if (!name.startsWith('.')) names.add(name.includes('__') ? `@${name.replace('__', '/')}` : name);
      }
    }
    return [...names];
  }
  typesFrom(file: string, spec: string): ts.ResolvedModuleFull | undefined {
    const { outside } = this;
    if (!outside) return undefined;
    const key = `${folderOf(file)}\u0000${spec}`;
    const known = this.outsideCache.get(key);
    if (known !== undefined) return known ?? undefined;
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowJs: false,
      resolveJsonModule: false,
    };
    this.moduleCache ??= ts.createModuleResolutionCache(this.root, (name) => name, options);
    const { resolvedModule } = ts.resolveModuleName(
      spec,
      file,
      options,
      {
        fileExists: (path) => outside.fileExists(path),
        readFile: (path) => outside.read(path),
        directoryExists: (path) => outside.folderExists(path),
        realpath: (path) => outside.realPath(path),
        getCurrentDirectory: () => this.root,
      },
      this.moduleCache,
    );
    const found =
      resolvedModule && /\.[mc]?tsx?$/.test(resolvedModule.resolvedFileName) ? resolvedModule : null;
    this.outsideCache.set(key, found);
    return found ?? undefined;
  }
}

function readJson(path: string, text: string): Record<string, unknown> | undefined {
  const { config } = ts.parseConfigFileTextToJson(path, text);
  return config && typeof config === 'object' && !Array.isArray(config) ? config : undefined;
}

/** Joins inside the project. Null when the result would leave it. */
function join(folder: string, relative: string): string | null {
  const parts = folder === '' ? [] : folder.split('/');
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}
export function absoluteJoin(folder: string, relative: string): string {
  const parts = folder.split('/');
  for (const part of relative.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}
const inside = (path: string, start: string) =>
  start === '' || path === start || path.startsWith(`${start}/`);

/** What `*` stands for, '' for an exact match, null for no match. */
function match(pattern: string, name: string): string | null {
  const star = pattern.indexOf('*');
  if (star === -1) return pattern === name ? '' : null;
  const head = pattern.slice(0, star);
  const tail = pattern.slice(star + 1);
  if (name.length < head.length + tail.length || !name.startsWith(head) || !name.endsWith(tail)) return null;
  return name.slice(head.length, name.length - tail.length);
}

export function packageName(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? spec);
}

/** `./dist/index.d.ts` was built from `src/index`. */
function asSource(target: string): string {
  return target
    .replace(/^\.\//, '')
    .replace(/^(dist|build|out|lib|esm|cjs)\/((esm|cjs|types|src)\/)?/, 'src/')
    .replace(/(\.d)?\.[mc]?[jt]sx?$/, '');
}

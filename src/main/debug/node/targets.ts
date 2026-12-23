/**
 * What can be started with Node here, and how. Finding only reads: the scripts in package.json, the file
 * the package begins with, and for one file the tool this project runs such files with. Which program is
 * really started is worked out from the target's id, at the moment it starts.
 */
import { promises as fs } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { AppError, type DebugTarget, folderOf, joinPath } from '../../../shared';
import type { DebugProject } from '../driver';

interface Package {
  name?: string;
  main?: string;
  bin?: string | Record<string, string>;
  type?: string;
  packageManager?: string;
  scripts: Record<string, string>;
  needs: Record<string, string>;
}
/** The parts of a project this looks at. A folder on disk does for starting. */
export interface Readable {
  root: string;
  read(path: string): Promise<string | null>;
}
export const onDisk = (root: string): Readable => ({
  root,
  read: (file) => fs.readFile(path.join(root, file), 'utf8').catch(() => null),
});

const CODE = /\.([cm]?[jt]s|[jt]sx)$/i;
const TYPED = /\.([cm]?ts|tsx)$/i;
const TEST = /(\.|-|_)(test|spec)\.\w+$|(^|\/)__tests__\/|(^|\/)test\/[^/]+$/i;
/** Scripts a person would want to follow. Building, checking and publishing aren't among them. */
const WORTH = /^(start|dev|develop|serve|server|test|debug|watch|preview|cli|run)([:.-].+)?$/i;
/** Programs of another kind. Nothing in there would ever stop. */
const OTHER =
  /^\s*(?:[A-Z_]+=\S+\s+)*(bunx?|deno|python3?|go|cargo|docker(-compose)?|php|ruby|electron|electron-vite|tauri|expo|react-native|echo)\b/;
const FIRST = ['start', 'dev', 'develop', 'serve', 'server', 'debug', 'test'];
const LOCKS = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
] as const;
const MOST_PACKAGES = 12;

export async function packageIn(project: Readable, folder: string): Promise<Package | null> {
  const text = await project.read(joinPath(folder, 'package.json'));
  if (text === null) return null;
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
    if (typeof raw !== 'object' || raw === null) return null;
    const texts = (value: unknown): Record<string, string> =>
      Object.fromEntries(
        Object.entries((typeof value === 'object' && value) || {}).filter(([, v]) => typeof v === 'string'),
      );
    return {
      ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
      ...(typeof raw.main === 'string' ? { main: raw.main } : {}),
      ...(typeof raw.bin === 'string' ? { bin: raw.bin } : raw.bin ? { bin: texts(raw.bin) } : {}),
      ...(typeof raw.type === 'string' ? { type: raw.type } : {}),
      ...(typeof raw.packageManager === 'string' ? { packageManager: raw.packageManager } : {}),
      scripts: texts(raw.scripts),
      needs: { ...texts(raw.dependencies), ...texts(raw.devDependencies) },
    };
  } catch {
    return null;
  }
}
/** The package a file belongs to: the nearest one above it. */
async function packageOf(project: Readable, file: string): Promise<{ folder: string; pack: Package } | null> {
  for (let folder = folderOf(file); ; folder = folderOf(folder)) {
    const pack = await packageIn(project, folder);
    if (pack) return { folder, pack };
    if (folder === '') return null;
  }
}
type Manager = 'npm' | 'pnpm' | 'yarn';
async function managerOf(project: Readable, pack: Package | null): Promise<Manager> {
  const root = await packageIn(project, '');
  const said = /^(npm|pnpm|yarn)@/.exec(pack?.packageManager ?? root?.packageManager ?? '')?.[1];
  if (said) return said as Manager;
  for (const [file, manager] of LOCKS) if ((await project.read(file)) !== null) return manager;
  return 'npm';
}

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  );
/** Where a package was put: in this folder, or in one above it. */
export async function installed(root: string, folder: string, file: string): Promise<string | null> {
  for (let at = path.join(root, folder); ; at = path.dirname(at)) {
    const found = path.join(at, 'node_modules', file);
    if (await exists(found)) return found;
    if (at === path.dirname(at)) return null;
  }
}
async function missing(root: string, folder: string, pack: Package, manager: Manager) {
  if (Object.keys(pack.needs).length === 0) return {};
  for (let at = path.join(root, folder); ; at = path.dirname(at)) {
    if (await exists(path.join(at, 'node_modules'))) return {};
    if (await exists(path.join(at, '.pnp.cjs'))) return {};
    if (at === root || at === path.dirname(at)) break;
  }
  return { needs: { what: "the project's packages", fix: `${manager} install` } };
}
/** What a file asks for: `from 'x'`, `import 'x'`, `import('x')` and `require('x')`. */
const ASKS =
  /(?:\bfrom\s*|\bimport\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)(?:'([^'\n]+)'|"([^"\n]+)"|`([^`$\n]+)`)/g;
const MOST_FOLLOWED = 60;
/** A small script often does without packages, also in a project whose own ones aren't there yet. */
export async function usesPackages(project: Readable, first: string): Promise<boolean> {
  const files = [first];
  for (const file of files) {
    if (files.length > MOST_FOLLOWED) return true;
    const text = (await project.read(file)) ?? '';
    for (const [, a, b, c] of text.matchAll(ASKS)) {
      const name = (a ?? b ?? c) as string;
      if (isBuiltin(name)) continue;
      if (!/^\.{1,2}(\/|$)/.test(name)) return true;
      const next = await besides(project, joinPath(folderOf(file), name));
      if (next && !files.includes(next)) files.push(next);
    }
  }
  return false;
}
/** The file a relative import means. TypeScript is often imported by the name it gets later. */
async function besides(project: Readable, name: string): Promise<string | null> {
  const typed = name.replace(/\.([cm]?)js(x?)$/i, '.$1ts$2');
  const ends = ['', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '/index.ts', '/index.js'];
  for (const file of [typed, ...ends.map((end) => name + end)]) {
    if (CODE.test(file) && (await project.read(file)) !== null) return file;
  }
  return null;
}

export async function findTargets(project: DebugProject): Promise<DebugTarget[]> {
  const files = (await project.files()).filter((file) => !/(^|\/)node_modules\//.test(file));
  const known = new Set(files);
  const folders = files
    .filter((file) => /(^|\/)package\.json$/.test(file))
    .map(folderOf)
    .sort(
      (a, b) =>
        a.split('/').length - b.split('/').length || (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)),
    )
    .slice(0, MOST_PACKAGES);
  const found: DebugTarget[] = [];
  const begun = new Set<string>();
  for (const folder of folders) {
    const pack = await packageIn(project, folder);
    if (!pack) continue;
    const manager = await managerOf(project, pack);
    const lacks = await missing(project.root, folder, pack, manager);
    const names = Object.keys(pack.scripts)
      .filter((name) => WORTH.test(name) && !OTHER.test(pack.scripts[name] as string))
      .map((name, at) => ({ name, rank: rankOf(name), at }))
      .sort((a, b) => a.rank - b.rank || a.at - b.at);
    for (const { name } of names) {
      const command = `${manager} run ${name}`;
      found.push({
        id: `node:script:${folder}:${name}`,
        language: 'javascript',
        title: folder ? `${command} (${folder})` : command,
        command: pack.scripts[name] as string,
        kind: /^test\b/.test(name) ? 'test' : 'script',
        path: joinPath(folder, 'package.json'),
        ...lacks,
      });
    }
    const bins = typeof pack.bin === 'string' ? [pack.bin] : Object.values(pack.bin ?? {});
    for (const one of [...bins, pack.main ?? 'index.js']) {
      const file = await fileNamed(project, joinPath(folder, one));
      if (!file || begun.has(file)) continue;
      begun.add(file);
      const target = await targetForFile(project, file);
      if (target) found.push(target);
    }
  }
  // Without anything of that kind, the names people give to the first file.
  if (found.length === 0) {
    const names = ['index', 'main', 'app', 'server', 'cli'].flatMap((name) => [
      `${name}.ts`,
      `${name}.js`,
      `${name}.mjs`,
    ]);
    for (const file of [...names, ...names.map((name) => `src/${name}`)]) {
      if (!known.has(file)) continue;
      const target = await targetForFile(project, file);
      if (target) found.push(target);
      if (found.length >= 3) break;
    }
  }
  if (found.length === 0) {
    for (const file of await beginnings(project, files)) {
      const target = await targetForFile(project, file);
      if (target) found.push(target);
    }
  }
  return found;
}
/** Files that use others and that nothing uses: that's where a program without any other sign begins. */
async function beginnings(project: DebugProject, files: string[]): Promise<string[]> {
  const { wires } = await project.graph();
  const uses = new Set<string>();
  const used = new Set<string>();
  const fileOf = (id: string) => id.split('#', 1)[0] as string;
  for (const { from, to } of Object.values(wires)) {
    if (fileOf(from) === fileOf(to)) continue;
    uses.add(fileOf(from));
    used.add(fileOf(to));
  }
  const alone = files.filter(
    (file) =>
      CODE.test(file) && !TEST.test(file) && !/\.config\.|(^|\/)\.|\.[jt]sx$/.test(file) && !used.has(file),
  );
  const first = alone.filter((file) => uses.has(file));
  const depth = (file: string) => file.split('/').length;
  return (first.length > 0 ? first : alone).sort((a, b) => depth(a) - depth(b)).slice(0, 3);
}
const rankOf = (name: string) => {
  const at = FIRST.indexOf(name.split(/[:.-]/)[0] as string);
  return (at === -1 ? FIRST.length : at) + (/[:.-]/.test(name) ? 0.5 : 0);
};
/** `main` may leave out the ending, or name a folder. */
async function fileNamed(project: Readable, name: string): Promise<string | null> {
  for (const file of [name, `${name}.js`, `${name}/index.js`]) {
    // Compiled code is often hidden from the list of files, and it's still what the package begins with.
    if (CODE.test(file) && (await project.read(file)) !== null) return file;
  }
  return null;
}

type Runner = 'vitest' | 'jest' | 'mocha' | 'node';
async function runnerOf(project: Readable, file: string, text: string): Promise<Runner | null> {
  if (/(from\s+|require\()['"](node:test|vitest|@jest\/globals)['"]/.test(text)) {
    return /['"]node:test['"]/.test(text) ? 'node' : /['"]vitest['"]/.test(text) ? 'vitest' : 'jest';
  }
  if (!TEST.test(file)) return null;
  // Another test file is what it's most likely to be when the package says so, the workspace's too.
  for (const pack of [(await packageOf(project, file))?.pack, await packageIn(project, '')]) {
    const scripts = Object.values(pack?.scripts ?? {}).join('\n');
    for (const name of ['vitest', 'jest', 'mocha'] as const) {
      if (pack?.needs[name] || new RegExp(`\\b${name}\\b`).test(scripts)) return name;
    }
    if (/\bnode\b.*--test\b/.test(scripts)) return 'node';
  }
  return null;
}

export async function targetForFile(project: Readable, file: string): Promise<DebugTarget | null> {
  if (!CODE.test(file) || /\.d\.[cm]?ts$/i.test(file) || /(^|\/)node_modules\//.test(file)) return null;
  const text = await project.read(file);
  if (text === null) return null;
  const home = await packageOf(project, file);
  const manager = await managerOf(project, home?.pack ?? null);
  const runner = await runnerOf(project, file, text);
  const alone = (runner === null || runner === 'node') && !(await usesPackages(project, file));
  const lacks = home && !alone ? await missing(project.root, home.folder, home.pack, manager) : {};
  if (runner) {
    const shown = { vitest: 'vitest run', jest: 'jest --runInBand', mocha: 'mocha', node: 'node --test' }[
      runner
    ];
    return {
      id: `node:test:${runner}:${file}`,
      language: 'javascript',
      title: `Tests of ${file.slice(file.lastIndexOf('/') + 1).replace(/[._-](test|spec)(?=\.)/i, '')}`,
      command: `${shown} ${file}`,
      kind: 'test',
      path: file,
      ...lacks,
    };
  }
  const tool = await toolFor(project, file);
  return {
    id: `node:file:${file}`,
    language: 'javascript',
    title: file,
    command: `${tool === 'plain' || tool === 'strip' ? 'node' : tool} ${file}`,
    kind: 'file',
    path: file,
    ...lacks,
  };
}
type Tool = 'plain' | 'strip' | 'tsx' | 'ts-node';
/** What turns this file into something Node can run. */
async function toolFor(project: Readable, file: string): Promise<Tool> {
  if (!TYPED.test(file) && !/\.jsx$/i.test(file)) return 'plain';
  const folder = folderOf(file);
  if (await installed(project.root, folder, 'tsx/package.json')) return 'tsx';
  if (await installed(project.root, folder, 'ts-node/package.json')) return 'ts-node';
  return 'strip';
}

export interface Plan {
  /** The person's Node, or their package manager. */
  program: 'node' | Manager;
  args: string[];
  cwd: string;
}
const needsTsx = (manager: Manager) =>
  new AppError(
    'needs-something',
    "This version of Node can't run TypeScript by itself.",
    `Update Node to 22.18 or newer, or add tsx with "${manager} ${manager === 'npm' ? 'install' : 'add'} -D tsx".`,
  );

/** What to start for a target. `version` is the one of the person's Node, like [22, 18]. */
export async function planFor(root: string, id: string, version: [number, number]): Promise<Plan> {
  const gone = new AppError(
    'target-gone',
    "That's not in the project anymore.",
    'Pick something else to start.',
  );
  const project = onDisk(root);
  const script = /^node:script:([^:]*):(.+)$/.exec(id);
  if (script) {
    const [, folder = '', name = ''] = script;
    const pack = await packageIn(project, folder);
    if (!pack?.scripts[name]) throw gone;
    const manager = await managerOf(project, pack);
    // npm passes on what comes behind `--`. The others pass on everything.
    return { program: manager, args: ['run', name], cwd: path.join(root, folder) };
  }
  const test = /^node:test:(\w+):(.+)$/.exec(id);
  const file = test?.[2] ?? /^node:file:(.+)$/.exec(id)?.[1];
  if (!file || !(await exists(path.join(root, file)))) throw gone;
  const full = path.join(root, file);
  const home = await packageOf(project, file);
  const cwd = path.join(root, home?.folder ?? '');
  const manager = await managerOf(project, home?.pack ?? null);

  const runner = test?.[1] as Runner | undefined;
  if (runner && runner !== 'node') {
    const inside = { vitest: 'vitest/vitest.mjs', jest: 'jest/bin/jest.js', mocha: 'mocha/bin/mocha.js' }[
      runner
    ];
    const program = await installed(root, home?.folder ?? '', inside);
    if (!program) {
      throw new AppError(
        'needs-something',
        `${runner} isn't installed in this project.`,
        `Run "${manager} install" first.`,
      );
    }
    // Nobody likes a test that fails because they were looking at it for too long.
    const args = {
      vitest: [
        'run',
        '--testTimeout=0',
        '--hookTimeout=0',
        '--teardownTimeout=100000000',
        posix(path.relative(cwd, full)),
      ],
      jest: ['--runInBand', '--testTimeout=100000000', '--runTestsByPath', full],
      mocha: ['--timeout', '0', full],
    }[runner];
    return { program: 'node', args: [program, ...args], cwd };
  }
  const tool = await toolFor(project, file);
  const flags: string[] = [];
  if (tool === 'tsx') {
    if (version[0] > 20 || (version[0] === 20 && version[1] >= 6)) flags.push('--import', 'tsx');
    else flags.push((await installed(root, folderOf(file), 'tsx/dist/cli.mjs')) as string);
  } else if (tool === 'ts-node') {
    flags.push(
      ...(home?.pack.type === 'module' || /\.mts$/i.test(file)
        ? ['--loader', 'ts-node/esm']
        : ['-r', 'ts-node/register']),
    );
  } else if (tool === 'strip') {
    const [major, minor] = version;
    if (/\.[jt]sx$/i.test(file) || major < 22 || (major === 22 && minor < 6)) throw needsTsx(manager);
    if ((major === 22 && minor < 18) || (major === 23 && minor < 6)) flags.push('--experimental-strip-types');
  }
  // `tsx` is looked for from the folder it starts in, which may be a package without its own.
  return { program: 'node', args: [...flags, ...(runner ? ['--test'] : []), full], cwd };
}
const posix = (file: string) => file.replaceAll('\\', '/');

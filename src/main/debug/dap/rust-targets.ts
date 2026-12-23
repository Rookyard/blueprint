/** What a project written in Rust can start. Only reads its files. */
import type { DebugTarget } from '../../../shared';
import type { DebugProject } from '../driver';
import { folderOf, inFolder, nameOf, nearTop, skim } from './skim';

/** How something is started. It travels in the target's id, so "again" means the same thing. */
export interface RustRun {
  /** Where the package's `Cargo.toml` is, by project path. Empty for the project itself. */
  folder: string;
  /** `alone` is a file outside of any package. */
  kind: 'bin' | 'example' | 'test' | 'bench' | 'lib' | 'unit' | 'alone';
  /** As Cargo calls it. For `unit` the program whose tests these are, for `alone` the file. */
  name: string;
  /** Only tests that begin like this. */
  only?: string;
}
export interface RustFound {
  run: RustRun;
  title: string;
  kind: DebugTarget['kind'];
  path?: string;
}
const KINDS: Array<RustRun['kind']> = ['bin', 'example', 'test', 'bench', 'lib', 'unit', 'alone'];
export const idOf = ({ folder, kind, name, only }: RustRun) =>
  `rust:${JSON.stringify([folder, kind, name, ...(only ? [only] : [])])}`;
export function runOf(id: string): RustRun | null {
  try {
    const [folder, kind, name, only] = JSON.parse(id.slice('rust:'.length));
    if (typeof folder !== 'string' || typeof name !== 'string' || !KINDS.includes(kind)) return null;
    return { folder, kind, name, ...(only && { only: String(only) }) };
  } catch {
    return null;
  }
}
export const isTests = ({ kind }: RustRun) => ['test', 'lib', 'unit', 'bench'].includes(kind);
/** The part of the command that says which program it is. */
export const whichOf = ({ kind, name }: RustRun): string[] =>
  kind === 'lib' ? ['--lib'] : [`--${kind === 'unit' ? 'bin' : kind}`, name];
export function commandOf(run: RustRun): string {
  if (run.kind === 'alone') return `rustc -g ${run.name}`;
  if (!isTests(run)) return `cargo run ${whichOf(run).join(' ')}`;
  return `cargo test ${whichOf(run).join(' ')}${run.only ? ` ${run.only}` : ''}`;
}

const HAS_TESTS = /^[ \t]*#\[(?:\w+::)*test\b[^\]\n]*\]/m;
const STARTS = /^[ \t]*(?:pub\s+)?(?:async\s+)?fn\s+main\s*\(/m;
export const testsIn = (text: string) =>
  [
    ...text.matchAll(
      /#\[(?:\w+::)*test\b[^\]\n]*\](?:\s*#\[[^\]\n]*\]){0,20}\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g,
    ),
  ].map((found) => found[1] as string);

interface Package {
  folder: string;
  name: string;
  /** Programs that say themselves where they are, by path. */
  told: Array<{ kind: 'bin' | 'example' | 'test'; name: string; path?: string }>;
  lib: string;
}
/** The few things of a `Cargo.toml` that say what can be started. */
export function readCargo(text: string, folder: string): Package | null {
  let table = '';
  let name = '';
  let lib = 'src/lib.rs';
  const told: Package['told'] = [];
  for (const raw of text.split(/\r?\n/)) {
    const head = /^\s*\[\[?\s*([\w.-]+)\s*\]\]?/.exec(raw);
    if (head) {
      table = head[1] as string;
      if (table === 'bin' || table === 'example' || table === 'test') told.push({ kind: table, name: '' });
      continue;
    }
    const [, key, value = ''] = /^\s*(name|path)\s*=\s*["'](.*?)["']/.exec(raw) ?? [];
    if (!key) continue;
    if (table === 'package' && key === 'name') name = value;
    if (table === 'lib' && key === 'path') lib = value;
    const last = told.at(-1);
    if (last && last.kind === table) last[key as 'name' | 'path'] = value;
  }
  return name ? { folder, name, told: told.filter((one) => one.name), lib } : null;
}
async function packagesOf(project: DebugProject): Promise<Package[]> {
  const texts = await skim(project, (file) => nameOf(file) === 'Cargo.toml');
  return [...texts].flatMap(([file, text]) => readCargo(text, folderOf(file)) ?? []);
}

/** Every program Cargo would find, with the file it begins in. */
function programsOf(one: Package, files: Set<string>): Array<{ run: RustRun; path: string }> {
  const found: Array<{ run: RustRun; path: string }> = [];
  const add = (kind: RustRun['kind'], name: string, inside: string) => {
    const path = inFolder(one.folder, inside);
    if (!files.has(path) || found.some((f) => f.path === path)) return;
    found.push({ run: { folder: one.folder, kind, name }, path });
  };
  const usual = { bin: 'src/bin', example: 'examples', test: 'tests' };
  for (const { kind, name, path } of one.told) {
    for (const place of path
      ? [path]
      : [`${usual[kind]}/${name}.rs`, `${usual[kind]}/${name}/main.rs`, 'src/main.rs'])
      if (
        files.has(inFolder(one.folder, place)) &&
        !found.some(({ run }) => run.name === name && run.kind === kind)
      )
        add(kind, name, place);
  }
  add('bin', one.name, 'src/main.rs');
  const start = one.folder ? `${one.folder}/` : '';
  for (const file of [...files].sort(nearTop)) {
    if (!file.startsWith(start) || !file.endsWith('.rs')) continue;
    const inside = file.slice(start.length);
    for (const [kind, folder] of Object.entries(usual)) {
      const name = new RegExp(`^${folder}/([^/]+?)(?:\\.rs|/main\\.rs)$`).exec(inside)?.[1];
      if (name) add(kind as RustRun['kind'], name, inside);
    }
  }
  add('lib', one.name, one.lib);
  return found;
}
/** The folder in the title only when there are several packages. */
function shown(run: RustRun, path: string | undefined, several: boolean): RustFound {
  const { kind, name, folder } = run;
  const title = {
    bin: name,
    example: `Example ${name}`,
    test: `Tests in ${name}.rs`,
    bench: name,
    lib: `Tests of ${name}`,
    unit: `Tests of ${name}`,
    alone: name,
  }[kind];
  const where = several && folder && !title.includes(nameOf(folder)) ? ` (${folder})` : '';
  return {
    run,
    title: title + where,
    kind: isTests(run) ? 'test' : kind === 'alone' ? 'file' : 'script',
    ...(path && { path }),
  };
}

export async function findRustTargets(project: DebugProject): Promise<RustFound[]> {
  const packages = await packagesOf(project);
  if (!packages.length) return [];
  const files = new Set(await project.files());
  const texts = await skim(project, (file) => file.endsWith('.rs'));
  const found: RustFound[] = [];
  for (const one of packages) {
    const programs = programsOf(one, files);
    const within = [...texts].filter(
      ([file, text]) => ownerOf(file, packages) === one && inSource(file, one) && HAS_TESTS.test(text),
    );
    const roots = programs.filter(({ run }) => run.kind === 'bin').map(({ path }) => path);
    for (const { run, path } of programs) {
      if (run.kind === 'lib') {
        if (within.some(([file]) => !roots.includes(file) && !file.includes('/bin/')))
          found.push(shown(run, path, packages.length > 1));
      } else if (run.kind !== 'test' || HAS_TESTS.test(texts.get(path) ?? '')) {
        found.push(shown(run, path, packages.length > 1));
        // Its own, or those of the pieces it's made of.
        const pieces = path.endsWith('src/main.rs') && !programs.some(isLib);
        const mine =
          run.kind === 'bin' &&
          within.some(
            ([file]) => file === path || (pieces && !roots.includes(file) && !file.includes('/bin/')),
          );
        if (mine) found.push(shown({ ...run, kind: 'unit' }, undefined, packages.length > 1));
      }
    }
  }
  const order: Array<RustRun['kind']> = ['bin', 'unit', 'lib', 'test', 'example', 'bench', 'alone'];
  return found.sort((a, b) => order.indexOf(a.run.kind) - order.indexOf(b.run.kind));
}
const isLib = ({ run }: { run: RustRun }) => run.kind === 'lib';
const inSource = (file: string, one: Package) => file.startsWith(inFolder(one.folder, 'src/'));
const ownerOf = (file: string, packages: Package[]): Package | null =>
  packages
    .filter(({ folder }) => !folder || file.startsWith(`${folder}/`))
    .sort((a, b) => b.folder.length - a.folder.length)[0] ?? null;

export async function rustFile(project: DebugProject, file: string): Promise<RustFound | null> {
  if (!file.endsWith('.rs')) return null;
  const text = await project.read(file);
  if (text === null) return null;
  const packages = await packagesOf(project);
  const owner = ownerOf(file, packages);
  if (!owner) return STARTS.test(text) ? shown({ folder: '', kind: 'alone', name: file }, file, false) : null;
  const programs = programsOf(owner, new Set(await project.files()));
  const several = packages.length > 1;
  const own = programs.find(({ path }) => path === file);
  if (own && !isLib(own)) return shown(own.run, file, several);
  if (!inSource(file, owner) || !HAS_TESTS.test(text)) return null;
  // `src/tea/steep.rs` is `tea::steep` to whoever runs the tests.
  const whole = programs.find(isLib) ?? programs.find(({ run }) => run.kind === 'bin');
  if (!whole) return null;
  const inside = file
    .slice(inFolder(owner.folder, 'src/').length)
    .replace(/(^|\/)(mod|lib|main)?\.rs$|\.rs$/, '');
  const only = inside ? `${inside.replaceAll('/', '::')}::` : undefined;
  const kind = isLib(whole) ? 'lib' : 'unit';
  const target = shown({ ...whole.run, kind, ...(only && { only }) }, file, several);
  return { ...target, title: `Tests of ${nameOf(file)}` };
}

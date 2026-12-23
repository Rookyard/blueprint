/** Zig and Swift: they build themselves, and LLDB follows them like any other program. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError, type DebugTarget, PRODUCT } from '../../../shared';
import { runOnce } from '../../agents/launch';
import type { DebugDriver, DebugProject, DriverStart } from '../driver';
import { type BuildKit, DOES_NOT_BUILD, runStep } from './build';
import { type Built, NativeSession } from './native';
import {
  compilerEnv,
  findNative,
  findTool,
  getDebugger,
  isProgram,
  missing,
  type NativeHome,
} from './native-home';
import { folderOf, nameOf, nearTop, skim } from './skim';

type Language = 'zig' | 'swift';
/** How something is started. It travels in the target's id, so "again" means the same thing. */
interface Run {
  how: 'package' | 'file' | 'tests';
  /** Where `build.zig` or `Package.swift` is, by project path. */
  folder: string;
  /** The program, or the file by project path. */
  what: string;
}
interface Found {
  run: Run;
  title: string;
  command: string;
  kind: DebugTarget['kind'];
  path?: string;
}
const idOf = (language: Language, { how, folder, what }: Run) =>
  `${language}:${JSON.stringify([how, folder, what])}`;
function runOf(id: string): Run | null {
  try {
    const [how, folder, what] = JSON.parse(id.slice(id.indexOf(':') + 1));
    if (!['package', 'file', 'tests'].includes(how) || typeof folder !== 'string') return null;
    return typeof what === 'string' && what && !what.startsWith('-') ? { how, folder, what } : null;
  } catch {
    return null;
  }
}
const inFront = (folder: string) => (folder ? `cd ${folder} && ` : '');

const ZIG_MAIN = /^[ \t]*pub\s+fn\s+main\s*\(/m;
const ZIG_TEST = /^[ \t]*test\b[^\n]*\{/m;
/** `.name = "tea"` of each `addExecutable`. */
export const zigPrograms = (text: string): string[] => [
  ...new Set(
    [...text.matchAll(/addExecutable\s*\(\s*\.\{[\s\S]{0,400}?\.name\s*=\s*"([^"\n]+)"/g)].map(
      (found) => found[1] as string,
    ),
  ),
];
/** `.executableTarget(name: "tea"` and `.executable(name: "tea"`. */
export const swiftPrograms = (text: string): string[] => [
  ...new Set(
    [...text.replace(/\/\/[^\n]*/g, '').matchAll(/\.executable(?:Target)?\s*\(\s*name:\s*"([^"\n]+)"/g)].map(
      (found) => found[1] as string,
    ),
  ),
];

async function packages(project: DebugProject, language: Language): Promise<Found[]> {
  const file = language === 'zig' ? 'build.zig' : 'Package.swift';
  const texts = await skim(project, (one) => nameOf(one) === file);
  return [...texts].flatMap(([at, text]) => {
    const folder = folderOf(at);
    const names = language === 'zig' ? zigPrograms(text) : swiftPrograms(text);
    return names.map((what): Found => {
      const command = `${inFront(folder)}${language === 'zig' ? 'zig build' : `swift run ${what}`}`;
      return { run: { how: 'package', folder, what }, title: what, command, kind: 'script' };
    });
  });
}
const alone = (language: Language, file: string): Found => ({
  run: { how: 'file', folder: '', what: file },
  title: file,
  command: language === 'zig' ? `zig run ${file}` : `swift ${file}`,
  kind: 'file',
  path: file,
});
const zigTests = (file: string): Found => ({
  run: { how: 'tests', folder: '', what: file },
  title: `Tests in ${nameOf(file)}`,
  command: `zig test ${file}`,
  kind: 'test',
  path: file,
});

export async function findIn(project: DebugProject, language: Language): Promise<Found[]> {
  const ending = `.${language}`;
  const files = await project.files();
  if (!files.some((file) => file.endsWith(ending))) return [];
  const found = await packages(project, language);
  const texts = await skim(project, (file) => file.endsWith(ending) && nameOf(file) !== 'build.zig');
  const names = [...texts].sort(([a], [b]) => nearTop(a, b));
  if (language === 'swift') {
    // A file with code outside of any function only runs alone when it's no part of a package.
    const isPackage = files.some((file) => nameOf(file) === 'Package.swift' || /\.xcodeproj\//.test(file));
    return [
      ...found,
      ...(isPackage
        ? []
        : names.filter(([file]) => nameOf(file) === 'main.swift').map(([file]) => alone(language, file))),
    ];
  }
  const scripts = found.length
    ? []
    : names.filter(([, text]) => ZIG_MAIN.test(text)).map(([file]) => alone(language, file));
  const tests = names.filter(([, text]) => ZIG_TEST.test(text)).map(([file]) => zigTests(file));
  return [...found, ...scripts, ...tests.slice(0, 40)];
}
export async function fileIn(project: DebugProject, language: Language, file: string): Promise<Found | null> {
  if (!file.endsWith(`.${language}`)) return null;
  const text = await project.read(file);
  if (text === null) return null;
  const all = await packages(project, language);
  if (language === 'zig') {
    if (ZIG_MAIN.test(text))
      return all.length === 1 && all[0] ? { ...all[0], path: file } : alone(language, file);
    return ZIG_TEST.test(text) ? zigTests(file) : null;
  }
  const owner = all.find(({ run }) => file.includes(`Sources/${run.what}/`));
  if (owner) return { ...owner, path: file };
  return !all.length && nameOf(file) === 'main.swift' ? alone(language, file) : null;
}

async function build(
  run: Run,
  language: Language,
  start: DriverStart,
  home: NativeHome,
  kit: BuildKit,
): Promise<Built> {
  const { root } = start;
  const folder = path.join(root, run.folder);
  const entry = ['main', 'main.main'];
  const need = async (name: string) => {
    const tool = await findTool([name], home);
    if (!tool) throw new AppError('needs', `${language === 'zig' ? 'Zig' : 'Swift'} isn't installed.`);
    return tool;
  };
  if (run.how === 'package') {
    const tool = await need(language);
    const step = { file: tool, cwd: folder, env: kit.env };
    const args = language === 'zig' ? ['build'] : ['build', '--product', run.what];
    if (!(await runStep({ ...step, args }, kit))) throw DOES_NOT_BUILD();
    const told =
      language === 'swift'
        ? (await runOnce({ ...step, args: ['build', '--show-bin-path'], timeout: 60_000 })).output
            .trim()
            .split('\n')
            .at(-1)
        : path.join(folder, 'zig-out', 'bin');
    for (const ending of ['', '.exe']) {
      const file = path.join(told ?? '', `${run.what}${ending}`);
      if (await isProgram(file)) return { file, cwd: folder, entry };
    }
    throw new AppError('no-program', `It was built, but there's no program called ${run.what} in ${told}.`);
  }
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-${language}-`));
  const file = path.join(temporary, process.platform === 'win32' ? 'program.exe' : 'program');
  const source = path.join(root, run.what);
  const isTests = run.how === 'tests';
  const args =
    language === 'swift'
      ? ['-g', '-Onone', source, '-o', file]
      : [...(isTests ? ['test', '--test-no-exec'] : ['build-exe']), source, `-femit-bin=${file}`];
  const tool = await need(language === 'swift' ? 'swiftc' : 'zig');
  // Zig leaves what it needs in between where it's started.
  const env = language === 'swift' ? compilerEnv(home, kit.env) : kit.env;
  if (!(await runStep({ file: tool, args, cwd: temporary, env }, kit))) {
    await fs.rm(temporary, { recursive: true, force: true });
    throw DOES_NOT_BUILD();
  }
  return { file, cwd: isTests ? path.dirname(source) : root, entry, temporary };
}

const WHERE = { zig: 'Zig (from ziglang.org)', swift: 'Swift (from swift.org)' };
const driverOf = (language: Language, look: () => Promise<NativeHome>): DebugDriver => {
  const toTarget = async (found: Found, home: NativeHome): Promise<DebugTarget> => {
    const tool = await findTool([language], home);
    const { run, title, command, kind, path: file } = found;
    return {
      id: idOf(language, run),
      language,
      title,
      command,
      kind,
      ...(file && { path: file }),
      ...(!tool ? { needs: { what: WHERE[language] } } : !home.debugger && { needs: getDebugger() }),
    };
  };
  return {
    language,
    find: async (project) => {
      const found = await findIn(project, language);
      if (!found.length) return [];
      const home = await look();
      return Promise.all(found.map((one) => toTarget(one, home)));
    },
    forFile: async (project, file) => {
      const found = await fileIn(project, language, file);
      return found && toTarget(found, await look());
    },
    start: async (start, events) => {
      const run = start.target && runOf(start.target.id);
      if (!run) throw new AppError('nothing-to-start', "There's nothing here to start.", 'Choose a program.');
      const home = await look();
      if (!home.debugger) throw missing();
      const session = new NativeSession(start, events, start.target?.title ?? run.what, language, {
        ...home,
        debugger: home.debugger,
      });
      await session.open((kit) => build(run, language, start, home, kit));
      return session;
    },
  };
};
export const zigDriverWith = (look: () => Promise<NativeHome>) => driverOf('zig', look);
export const swiftDriverWith = (look: () => Promise<NativeHome>) => driverOf('swift', look);
/** Zig's own tools say nothing about where it is, so it's looked for like any other program. */
export const zigDriver = zigDriverWith(() => findNative());
/** Only the LLDB that came with a Swift knows how that Swift keeps its values. */
export const swiftDriver = swiftDriverWith(async () => {
  const home = await findNative();
  const swift = await findTool(['swift'], home);
  if (!swift) return home;
  const beside = await findTool(['lldb-dap', 'lldb-vscode'], {
    ...home,
    folders: [path.dirname(await fs.realpath(swift))],
  });
  return beside ? { ...home, debugger: { kind: 'lldb', file: beside } } : home;
});

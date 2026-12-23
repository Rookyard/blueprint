/** C and C++: with CMake, with Make, one file by itself, or a program that's there already. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError, type DebugTarget, PRODUCT, system } from '../../../shared';
import type { DebugDriver, DriverStart } from '../driver';
import { type BuildKit, DOES_NOT_BUILD, runStep } from './build';
import {
  type CppFound,
  type CppRun,
  commandOf,
  cppFile,
  findCppTargets,
  idOf,
  isPlainC,
  partsIn,
  runOf,
} from './cpp-targets';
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
import { inFolder } from './skim';

const windows = process.platform === 'win32';
const exe = windows ? '.exe' : '';
const compilers = (file: string) => (isPlainC(file) ? ['clang', 'cc', 'gcc'] : ['clang++', 'c++', 'g++']);
const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  );

interface Model {
  configurations: Array<{ name: string; targets: Array<{ name: string; jsonFile: string }> }>;
}
/**
 * CMake writes down where it puts every program, for whoever left an empty file in the build folder that
 * asks for it. Guessing from the target's name goes wrong as soon as a project sorts its output.
 */
async function cmakeProgram(folder: string, target: string): Promise<string | null> {
  const reply = path.join(folder, '.cmake', 'api', 'v1', 'reply');
  const read = async <T>(name: string) => JSON.parse(await fs.readFile(path.join(reply, name), 'utf8')) as T;
  try {
    const names = await fs.readdir(reply);
    const newest = names
      .filter((name) => name.startsWith('index-'))
      .sort()
      .at(-1);
    if (!newest) return null;
    const index = await read<{ objects: Array<{ kind: string; jsonFile: string }> }>(newest);
    const model = index.objects.find(({ kind }) => kind === 'codemodel');
    if (!model) return null;
    const { configurations } = await read<Model>(model.jsonFile);
    const chosen = configurations.find(({ name }) => name === 'Debug') ?? configurations[0];
    const one = chosen?.targets.find(({ name }) => name === target);
    if (!one) return null;
    const { artifacts = [] } = await read<{ artifacts?: Array<{ path: string }> }>(one.jsonFile);
    const program = artifacts.find(({ path: file }) => !/\.(pdb|lib|ilk|a)$/i.test(file));
    return program ? path.resolve(folder, program.path) : null;
  } catch {
    return null;
  }
}
async function withCMake(run: CppRun, folder: string, home: NativeHome, kit: BuildKit): Promise<string> {
  const cmake = await findTool(['cmake'], home);
  if (!cmake) throw new AppError('needs', "CMake isn't installed.");
  const step = { file: cmake, cwd: folder, env: kit.env };
  const query = path.join(folder, '.cmake', 'api', 'v1', 'query');
  await fs.mkdir(query, { recursive: true });
  const asked = path.join(query, 'codemodel-v2');
  const isNew = !(await exists(asked));
  if (isNew) await fs.writeFile(asked, '');
  if (
    (isNew || !(await cmakeProgram(folder, run.what))) &&
    !(await runStep({ ...step, args: [folder] }, kit))
  )
    throw DOES_NOT_BUILD();
  // Visual Studio and Xcode keep several kinds beside each other. For others the word means nothing.
  if (
    !(await runStep({ ...step, args: ['--build', folder, '--target', run.what, '--config', 'Debug'] }, kit))
  )
    throw DOES_NOT_BUILD();
  const program = await cmakeProgram(folder, run.what);
  if (!program || !(await exists(program)))
    throw new AppError('no-program', `CMake built ${run.what}, but the program isn't where it said.`);
  const cache = await fs.readFile(path.join(folder, 'CMakeCache.txt'), 'utf8').catch(() => '');
  const kind = /^CMAKE_BUILD_TYPE:\w+=(.*?)\r?$/m.exec(cache)?.[1];
  const isMany = /^CMAKE_CONFIGURATION_TYPES:/m.test(cache);
  const hasDetails =
    isMany || /debug|relwithdebinfo/i.test(kind ?? '') || /_FLAGS(_\w+)?:\w+=.*-g/.test(cache);
  if (!hasDetails)
    kit.events.line({
      kind: 'problem',
      text: `This was built ${kind ? `as "${kind}"` : 'without a build type'}, so it doesn't say which line is which. Set it up once with: cmake -DCMAKE_BUILD_TYPE=Debug ${JSON.stringify(path.basename(folder))}`,
    });
  return program;
}

/** Objective-C says at its top which parts of macOS it uses, and the program has to be put together with them. */
async function appleParts(source: string, { headers }: NativeHome): Promise<string[]> {
  if (!headers || !/\.mm?$/i.test(source)) return [];
  const names = partsIn(await fs.readFile(source, 'utf8').catch(() => ''));
  const at = (name: string) => path.join(headers, 'System/Library/Frameworks', `${name}.framework`);
  const there = await Promise.all(names.map((name) => exists(at(name))));
  return names.filter((_, index) => there[index]);
}

async function build(
  found: CppRun,
  buildFolder: string | null,
  start: DriverStart,
  home: NativeHome,
  kit: BuildKit,
): Promise<Built> {
  const { root } = start;
  const folder = path.join(root, found.folder);
  const entry = ['main'];
  if (found.how === 'program') return { file: path.join(root, found.what), cwd: root, entry };
  if (found.how === 'cmake') {
    if (buildFolder === null) throw new AppError('needs', 'This needs a build folder first.');
    return { file: await withCMake(found, path.join(root, buildFolder), home, kit), cwd: folder, entry };
  }
  if (found.how === 'make') {
    const make = await findTool(['make', 'gmake', 'mingw32-make'], home);
    if (!make) throw new AppError('needs', "Make isn't installed.");
    if (!(await runStep({ file: make, args: [found.what], cwd: folder, env: kit.env }, kit)))
      throw DOES_NOT_BUILD();
    for (const file of [path.join(folder, found.what), path.join(folder, `${found.what}.exe`)])
      if (await isProgram(file)) return { file, cwd: folder, entry };
    throw new AppError('no-program', `Make is done, but there's no program called ${found.what}.`);
  }
  const compiler = await findTool(compilers(found.what), home);
  if (!compiler) throw new AppError('needs', "There's no compiler for C here.");
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-c-`));
  const file = path.join(temporary, `program${exe}`);
  const source = path.join(root, found.what);
  // Clang leaves out what it thinks another library knows, like what's in a `std::string`.
  const whole = /clang/.test(path.basename(compiler)) ? ['-fstandalone-debug'] : [];
  const parts = await appleParts(source, home);
  const args = [
    ...['-g', '-O0', '-Wall', ...whole, source, '-o', file],
    ...(windows ? [] : ['-lm', '-pthread']),
    ...parts.flatMap((name) => ['-framework', name]),
  ];
  const env = compilerEnv(home, kit.env);
  if (!(await runStep({ file: compiler, args, cwd: path.dirname(source), env }, kit))) {
    await fs.rm(temporary, { recursive: true, force: true });
    throw DOES_NOT_BUILD();
  }
  return { file, cwd: root, entry, temporary };
}

const INSTALL_TOOL: Record<string, { mac?: string; windows?: string; linux?: string }> = {
  CMake: {
    mac: 'brew install cmake',
    windows: 'winget install Kitware.CMake',
    linux: 'sudo apt install cmake',
  },
  Make: { mac: 'xcode-select --install', linux: 'sudo apt install make' },
  'A C compiler': {
    mac: 'xcode-select --install',
    windows: 'winget install LLVM.LLVM',
    linux: 'sudo apt install build-essential',
  },
};
async function needsOf(found: CppFound, home: NativeHome): Promise<DebugTarget['needs']> {
  const { how, what, folder } = found.run;
  const tool = {
    cmake: ['CMake', ['cmake']],
    make: ['Make', ['make', 'gmake', 'mingw32-make']],
    file: ['A C compiler', compilers(what)],
    program: null,
  }[how] as [string, string[]] | null;
  if (tool && !(await findTool(tool[1], home))) {
    const fix = INSTALL_TOOL[tool[0]]?.[system.system];
    return { what: tool[0].replace(/^A /, 'a '), ...(fix && { fix }) };
  }
  if (!home.debugger) return getDebugger();
  if (how !== 'cmake' || found.buildFolder !== null) return undefined;
  const at = inFolder(folder, 'build');
  return { what: 'a build folder', fix: `cmake -S ${folder || '.'} -B ${at} -DCMAKE_BUILD_TYPE=Debug` };
}
async function toTarget(found: CppFound, home: NativeHome): Promise<DebugTarget> {
  const { run, title, kind, path: file } = found;
  const needs = await needsOf(found, home);
  return {
    id: idOf(run),
    language: 'cpp',
    title,
    command: commandOf(found),
    kind,
    ...(file && { path: file }),
    ...(needs && { needs }),
  };
}

/** Tests bring their own way to find a debugger. */
export const cppDriverWith = (look: () => Promise<NativeHome>): DebugDriver => ({
  language: 'cpp',
  find: async (project) => {
    const found = await findCppTargets(project);
    if (!found.length) return [];
    const home = await look();
    return Promise.all(found.map((one) => toTarget(one, home)));
  },
  forFile: async (project, file) => {
    const found = await cppFile(project, file);
    return found && toTarget(found, await look());
  },
  start: async (start, events) => {
    const run = start.target && runOf(start.target.id);
    if (!run) throw new AppError('nothing-to-start', "There's nothing here to start.", 'Choose a program.');
    const home = await look();
    if (!home.debugger) throw missing();
    // Where it builds is part of the command that was shown.
    const buildFolder = /^cmake --build (.*) --target /.exec(start.target?.command ?? '')?.[1] ?? null;
    const session = new NativeSession(start, events, start.target?.title ?? run.what, 'cpp', {
      ...home,
      debugger: home.debugger,
    });
    await session.open((kit) => build(run, buildFolder, start, home, kit));
    return session;
  },
});
export const cppDriver = cppDriverWith(() => findNative());

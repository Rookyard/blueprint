/** What a project written in C or C++ can start. Only reads its files. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { DebugTarget } from '../../../shared';
import type { DebugProject } from '../driver';
import { isProgram } from './native-home';
import { folderOf, inFolder, nameOf, nearTop, skim } from './skim';

/** How something is started. It travels in the target's id, so "again" means the same thing. */
export interface CppRun {
  how: 'cmake' | 'make' | 'file' | 'program';
  /** Where the project's `CMakeLists.txt` or `Makefile` is, by project path. Empty for the project itself. */
  folder: string;
  /** The target, or the file by project path. */
  what: string;
}
export interface CppFound {
  run: CppRun;
  title: string;
  kind: DebugTarget['kind'];
  path?: string;
  /** Where CMake builds, by project path. Null when nobody set that up yet. */
  buildFolder?: string | null;
}
const HOW: Array<CppRun['how']> = ['cmake', 'make', 'file', 'program'];
export const idOf = ({ how, folder, what }: CppRun) => `cpp:${JSON.stringify([how, folder, what])}`;
export function runOf(id: string): CppRun | null {
  try {
    const [how, folder, what] = JSON.parse(id.slice('cpp:'.length));
    if (!HOW.includes(how) || typeof folder !== 'string' || typeof what !== 'string') return null;
    // It has to stay what it was found as: a name in the project, and nothing a program reads as a switch.
    if (/^-|(^|[\\/])\.\.([\\/]|$)/.test(what) || path.isAbsolute(what)) return null;
    if (/^-|(^|[\\/])\.\.([\\/]|$)/.test(folder) || path.isAbsolute(folder)) return null;
    return { how, folder, what };
  } catch {
    return null;
  }
}
const isSource = (file: string) => /\.(c|cc|cpp|cxx|c\+\+|m|mm)$/i.test(file);
/** Objective-C is C with more in it. Only `.mm` is C++ with the same. */
export const isPlainC = (file: string) => /\.(c|m)$/i.test(file);
/** `#import <Foundation/Foundation.h>` and `@import AppKit;` */
export const partsIn = (text: string): string[] => [
  ...new Set(
    [...text.matchAll(/^[ \t]*(?:#[ \t]*(?:import|include)[ \t]*<(\w+)\/|@import[ \t]+(\w+))/gm)].flatMap(
      ([, first, second]) => first ?? second ?? [],
    ),
  ),
];
/** Comments and texts could have anything in them. */
const STARTS = /^[ \t]*(?:[\w:]+\s+){0,6}(?:int|void|auto)\s+(?:\w+\s+){0,3}w?main\s*\(/m;
/** Names can be made of names that are made of names, and so grow without end. */
const LONGEST = 20_000;
const isTestName = (name: string) => /(^|[-_.])tests?([-_.]|$)|tests?$/i.test(name);

export interface CMakeProgram {
  name: string;
  folder: string;
  sources: string[];
}
/** `add_executable(shop main.c tea.c)`, with the few names a file gives itself put in. */
export function readCMake(text: string, folder: string): { isTop: boolean; programs: CMakeProgram[] } {
  const plain = text.replace(/#\[\[[\s\S]*?(?:\]\]|$)/g, '').replace(/#[^\n]*/g, '');
  const known = new Map<string, string>();
  const project = /^[ \t]*project\s*\(\s*"?([\w.+-]+)/im.exec(plain)?.[1];
  if (project) known.set('PROJECT_NAME', project).set('CMAKE_PROJECT_NAME', project);
  const fill = (words: string) => {
    let left = LONGEST;
    return words.replace(/\$\{(\w+)\}/g, (whole, name: string) => {
      const value = known.get(name) ?? whole;
      left -= value.length;
      return left > 0 ? value : whole;
    });
  };
  const programs: CMakeProgram[] = [];
  for (const [, call = '', inside = ''] of plain.matchAll(
    /^[ \t]*(set|add_executable|qt_add_executable)\s*\(([^()]*)\)/gim,
  )) {
    const [name, ...rest] = fill(inside)
      .trim()
      .split(/[\s;]+/)
      .map((word) => word.replace(/^"|"$/g, ''));
    if (!name) continue;
    if (call.toLowerCase() === 'set') known.set(name, rest.join(' '));
    else if (!/^(IMPORTED|ALIAS)$/.test(rest[0] ?? '') && /^[\w.+-]+$/.test(name))
      programs.push({ name, folder, sources: rest.filter(isSource).map((file) => inFolder(folder, file)) });
  }
  return { isTop: project !== undefined, programs };
}

/** Programs of a Makefile: targets whose recipe puts something together. */
export function readMake(text: string): string[] {
  const known = new Map<string, string>();
  const joined = text.replace(/\\\r?\n/g, ' ');
  for (const [, name, value = ''] of joined.matchAll(/^([\w.-]+)[ \t]*(?::|\?|::)?=(.*)$/gm))
    if (name && !known.has(name)) known.set(name, value.replace(/#.*$/, '').trim());
  let left = LONGEST;
  const inside = (words: string, deep: number): string =>
    words.replace(/\$[({]([\w.-]+)[)}]/g, (whole, name: string) => {
      const value = deep < 5 ? known.get(name) : undefined;
      if (value === undefined || left <= 0) return whole;
      left -= 1 + value.length;
      return inside(value, deep + 1);
    });
  const fill = (words: string): string => {
    left = LONGEST;
    return inside(words, 0);
  };
  const found: string[] = [];
  const phony = /^\.PHONY\s*:\s*(.*)$/gm;
  const pretend = new Set([...joined.matchAll(phony)].flatMap(([, names]) => fill(names ?? '').split(/\s+/)));
  for (const [, names = '', needs = '', recipe = ''] of joined.matchAll(
    /^([^\s:#=][^:#=\n]*):(?!=)([^\n;]*)(?:;[^\n]*)?\n((?:\t[^\n]*\n?)*)/gm,
  )) {
    for (const name of fill(names).split(/\s+/)) {
      if (!/^[\w./+-]+$/.test(name) || /^[.-]|\.(o|a|so|dylib|dll|d|h|hpp|c|cc|cpp)$/.test(name)) continue;
      const links = /\$[({](CC|CXX|LD|LINK\.\w+)[)}]|\b(cc|gcc|g\+\+|clang|clang\+\+|c\+\+)\b/.test(recipe);
      const makes = links && !/(^|\s)-c(\s|$)/.test(recipe);
      // `tea: tea.o steep.o` alone is enough: make knows how to do that by itself.
      const known = !recipe.trim() && /\.o(\s|$)|\$[({]\w*OBJ\w*[)}]/.test(needs);
      if (!pretend.has(name) && (makes || known) && !found.includes(name)) found.push(name);
    }
  }
  return found;
}

/** A folder where CMake was set up already. Those are in no list of a project's files. */
async function buildFolderOf(root: string, folder: string): Promise<string | null> {
  const at = path.join(root, folder);
  const names = async (inside: string) =>
    (await fs.readdir(path.join(at, inside), { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => (inside ? `${inside}/${name}` : name));
  const near = (await names('')).filter((name) => /build|debug|out/i.test(name));
  const places = [...near, ...(await names('out/build')), ...(await names('build'))];
  // The one for finding mistakes before the one for giving away.
  const order = (name: string) => (/debug/i.test(name) ? 0 : /rel/i.test(name) ? 2 : 1);
  for (const place of places.sort((a, b) => order(a) - order(b) || nearTop(a, b))) {
    const cache = await fs.readFile(path.join(at, place, 'CMakeCache.txt'), 'utf8').catch(() => null);
    if (cache !== null) return inFolder(folder, place);
  }
  return null;
}
/** Programs that lie in a project already, where people usually put them. */
async function programsIn(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const folder of ['', 'bin', 'build', 'out', 'build/Debug']) {
    const entries = await fs.readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries.slice(0, 400)) {
      if (!entry.isFile() || !/^[^.]+(\.(exe|out))?$/i.test(entry.name)) continue;
      const file = inFolder(folder, entry.name);
      if (await isProgram(path.join(root, file))) found.push(file);
    }
  }
  return found;
}

interface World {
  files: Set<string>;
  cmake: CMakeProgram[];
  top: string;
  /** By folder. */
  make: Map<string, string[]>;
}
async function look(project: DebugProject): Promise<World> {
  const files = new Set(await project.files());
  const isMake = (file: string) => /^(GNUm|M|m)akefile$/.test(nameOf(file));
  const texts = await skim(project, (file) => nameOf(file) === 'CMakeLists.txt' || isMake(file));
  const world: World = { files, cmake: [], top: '', make: new Map() };
  let top: string | null = null;
  for (const [file, text] of texts) {
    const folder = folderOf(file);
    if (isMake(file)) world.make.set(folder, readMake(text));
    else {
      const { isTop, programs } = readCMake(text, folder);
      if (isTop) top ??= folder;
      world.cmake.push(...programs);
    }
  }
  world.top = top ?? '';
  return world;
}
const several = (title: string, folder: string) => (folder ? `${title} (${folder})` : title);

function cmakeFound(
  program: CMakeProgram,
  world: World,
  buildFolder: string | null,
  file?: string,
): CppFound {
  const main = file ?? program.sources.find((one) => world.files.has(one));
  return {
    run: { how: 'cmake', folder: world.top, what: program.name },
    title: program.name,
    kind: isTestName(program.name) ? 'test' : 'script',
    ...(main && { path: main }),
    buildFolder,
  };
}
const makeFound = (folder: string, what: string): CppFound => ({
  run: { how: 'make', folder, what },
  title: several(what, folder),
  kind: isTestName(what) ? 'test' : 'script',
});
const fileFound = (file: string): CppFound => ({
  run: { how: 'file', folder: '', what: file },
  title: file,
  kind: 'file',
  path: file,
});

export async function findCppTargets(project: DebugProject): Promise<CppFound[]> {
  const all = await project.files();
  if (!all.some((file) => isSource(file) || /\.(h|hh|hpp)$/i.test(file))) return [];
  const world = await look(project);
  const found: CppFound[] = [];
  if (world.cmake.length) {
    const buildFolder = await buildFolderOf(project.root, world.top);
    found.push(...world.cmake.map((one) => cmakeFound(one, world, buildFolder)));
  }
  for (const [folder, names] of world.make) found.push(...names.map((name) => makeFound(folder, name)));
  if (found.length) {
    const tests = (one: CppFound) => Number(one.kind === 'test');
    return found.sort((a, b) => tests(a) - tests(b));
  }
  // Nothing says how it's built, so every file with a beginning is a program of its own.
  const texts = await skim(project, isSource);
  const alone = [...texts].filter(([, text]) => STARTS.test(text)).map(([file]) => fileFound(file));
  const ready = (await programsIn(project.root)).map(
    (file): CppFound => ({ run: { how: 'program', folder: '', what: file }, title: file, kind: 'script' }),
  );
  return [...alone.slice(0, 40), ...ready];
}

export async function cppFile(project: DebugProject, file: string): Promise<CppFound | null> {
  if (!isSource(file)) {
    if (/\.\w+$/.test(file) && !/\.(exe|out)$/i.test(file)) return null;
    return (await isProgram(path.join(project.root, file)))
      ? { run: { how: 'program', folder: '', what: file }, title: file, kind: 'script' }
      : null;
  }
  const text = await project.read(file);
  if (text === null) return null;
  const world = await look(project);
  const owner = world.cmake.find(({ sources }) => sources.includes(file));
  if (owner) return cmakeFound(owner, world, await buildFolderOf(project.root, world.top), file);
  if (!STARTS.test(text)) return null;
  const name = nameOf(file).replace(/\.\w+$/, '');
  for (const [folder, names] of world.make) {
    if (folder && !file.startsWith(`${folder}/`)) continue;
    const what = names.find((one) => nameOf(one) === name) ?? (names.length === 1 ? names[0] : undefined);
    if (what) return { ...makeFound(folder, what), path: file };
  }
  return fileFound(file);
}
export function commandOf({ run, buildFolder }: CppFound): string {
  const { how, folder, what } = run;
  const cd = folder ? `cd ${folder} && ` : '';
  if (how === 'cmake') return `cmake --build ${buildFolder ?? inFolder(folder, 'build')} --target ${what}`;
  if (how === 'make') return `${cd}make ${what}`;
  return how === 'program' ? `./${what}` : `${isPlainC(what) ? 'cc' : 'c++'} -g ${what}`;
}

/** What a project written in Go can start. Only reads its files. */
import type { DebugTarget } from '../../../shared';
import type { DebugProject } from '../driver';
import { folderOf, inFolder, nameOf, nearTop, skim } from './skim';

/** How something is started. It travels in the target's id, so "again" means the same thing. */
export interface GoRun {
  /** Where `go.mod` is, by project path. Empty for the project itself. */
  folder: string;
  mode: 'debug' | 'test';
  /** As Go wants it: `.`, `./cmd/shop`, or one file. */
  what: string;
  /** Only these tests. */
  only?: string;
}
export interface GoFound {
  run: GoRun;
  title: string;
  kind: DebugTarget['kind'];
  path?: string;
}

export const idOf = ({ folder, mode, what, only }: GoRun) =>
  `go:${JSON.stringify([folder, mode, what, ...(only ? [only] : [])])}`;
export function runOf(id: string): GoRun | null {
  try {
    const [folder, mode, what, only] = JSON.parse(id.slice('go:'.length));
    if (typeof folder !== 'string' || typeof what !== 'string' || !/^\.($|\/)/.test(what)) return null;
    return mode === 'debug' || mode === 'test'
      ? { folder, mode, what, ...(only && { only: String(only) }) }
      : null;
  } catch {
    return null;
  }
}
export const commandOf = ({ mode, what, only }: GoRun) =>
  mode === 'debug' ? `go run ${what}` : `go test -v ${what}${only ? ` -run "${only}"` : ''}`;

const isTest = (file: string) => file.endsWith('_test.go');
/** Files that aren't part of their package, like generators. They're started one by one. */
const ALONE = /^\/\/(go:build|\s*\+build)\s+ignore\b/m;
const starts = (text: string) => /^package\s+main\b/m.test(text) && /^func\s+main\s*\(\s*\)/m.test(text);
const testsIn = (text: string) =>
  [...text.matchAll(/^func\s+((?:Test|Fuzz|Example)(?![a-z])\w*)\s*\(/gm)].map((found) => found[1] as string);

function moduleOf(file: string, files: Set<string>): string {
  for (let folder = folderOf(file); folder; folder = folderOf(folder)) {
    if (files.has(`${folder}/go.mod`)) return folder;
  }
  return '';
}
/** `./cmd/shop`, from where `go.mod` is. */
const fromModule = (folder: string, target: string) => {
  const inside = folder ? target.slice(folder.length + 1) : target;
  return inside ? `./${inside}` : '.';
};
const placed = (title: string, folder: string) => (folder ? `${title} (${folder})` : title);

function packageRun(folder: string, files: Set<string>): GoFound {
  const home = moduleOf(inFolder(folder, 'x'), files);
  const run: GoRun = { folder: home, mode: 'debug', what: fromModule(home, folder) };
  return { run, title: placed(commandOf(run), home), kind: 'script' };
}
function fileRun(file: string, files: Set<string>): GoFound {
  const home = moduleOf(file, files);
  return {
    run: { folder: home, mode: 'debug', what: fromModule(home, file) },
    title: file,
    kind: 'file',
    path: file,
  };
}
function packageTests(folder: string, files: Set<string>): GoFound {
  const home = moduleOf(inFolder(folder, 'x'), files);
  const title = `Tests of ${folder ? nameOf(folder) : 'the main package'}`;
  return { run: { folder: home, mode: 'test', what: fromModule(home, folder) }, title, kind: 'test' };
}

export async function findGoTargets(project: DebugProject): Promise<GoFound[]> {
  const files = new Set(await project.files());
  const texts = await skim(project, (file) => file.endsWith('.go'));
  const packages = new Map<string, GoFound>();
  const alone: GoFound[] = [];
  const tests = new Map<string, GoFound>();
  for (const [file, text] of texts) {
    const folder = folderOf(file);
    if (isTest(file)) {
      if (testsIn(text).length) tests.set(folder, packageTests(folder, files));
    } else if (starts(text)) {
      if (ALONE.test(text)) alone.push(fileRun(file, files));
      else if (!packages.has(folder)) packages.set(folder, { ...packageRun(folder, files), path: file });
    }
  }
  const inOrder = (found: Map<string, GoFound>) =>
    [...found].sort(([a], [b]) => nearTop(a, b)).map(([, target]) => target);
  return [...inOrder(packages), ...inOrder(tests), ...alone];
}

export async function goFile(project: DebugProject, file: string): Promise<GoFound | null> {
  if (!file.endsWith('.go')) return null;
  const files = new Set(await project.files());
  const text = await project.read(file);
  if (text === null) return null;
  const folder = folderOf(file);
  if (isTest(file)) {
    const names = testsIn(text);
    if (!names.length) return null;
    const whole = packageTests(folder, files);
    const title = `Tests of ${nameOf(file).replace(/_test\.go$/, '.go')}`;
    return { ...whole, title, path: file, run: { ...whole.run, only: `^(${names.join('|')})$` } };
  }
  if (starts(text) && ALONE.test(text)) return fileRun(file, files);
  // The other files of its package say whether it starts, or what tests it.
  const beside = await skim(project, (other) => folderOf(other) === folder && other.endsWith('.go'));
  if (
    /^package\s+main\b/m.test(text) &&
    [...beside].some(([other, t]) => !isTest(other) && starts(t) && !ALONE.test(t))
  )
    return { ...packageRun(folder, files), path: file };
  if ([...beside].some(([other, t]) => isTest(other) && testsIn(t).length))
    return { ...packageTests(folder, files), path: file };
  return null;
}

/** The first thing of the person's own that runs, for stopping there. */
export function entryOf(mode: GoRun['mode'], texts: string[], only?: string): string[] {
  if (mode === 'debug') return ['main.main'];
  const wanted = only ? new RegExp(only) : null;
  return texts.flatMap((text) => {
    const name = /^package\s+(\w+)/m.exec(text)?.[1];
    return name
      ? testsIn(text)
          .filter((test) => !wanted || wanted.test(test))
          .map((test) => `${name}.${test}`)
      : [];
  });
}

/** What a project written in Python can start. Only reads its files. */
import type { DebugTarget } from '../../../shared';
import type { DebugProject } from '../driver';
import { folderOf, inFolder, nameOf, skim } from './skim';

/** How something is started. It travels in the target's id, so "again" means the same thing. */
export interface PythonRun {
  /** Where it's started, by project path. Empty for the project itself. */
  folder: string;
  how: 'file' | 'module';
  what: string;
  args: string[];
}
export interface PythonFound {
  run: PythonRun;
  title: string;
  kind: DebugTarget['kind'];
  path?: string;
  /** A package it can't do without. */
  needs?: string;
}

export const idOf = ({ folder, how, what, args }: PythonRun) =>
  `python:${JSON.stringify([folder, how, what, ...args])}`;
export function runOf(id: string): PythonRun | null {
  try {
    const [folder, how, what, ...args] = JSON.parse(id.slice('python:'.length));
    if ([folder, what, ...args].some((part) => typeof part !== 'string')) return null;
    return how === 'file' || how === 'module' ? { folder, how, what, args } : null;
  } catch {
    return null;
  }
}
/** The part after the name of Python's own program. */
export const argumentsOf = ({ how, what, args }: PythonRun) => [
  ...(how === 'module' ? ['-m'] : []),
  what,
  ...args,
];

const HAS_MAIN = /^if\s+__name__\s*==\s*(['"])__main__\1/m;
const RELATIVE = /^[ \t]*from\s+\.+\w*\s+import\b/m;
const TEST_FILE = /^(test_.*|.*_test|tests)\.py$/;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where Python has to stand for `import` to find this file, and what it's called from there. */
export function importPlace(file: string, text: string, files: Set<string>) {
  let folder = folderOf(file);
  while (folder && files.has(`${folder}/__init__.py`)) folder = folderOf(folder);
  // Folders without an `__init__.py` can be packages too. What the file imports tells where they start.
  const parents = folderOf(file).split('/').filter(Boolean);
  const top = parents.findIndex((name) =>
    new RegExp(`^\\s*(from|import)\\s+${escaped(name)}\\b`, 'm').test(text),
  );
  const higher = parents.slice(0, top).join('/');
  if (top >= 0 && higher.length < folder.length) folder = higher;
  const inside = folder ? file.slice(folder.length + 1) : file;
  const names = inside.replace(/(\/__init__)?\.py$/, '').split('/');
  return names.every((name) => /^[^\W\d]\w*$/u.test(name)) ? { folder, module: names.join('.') } : null;
}

interface Look {
  files: Set<string>;
  texts: Map<string, string>;
  pytest: boolean;
}

function webApps(file: string, text: string, { files }: Look): PythonFound[] {
  const place = importPlace(file, text, files);
  if (!place) return [];
  const { folder, module } = place;
  const found: PythonFound[] = [];
  const add = (what: string, args: string[], title: string) =>
    found.push({
      run: { folder, how: 'module', what, args },
      title,
      kind: 'script',
      path: file,
      needs: what,
    });
  if (/^[ \t]*(from|import)\s+flask\b/m.test(text)) {
    const name = /^(\w+)\s*(?::\s*\w+\s*)?=\s*Flask\(/m.exec(text)?.[1];
    if (name || /^def\s+(create_app|make_app)\(/m.test(text)) {
      const app = name && !/^(app|application)$/.test(name) ? `${module}:${name}` : module;
      add('flask', ['--app', app, 'run', '--no-debugger', '--no-reload'], `flask run (${file})`);
    }
  }
  if (/^[ \t]*(from|import)\s+(fastapi|starlette)\b/m.test(text)) {
    const name = /^(\w+)\s*(?::\s*\w+\s*)?=\s*(?:FastAPI|Starlette)\(/m.exec(text)?.[1];
    if (name) add('uvicorn', [`${module}:${name}`], `uvicorn ${module}:${name}`);
  }
  return found;
}

const PROJECT_FILES = [
  'pyproject.toml',
  'pytest.ini',
  'setup.cfg',
  'setup.py',
  'manage.py',
  'requirements.txt',
];
/** The project inside the project a file belongs to: tests start from there. */
function homeOf(file: string, files: Set<string>): string {
  for (let folder = folderOf(file); folder; folder = folderOf(folder)) {
    if (PROJECT_FILES.some((name) => files.has(`${folder}/${name}`))) return folder;
  }
  return '';
}
const isTest = (file: string, text: string) =>
  TEST_FILE.test(nameOf(file)) && /^(async\s+)?def\s+test|^class\s+\w*Test|\bTestCase\b/m.test(text);
const usesPytest = (text: string, look: Look) =>
  look.pytest || /^[ \t]*(from|import)\s+pytest\b/m.test(text) || /^(async\s+)?def\s+test/m.test(text);

function testsIn(file: string, text: string, look: Look): PythonFound {
  const folder = homeOf(file, look.files);
  const inside = folder ? file.slice(folder.length + 1) : file;
  const own = nameOf(file).replace(/^test_|_test(?=\.py$)/g, '');
  const title = `Tests of ${/^tests?\.py$/.test(own) && folderOf(file) ? nameOf(folderOf(file)) : own}`;
  const found = { title, kind: 'test' as const, path: file };
  if (usesPytest(text, look))
    return { ...found, run: { folder, how: 'module', what: 'pytest', args: [inside] }, needs: 'pytest' };
  if (/\bdjango\b/.test(text) && look.files.has(inFolder(folder, 'manage.py'))) {
    const label = inside.replace(/\.py$/, '').replaceAll('/', '.');
    return {
      ...found,
      run: { folder, how: 'file', what: 'manage.py', args: ['test', label] },
      needs: 'django',
    };
  }
  return { ...found, run: { folder, how: 'module', what: 'unittest', args: [inside] } };
}
/** Everything at once, for each project inside the project that has more than one file of them. */
function allTests(tests: PythonFound[]): PythonFound[] {
  const groups = Map.groupBy(tests, ({ run }) => `${run.folder}\n${run.what}`);
  return [...groups.values()].flatMap((group): PythonFound[] => {
    const [first] = group;
    if (!first || group.length < 2) return [];
    const { folder, how, what } = first.run;
    const title = folder ? `All tests in ${folder}` : 'All tests';
    const all = (args: string[]) => [{ ...first, path: undefined, title, run: { folder, how, what, args } }];
    if (what === 'pytest') return all([]);
    if (what === 'manage.py') return all(['test']);
    // unittest only looks in the folder it's given.
    const folders = group.map(({ run }) => `${folderOf(run.args[0] ?? '')}/`);
    let start = folderOf(first.run.args[0] ?? '');
    while (start && !folders.every((other) => other.startsWith(`${start}/`))) start = folderOf(start);
    const pattern = group.some(({ path }) => nameOf(path ?? '').startsWith('test'))
      ? []
      : ['-p', '*_test.py'];
    return all(['discover', ...(start ? ['-s', start] : []), ...pattern]);
  });
}

function fileIn(file: string, text: string, { files }: Look): PythonFound {
  // A file with `from . import x` only works as a part of its package.
  const place = RELATIVE.test(text) ? importPlace(file, text, files) : null;
  return {
    run: place
      ? { folder: place.folder, how: 'module', what: place.module, args: [] }
      : { folder: '', how: 'file', what: file, args: [] },
    title: file,
    kind: 'file',
    path: file,
  };
}
function packageIn(file: string, text: string, { files }: Look): PythonFound | null {
  const place = importPlace(`${folderOf(file)}/__init__.py`, text, files);
  if (!folderOf(file) || !place) return null;
  const run: PythonRun = { folder: place.folder, how: 'module', what: place.module, args: [] };
  return { run, title: `python -m ${place.module}`, kind: 'script', path: file };
}
function django(file: string): PythonFound {
  return {
    // The one that starts over by itself is a second program, and loses its breakpoints for a moment.
    run: { folder: '', how: 'file', what: file, args: ['runserver', '--noreload'] },
    title: `${file} runserver`,
    kind: 'script',
    path: file,
    needs: 'django',
  };
}
const isDjango = (file: string, text: string) => nameOf(file) === 'manage.py' && /\bdjango\b/i.test(text);

const isPython = (file: string) => file.endsWith('.py');
const SETTINGS = /(^|\/)(pyproject\.toml|pytest\.ini|tox\.ini|setup\.cfg|requirements[\w.-]*\.txt|Pipfile)$/;
async function lookAt(project: DebugProject, only?: string): Promise<Look> {
  const files = new Set(await project.files());
  const texts = await skim(
    project,
    only ? (file) => file === only || SETTINGS.test(file) : (file) => isPython(file) || SETTINGS.test(file),
  );
  const pytest =
    [...files].some((file) => nameOf(file) === 'conftest.py') ||
    [...texts].some(([file, text]) => SETTINGS.test(file) && /\bpytest\b/.test(text));
  return { files, texts, pytest };
}

/** People find what they need in a list like this or by opening the file. Nobody reads hundreds. */
const MOST_FILES = 40;

export async function findPythonTargets(project: DebugProject): Promise<PythonFound[]> {
  const look = await lookAt(project);
  const servers: PythonFound[] = [];
  const packages: PythonFound[] = [];
  const files: PythonFound[] = [];
  const tests: PythonFound[] = [];
  for (const [file, text] of look.texts) {
    if (!isPython(file)) continue;
    if (isDjango(file, text)) servers.unshift(django(file));
    else if (isTest(file, text)) tests.push(testsIn(file, text, look));
    else {
      servers.push(...webApps(file, text, look));
      const whole = nameOf(file) === '__main__.py' ? packageIn(file, text, look) : null;
      if (whole) packages.push(whole);
      else if (HAS_MAIN.test(text) && nameOf(file) !== 'setup.py') files.push(fileIn(file, text, look));
    }
  }
  return [
    ...servers,
    ...packages,
    ...files.slice(0, MOST_FILES),
    ...allTests(tests),
    ...tests.slice(0, MOST_FILES),
  ];
}

export async function pythonFile(project: DebugProject, file: string): Promise<PythonFound | null> {
  if (!isPython(file)) return null;
  const text = await project.read(file);
  if (text === null) return null;
  const look = await lookAt(project, file);
  if (isDjango(file, text)) return django(file);
  if (isTest(file, text)) return testsIn(file, text, look);
  if (nameOf(file) === '__main__.py') return packageIn(file, text, look) ?? fileIn(file, text, look);
  return webApps(file, text, look)[0] ?? fileIn(file, text, look);
}

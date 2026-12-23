/**
 * Which Python a project runs with, and whether debugpy is there.
 *
 * A project can come with a Python of its own, in `.venv`. That one only runs once the person starts
 * something: until then its folders are read, nothing more. The person's own Python is asked, from a
 * folder without anything of the project in it.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  type Computer,
  findProgram,
  readEnv,
  searchFolders,
  thisComputer,
  windowsFolders,
} from '../../agents/find';
import { programEnv, runOnce } from '../../agents/launch';

export interface Python {
  /** Full path. Null when there's no Python at all. */
  file: string | null;
  /** How a person starts it from a folder of the project. */
  typed(from?: string): string;
  /** Where debugpy is. Null when it isn't. */
  debugpy: string | null;
  /** The tools for tests and web apps that are there. */
  has: string[];
  /** What to run to get packages. */
  install(packages: string[]): string;
  /** For one that belongs to a project: the folder of its programs, and its own. */
  folder?: { programs: string; root: string };
}

/** What a target can need beside debugpy. */
const TOOLS = ['pytest', 'flask', 'uvicorn', 'django'];

const isThere = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  );
const list = (folder: string) => fs.readdir(folder).catch(() => [] as string[]);
const readText = (file: string) => fs.readFile(file, 'utf8').catch(() => null);

/** The Python inside a virtual environment, or a folder of conda. Null when it isn't one. */
async function pythonIn(folder: string): Promise<{ file: string; programs: string } | null> {
  const places =
    process.platform === 'win32'
      ? [path.join(folder, 'Scripts', 'python.exe'), path.join(folder, 'python.exe')]
      : [path.join(folder, 'bin', 'python'), path.join(folder, 'bin', 'python3')];
  for (const file of places) if (await isThere(file)) return { file, programs: path.dirname(file) };
  return null;
}
/** Where packages of a virtual environment are. */
async function packagesIn(folder: string): Promise<string[]> {
  const places = [path.join(folder, 'Lib', 'site-packages')];
  for (const name of await list(path.join(folder, 'lib'))) {
    if (/^python3/.test(name)) places.push(path.join(folder, 'lib', name, 'site-packages'));
  }
  return places;
}

/** As it's typed in a folder of the project. Only what's outside the project needs its whole path. */
export function typedPath(root: string, file: string, from: string = root): string {
  const inside = path.relative(root, file);
  const outside = inside.startsWith('..') || path.isAbsolute(inside);
  const short = outside ? file : path.relative(from, file).replace(/\.exe$/i, '');
  return /\s/.test(short) ? `"${short}"` : short;
}

async function fromFolder(root: string, folder: string): Promise<Python | null> {
  const found = await pythonIn(folder);
  if (!found) return null;
  let debugpy: string | null = null;
  const has: string[] = [];
  for (const packages of await packagesIn(folder)) {
    if (await isThere(path.join(packages, 'debugpy', 'adapter', '__main__.py')))
      debugpy ??= path.join(packages, 'debugpy');
    for (const name of [...TOOLS, 'pip']) if (await isThere(path.join(packages, name))) has.push(name);
  }
  const typed = (from?: string) => typedPath(root, found.file, from);
  return {
    file: found.file,
    typed,
    debugpy,
    has,
    install: (packages) =>
      // uv makes environments without pip.
      has.includes('pip')
        ? `${typed()} -m pip install ${packages.join(' ')}`
        : `uv pip install --python ${typed()} ${packages.join(' ')}`,
    folder: { programs: found.programs, root: folder },
  };
}

/** The environment Poetry keeps for a project, somewhere else. Its name comes from the project's. */
export async function poetryFolder(
  folder: string,
  computer: Computer = thisComputer,
): Promise<string | null> {
  const about = await readText(path.join(folder, 'pyproject.toml'));
  if (!about || !(/^\[tool\.poetry\b/m.test(about) || (await isThere(path.join(folder, 'poetry.lock')))))
    return null;
  const name = /^name\s*=\s*["']([^"']+)["']/m.exec(about)?.[1];
  if (!name) return null;
  const real = await fs.realpath(folder).catch(() => folder);
  const spelled = process.platform === 'win32' ? real.toLowerCase().replaceAll('/', '\\') : real;
  const mark = createHash('sha256').update(spelled).digest('base64url').slice(0, 8);
  const start = `${name
    .toLowerCase()
    .replace(/[ $`!*@"\\\r\n\t]/g, '_')
    .slice(0, 42)}-${mark}-py`;
  const { env, home } = computer;
  const cache =
    readEnv(env, 'POETRY_CACHE_DIR') ??
    (computer.platform === 'win32'
      ? path.join(windowsFolders(computer).local, 'pypoetry', 'Cache')
      : computer.platform === 'darwin'
        ? path.join(home, 'Library', 'Caches', 'pypoetry')
        : path.join(env.XDG_CACHE_HOME ?? path.join(home, '.cache'), 'pypoetry'));
  const place = readEnv(env, 'POETRY_VIRTUALENVS_PATH') ?? path.join(cache, 'virtualenvs');
  const found = (await list(place)).filter((entry) => entry.startsWith(start)).sort();
  return found.length ? path.join(place, found.at(-1) as string) : null;
}

/** Says where it is and what it has, without loading any of it. The empty entry is the working folder. */
const ASK = `import sys
sys.path[:] = [p for p in sys.path if p]
import importlib.util, json, os, sysconfig
spec = importlib.util.find_spec("debugpy")
print("@@" + json.dumps([sys.executable, spec and spec.origin and os.path.dirname(spec.origin),
  [n for n in "${TOOLS.join(' ')}".split() if importlib.util.find_spec(n)],
  os.path.exists(os.path.join(sysconfig.get_path("stdlib"), "EXTERNALLY-MANAGED"))]))`;

type Answer = [file: string, debugpy: string | null, has: string[], managed: boolean] | null;
const asked = new Map<string, { at: number; answer: Promise<Answer> }>();
/** Long enough for one look around, short enough to notice what somebody just installed. */
const GOOD_FOR = 5000;

function ask(file: string, args: string[]): Promise<Answer> {
  const key = [file, ...args].join('\n');
  const known = asked.get(key);
  if (known && Date.now() - known.at < GOOD_FOR) return known.answer;
  const answer = (async (): Promise<Answer> => {
    const { output, code } = await runOnce({
      file,
      args: [...args, '-c', ASK],
      cwd: path.dirname(file),
      env: await programEnv({ set: { PYTHONIOENCODING: 'utf-8' } }),
      timeout: 15_000,
    });
    // Windows has a "python3" that only opens the Store.
    if (code !== 0) return null;
    return JSON.parse(output.slice(output.indexOf('@@') + 2).split('\n')[0] ?? '');
  })().catch(() => null);
  asked.set(key, { at: Date.now(), answer });
  return answer;
}

/** `py -3` is how Windows finds the newest one. Its installer doesn't always add `python` to the PATH. */
const own = (windows: boolean) => [
  ...(windows ? [{ name: 'py', args: ['-3'] }] : []),
  { name: 'python3', args: [] },
  { name: 'python', args: [] },
];

/** This one is asked what it has, so it runs. One that came with the project only runs when somebody starts it. */
export async function ownPython(root: string, computer: Computer = thisComputer): Promise<Python> {
  const windows = process.platform === 'win32';
  const real = await fs.realpath(root).catch(() => root);
  const isOwn = (folder: string) =>
    [root, real].every((top) => {
      const inside = path.relative(top, folder);
      return inside.startsWith('..') || path.isAbsolute(inside);
    });
  const folders = (await searchFolders(computer)).filter(isOwn);
  for (const { name, args } of own(windows)) {
    const program = await findProgram([name], computer, folders);
    const answer = program && (await ask(program, args));
    if (!answer) continue;
    const [file, debugpy, has, managed] = answer;
    const typed = [name, ...args].join(' ');
    const lists = (await isThere(path.join(root, 'requirements.txt'))) ? ' -r requirements.txt' : '';
    return {
      file,
      typed: () => typed,
      debugpy,
      has,
      install: (packages) =>
        // Python of the system itself refuses packages, and asks for an environment of the project's own.
        managed && !windows
          ? `python3 -m venv .venv && .venv/bin/python -m pip install ${packages.join(' ')}${lists}`
          : `${typed} -m pip install ${packages.join(' ')}`,
    };
  }
  return {
    file: null,
    typed: () => (windows ? 'py -3' : 'python3'),
    debugpy: null,
    has: [],
    install: () => '',
  };
}

/** The Python for something in `folder`. Looks from there up to the project, then around it. */
export async function findPython(root: string, folder: string = root): Promise<Python> {
  for (let at = folder; ; at = path.dirname(at)) {
    for (const name of ['.venv', 'venv', 'env']) {
      const found = await fromFolder(root, path.join(at, name));
      if (found) return found;
    }
    const poetry = await poetryFolder(at);
    const found = poetry && (await fromFolder(root, poetry));
    if (found) return found;
    if (at === root || path.relative(root, at).startsWith('..') || path.dirname(at) === at) break;
  }
  // The app was started from a terminal where one of these is switched on.
  for (const name of ['VIRTUAL_ENV', 'CONDA_PREFIX']) {
    const active = readEnv(process.env, name);
    const found = active && path.isAbsolute(active) && (await fromFolder(root, active));
    if (found) return found;
  }
  return ownPython(root);
}

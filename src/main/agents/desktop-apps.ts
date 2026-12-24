/**
 * What the Claude and ChatGPT desktop apps bring along. Both work with a command line program that
 * other apps can run too, and both keep a copy of it in a folder of their own, off the PATH. The apps
 * replace that copy when they update, so a path from here is good for one start and never kept.
 *
 * Only program files are looked for. What the apps stored, such as a sign-in, is never opened.
 * Not tried with the real apps yet: the folders come from the vendors' pages and from bug reports.
 */
import path from 'node:path';
import { type Computer, newestFirst, windowsFolders } from './find';

export interface DesktopApp {
  /** As in "the Claude app". */
  name: string;
  /** The app itself is on this computer, and not only something it left behind. */
  here: boolean;
  /** Copies of the program that may start, the best guess first. */
  programs: string[];
  /** What's the matter when none of them does. */
  why: 'no-program' | 'locked';
  /** Folders it was looked for in. */
  looked: string[];
}

const nothing = async () => [];

export async function desktopApp(kind: string, computer: Computer): Promise<DesktopApp | null> {
  if (kind === 'claude-code') return claude(computer);
  if (kind === 'codex' && computer.platform !== 'linux') return codex(computer);
  return null;
}

/** Folders of Store apps, by the start of their name. The rest of the name differs between computers. */
async function storeFolders(computer: Computer, start: RegExp): Promise<string[]> {
  const at = path.win32.join(windowsFolders(computer).local, 'Packages');
  return (await (computer.list ?? nothing)(at))
    .filter((name) => start.test(name))
    .map((name) => path.win32.join(at, name));
}
const macApps = (computer: Computer, name: string) => [
  `/Applications/${name}.app`,
  path.posix.join(computer.home, 'Applications', `${name}.app`),
];
async function onlyThere(computer: Computer, files: string[]): Promise<string[]> {
  const there = await Promise.all(files.map((file) => computer.exists(file)));
  return files.filter((_, i) => there[i]);
}

/** The Code tab downloads Claude Code when it's first used: `claude-code/<version>/` in the app's data. */
async function claude(computer: Computer): Promise<DesktopApp> {
  const list = computer.list ?? nothing;
  const windows = computer.platform === 'win32';
  const { join } = windows ? path.win32 : path.posix;
  let here: boolean;
  let data: string[];
  if (windows) {
    const { roaming, local } = windowsFolders(computer);
    const store = await storeFolders(computer, /^Claude_/i);
    const plain = await list(join(local, 'AnthropicClaude'));
    here = store.length > 0 || plain.some((name) => /^(claude\.exe|app-\d.*)$/i.test(name));
    data = [
      join(roaming, 'Claude'),
      // Windows gives a Store app its own private version of the usual folders.
      ...store.map((folder) => join(folder, 'LocalCache', 'Roaming', 'Claude')),
      join(local, 'Claude-3p'),
      ...store.map((folder) => join(folder, 'LocalCache', 'Local', 'Claude-3p')),
    ];
  } else if (computer.platform === 'linux') {
    const settings = computer.env.XDG_CONFIG_HOME ?? join(computer.home, '.config');
    here = (await onlyThere(computer, ['/usr/bin/claude-desktop'])).length > 0;
    data = [join(settings, 'Claude'), join(settings, 'Claude-3p')];
  } else {
    here = (await Promise.all(macApps(computer, 'Claude').map(list))).some((inside) => inside.length > 0);
    const support = join(computer.home, 'Library', 'Application Support');
    data = [join(support, 'Claude'), join(support, 'Claude-3p')];
  }
  const versions = await Promise.all(
    data.map(async (folder) => {
      const at = join(folder, 'claude-code');
      return (await list(at)).filter((name) => /^v?\d+\.\d+/.test(name)).map((name) => ({ name, at }));
    }),
  );
  const programs = versions
    .flat()
    .sort((a, b) => newestFirst(a.name, b.name))
    .flatMap(({ name, at }) =>
      windows
        ? [join(at, name, 'claude.exe')]
        : [join(at, name, 'claude.app/Contents/MacOS/claude'), join(at, name, 'claude')],
    );
  return {
    name: 'Claude',
    here,
    programs: await onlyThere(computer, programs),
    why: 'no-program',
    looked: data.map((folder) => join(folder, 'claude-code')),
  };
}

/**
 * Codex is part of the ChatGPT app. On Windows that's a Store app, and Windows doesn't let other apps
 * start what's inside one. But the app copies the program out for itself, and that copy can be used.
 */
async function codex(computer: Computer): Promise<DesktopApp> {
  const list = computer.list ?? nothing;
  if (computer.platform === 'darwin') {
    const apps = ['ChatGPT', 'Codex'].flatMap((name) => macApps(computer, name));
    const programs = apps.map((app) => path.posix.join(app, 'Contents/Resources/codex'));
    const all = [...apps, ...macApps(computer, 'ChatGPT Classic')];
    const here = (await Promise.all(all.map(list))).some((inside) => inside.length > 0);
    return {
      name: 'ChatGPT',
      here,
      programs: await onlyThere(computer, programs),
      why: 'no-program',
      looked: programs.map((file) => path.posix.dirname(file)),
    };
  }
  const { join } = path.win32;
  const { local } = windowsFolders(computer);
  const store = await storeFolders(computer, /^OpenAI\.Codex_/i);
  const older = await storeFolders(computer, /^OpenAI\.ChatGPT/i);
  const bins = [local, ...store.map((folder) => join(folder, 'LocalCache', 'Local'))].map((folder) =>
    join(folder, 'OpenAI', 'Codex', 'bin'),
  );
  const copies = await Promise.all(
    bins.map(async (at) => {
      const inside = (await list(at)).filter((name) => !name.startsWith('.') && !name.includes('.exe'));
      return onlyThere(computer, [
        join(at, 'codex.exe'),
        // One folder for each version, named after its contents. `.staging-…` is one still being made.
        ...inside.map((name) => join(at, name, 'codex.exe')),
      ]);
    }),
  );
  // The names don't say which is newest, but the clock does.
  const age = async (file: string) => (await computer.changed?.(file).catch(() => 0)) ?? 0;
  const dated = await Promise.all(copies.flat().map(async (file) => ({ file, at: await age(file) })));
  dated.sort((a, b) => b.at - a.at);
  const plugins = join(computer.home, '.codex', 'plugins', '.plugin-appserver', 'codex.exe');
  return {
    name: 'ChatGPT',
    here: store.length > 0 || older.length > 0,
    programs: [...dated.map((copy) => copy.file), ...(await onlyThere(computer, [plugins]))],
    why: store.length > 0 ? 'locked' : 'no-program',
    looked: bins,
  };
}

/**
 * `Claude.exe` is the name of the desktop app and of the command line program. Starting the wrong one
 * just to ask for its version would open a window, so this looks first.
 */
export async function isWindowedApp(file: string, computer: Computer): Promise<boolean> {
  const windows = computer.platform === 'win32';
  const kit = windows ? path.win32 : path.posix;
  const real = (windows && (await computer.follow?.(file))) || file;
  // The app from the Store puts a link called `Claude.exe` on everyone's PATH, and that's the app.
  if (windows && /\\WindowsApps\\(Claude_[^\\]+\\.*|claude\.exe)$/i.test(real)) return true;
  const beside = windows
    ? [kit.join(kit.dirname(real), 'resources', 'app.asar')]
    : /\/Contents\/MacOS\/[^/]+$/.test(real)
      ? [kit.join(kit.dirname(real), '../Resources/app.asar')]
      : [];
  // The starter of an app that updates itself has the real one in a folder beside it.
  if (windows && /\\AnthropicClaude\\/i.test(real)) return true;
  // `exists` also asks whether a Mac may run the file, which is never so for this one. So ask the folder.
  for (const archive of beside) {
    if ((await (computer.list ?? nothing)(kit.dirname(archive))).includes('app.asar')) return true;
  }
  return false;
}

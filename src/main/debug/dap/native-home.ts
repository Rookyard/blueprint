/** Where the debuggers and compilers for programs without a runtime are. Only looks for files. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { AppError, type DebugTarget } from '../../../shared';
import {
  type Computer,
  findProgram,
  newestFirst,
  readEnv,
  searchFolders,
  thisComputer,
  windowsFolders,
} from '../../agents/find';

export interface NativeDebugger {
  /** LLDB answers through `lldb-dap`. GDB does it itself, from 14 on. */
  kind: 'lldb' | 'gdb';
  file: string;
  /** What comes before everything else. */
  args?: string[];
}
export interface NativeHome {
  debugger: NativeDebugger | null;
  /** For the PATH of what's started. */
  folders: string[];
  /** On a Mac: where the headers of the system are. */
  headers?: string;
}
const list = (computer: Computer, folder: string) => computer.list?.(folder) ?? Promise.resolve([]);

/** Apple keeps its tools in Xcode or beside it, and says in a link which of them counts. */
async function appleHomes(computer: Computer): Promise<string[]> {
  if (computer.platform !== 'darwin') return [];
  const asked = readEnv(computer.env, 'DEVELOPER_DIR');
  const chosen = await computer.follow?.('/var/db/xcode_select_link');
  return [
    ...(asked ? [asked] : []),
    ...(chosen ? [chosen] : []),
    '/Applications/Xcode.app/Contents/Developer',
    '/Library/Developer/CommandLineTools',
  ];
}
const appleFolders = async (computer: Computer) =>
  (await appleHomes(computer)).flatMap((home) => [
    path.posix.join(home, 'Toolchains/XcodeDefault.xctoolchain/usr/bin'),
    path.posix.join(home, 'usr/bin'),
  ]);
async function appleHeaders(computer: Computer): Promise<string | undefined> {
  for (const home of await appleHomes(computer))
    for (const inside of ['Platforms/MacOSX.platform/Developer/SDKs', 'SDKs']) {
      const folder = path.posix.join(home, inside, 'MacOSX.sdk');
      if ((await list(computer, path.posix.join(folder, 'usr/include'))).includes('stdio.h')) return folder;
    }
  return undefined;
}
/**
 * What a compiler that's started directly has to be told. `/usr/bin/cc` on a Mac finds the system's headers
 * and says where they are. The compiler behind it, and one from Homebrew, don't look.
 */
export const compilerEnv = (home: NativeHome, env: Record<string, string>): Record<string, string> =>
  home.headers && !env.SDKROOT ? { ...env, SDKROOT: home.headers } : env;
/** Installers of LLVM often leave the PATH alone. */
async function toolFolders(computer: Computer): Promise<string[]> {
  const { platform, home, env } = computer;
  if (platform === 'win32') {
    const { programs, local } = windowsFolders(computer);
    const { join } = path.win32;
    return [
      join(programs, 'LLVM', 'bin'),
      join(local, 'Programs', 'LLVM', 'bin'),
      join(home, 'scoop', 'apps', 'llvm', 'current', 'bin'),
      ...['ucrt64', 'mingw64', 'clang64'].map((kind) => join('C:\\msys64', kind, 'bin')),
      join(home, '.cargo', 'bin'),
    ];
  }
  const versions =
    platform === 'linux'
      ? (await list(computer, '/usr/lib'))
          .filter((name) => /^llvm-\d+$/.test(name))
          .sort(newestFirst)
          .map((name) => `/usr/lib/${name}/bin`)
      : [];
  return [
    path.posix.join(readEnv(env, 'CARGO_HOME') ?? path.posix.join(home, '.cargo'), 'bin'),
    path.posix.join(home, '.swiftly', 'bin'),
    path.posix.join(home, '.local', 'share', 'swiftly', 'bin'),
    ...(await appleFolders(computer)),
    ...(platform === 'darwin' ? ['/opt/homebrew/opt/llvm/bin', '/usr/local/opt/llvm/bin'] : []),
    ...versions,
  ];
}

export async function findNative(computer: Computer = thisComputer): Promise<NativeHome> {
  const headers = await appleHeaders(computer);
  const folders = [...(await searchFolders(computer)), ...(await toolFolders(computer))];
  const found = { folders, ...(headers && { headers }) };
  // Before version 18 it was called `lldb-vscode`.
  const lldb =
    (await findProgram(['lldb-dap'], computer, folders)) ??
    (await findProgram(['lldb-vscode'], computer, folders));
  if (lldb) return { debugger: { kind: 'lldb', file: lldb }, ...found };
  const gdb = await findProgram(['gdb'], computer, folders);
  return { debugger: gdb ? { kind: 'gdb', file: gdb } : null, ...found };
}
/** On a Mac `/usr/bin/cc` is always there, and without Apple's tools it only opens a window that offers them. */
export async function findTool(
  names: string[],
  home: NativeHome,
  computer: Computer = thisComputer,
): Promise<string | null> {
  const apple = computer.platform === 'darwin';
  const real = apple ? home.folders.filter((folder) => folder !== '/usr/bin') : home.folders;
  return findProgram(names, computer, real);
}

type Needs = NonNullable<DebugTarget['needs']>;
export function getDebugger(platform: NodeJS.Platform = process.platform): Needs {
  if (platform === 'darwin')
    return { what: "Apple's command line tools (Xcode 16 or newer)", fix: 'xcode-select --install' };
  if (platform === 'win32') return { what: 'LLDB, which comes with LLVM', fix: 'winget install LLVM.LLVM' };
  return { what: 'LLDB', fix: 'sudo apt install lldb' };
}

export const missing = () => {
  const { what, fix } = getDebugger();
  return new AppError('needs', `This needs ${what}.`, fix);
};

/** The first bytes of a file say whether it's a program. */
export async function isProgram(file: string): Promise<boolean> {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return false;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(20), 0, 20, 0);
    if (bytesRead < 20) return false;
    const magic = buffer.readUInt32BE(0);
    // Linux: runs by itself (2) or anywhere in memory (3), which libraries are too.
    if (magic === 0x7f454c46) return [2, 3].includes(buffer.readUInt16LE(16)) && !/\.so(\.|$)/.test(file);
    // macOS, for one kind of chip or for several. Of the first, 2 is a program.
    if (magic === 0xcffaedfe) return buffer.readUInt32LE(12) === 2;
    if (magic === 0xcafebabe) return !/\.(class|dylib)$/.test(file) && buffer.readUInt32BE(4) < 20;
    return magic >>> 16 === 0x4d5a && /\.exe$/i.test(file);
  } finally {
    await handle.close();
  }
}

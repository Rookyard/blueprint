/** Where Go and its debugger Delve are. Only looks for files. */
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

export interface GoHome {
  go: string | null;
  dlv: string | null;
  /** For the PATH of what's started: Delve calls Go itself. */
  folders: string[];
}
export const GET_DELVE = 'go install github.com/go-delve/delve/cmd/dlv@latest';

/** Go keeps what people change with `go env -w` in a file of its own. */
async function ownSettings(computer: Computer): Promise<Record<string, string>> {
  const { platform, env, home } = computer;
  const folder =
    platform === 'win32'
      ? windowsFolders(computer).roaming
      : platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support')
        : (env.XDG_CONFIG_HOME ?? path.join(home, '.config'));
  const text = await fs
    .readFile(readEnv(env, 'GOENV') ?? path.join(folder, 'go', 'env'), 'utf8')
    .catch(() => '');
  return Object.fromEntries([...text.matchAll(/^(\w+)=(.*?)\r?$/gm)].map(([, name, value]) => [name, value]));
}

export async function findGo(computer: Computer = thisComputer): Promise<GoHome> {
  const settings = await ownSettings(computer);
  const setting = (name: string) => readEnv(computer.env, name) || settings[name] || null;
  const windows = computer.platform === 'win32';
  const paths = (setting('GOPATH') ?? path.join(computer.home, 'go')).split(windows ? ';' : ':');
  const root = setting('GOROOT');
  const folders = [
    ...(await searchFolders(computer)),
    ...[setting('GOBIN'), ...paths.map((folder) => folder && path.join(folder, 'bin'))],
    root && path.join(root, 'bin'),
    windows ? path.join(windowsFolders(computer).programs, 'Go', 'bin') : '/usr/local/go/bin',
  ].filter((folder): folder is string => !!folder && path.isAbsolute(folder));
  const [go, dlv] = await Promise.all([
    findProgram(['go'], computer, folders),
    findProgram(['dlv'], computer, folders),
  ]);
  return { go, dlv, folders };
}

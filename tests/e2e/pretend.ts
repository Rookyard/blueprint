/**
 * A computer with a pretend coding agent on it and nothing else, for stories that connect one.
 * The programs come from the unit tests: `claude` here is `tests/node/agents/fake-claude.mjs`.
 */
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Home } from './app';

const windows = process.platform === 'win32';
const script = path.resolve(import.meta.dirname, '../node/agents/fake-claude.mjs');
/** Every name the app looks for. */
const REAL = [
  // And what an install command would start with.
  ...['curl', 'irm', 'iex', 'npm'],
  ...['claude', 'codex', 'gemini', 'copilot', 'agy', 'grok', 'opencode', 'goose'],
];

export interface Pretend {
  env: NodeJS.ProcessEnv;
  /** Web pages and folders the app asked the system to open. Always empty on Windows. */
  opened: string;
}
/** What `pretendComputer` puts on the PATH as `claude`, for stories that need it somewhere else. */
export const PROGRAM = `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`;
export async function pretendComputer(home: Home): Promise<Pretend> {
  const bin = path.join(home.folder, 'bin');
  const user = path.join(home.folder, 'user');
  const opened = path.join(home.folder, 'opened.txt');
  await Promise.all([bin, user].map((folder) => mkdir(folder, { recursive: true })));
  const program = async (name: string, text: string) => {
    await writeFile(path.join(bin, name), text);
    await chmod(path.join(bin, name), 0o755);
  };
  const extra = { FAKE_SIGNED_IN: path.join(home.folder, 'signed-in') };
  if (windows) {
    await program('claude.cmd', `@"${process.execPath}" "${script}" %*\r\n`);
    return { env: { ...process.env, ...extra, PATH: `${bin};${process.env.PATH}` }, opened };
  }
  await program('claude', PROGRAM);
  // "Install it here" runs the maker's own command, and no test should get anything from the internet.
  for (const name of ['curl', 'irm', 'npm']) await program(name, '#!/bin/sh\n');
  await program('iex', '#!/bin/sh\ncat > /dev/null\necho "Nothing to install"\n');
  await program('xdg-open', `#!/bin/sh\necho "$1" >> "${opened}"\n`);
  await writeFile(opened, '');
  const PATH = `${bin}:/usr/bin:/bin`;
  // A login shell puts together a PATH of its own. This has the last word.
  for (const name of ['.profile', '.bash_profile', '.bashrc', '.zprofile', '.zshrc'])
    await writeFile(path.join(user, name), `export PATH="${PATH}"\n`);
  const { DISPLAY, XAUTHORITY, LANG = 'en_US.UTF-8', TZ = 'America/Chicago' } = process.env;
  return { env: { DISPLAY, XAUTHORITY, LANG, TZ, HOME: user, SHELL: '/bin/bash', PATH, ...extra }, opened };
}

/** Real agent programs this computer would still find. A test that presses "Sign in" needs none. */
export function realPrograms(home: Home, { env }: Pretend): string[] {
  if (windows) return REAL;
  const ask = REAL.map((name) => `command -v ${name}`).join('; ');
  const looks = [
    // As a terminal in the app would, and as the app does, which also looks where installers put things.
    { flag: '-lic', PATH: env.PATH },
    { flag: '-c', PATH: `${env.PATH}:/opt/homebrew/bin:/usr/local/bin` },
  ];
  return looks.flatMap(({ flag, PATH }) => {
    const { stdout } = spawnSync('/bin/bash', [flag, ask], { env: { ...env, PATH }, encoding: 'utf8' });
    return stdout.split('\n').filter((line) => line !== '' && !line.startsWith(home.folder));
  });
}

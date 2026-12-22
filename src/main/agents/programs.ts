/**
 * How each program is run, as its own documentation says. Sources and dates: docs/AGENTS.md.
 * Nothing here reads a program's stored sign-in: the only question ever asked is the program's own
 * "am I signed in" command, where it has one.
 */
import path from 'node:path';
import { CUSTOM_KIND, kindInfo } from '../../core/agents/catalog';
import { AppError, type ConnectedAgent, type Detected } from '../../shared';
import { desktopApp, isWindowedApp } from './desktop-apps';
import { type Computer, findProgram, findPrograms, searchFolders, thisComputer } from './find';
import { programEnv, runOnce } from './launch';

export interface Program {
  /** File names, without `.exe` or `.cmd`. */
  names: string[];
  speaks: 'acp' | 'claude' | 'codex';
  /** Puts it in the mode where an app can talk to it. */
  args: string[];
  signIn: string[];
  signOut?: string[];
  /** Keeps a second account apart: the folder the program uses for its settings and sign-in. */
  profileVariable?: string;
  /** Where the program reads an API key from. */
  keyVariable?: string;
  /** Any of these would quietly win over a second account's own sign-in, so that one never sees them. */
  overrides: string[];
  status?: { args: string[]; read(result: { code: number | null; output: string }): Status };
  /** ACP sign-in methods that need no window: with our key, and with the sign-in it already has. */
  methods?: { key?: string; own?: string };
  /** Reads files from the disk by itself, because it can't take our word for one that isn't there. */
  readsItself?: boolean;
  /** What `--version` says when it's a different program that happens to share the name. */
  otherProgram?: RegExp;
  /** What `--version` says when it's this one, for those that say their name. */
  itsName?: RegExp;
}
type Status = Pick<Detected, 'signedIn' | 'signedInWith'>;

export const programs: Record<string, Program> = {
  'claude-code': {
    names: ['claude'],
    speaks: 'claude',
    itsName: /claude code/i,
    args: [],
    signIn: ['auth', 'login'],
    signOut: ['auth', 'logout'],
    profileVariable: 'CLAUDE_CONFIG_DIR',
    keyVariable: 'ANTHROPIC_API_KEY',
    overrides: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_PROFILE'],
    status: {
      args: ['auth', 'status'],
      read: ({ code, output }) => {
        const method = /"authMethod":\s*"([^"]+)"/.exec(output)?.[1];
        if (code === 1 || method === 'none') return { signedIn: 'no' };
        if (code !== 0) return { signedIn: 'unknown' };
        if (method === 'claude.ai' || method === 'oauth_token')
          return { signedIn: 'yes', signedInWith: 'plan' };
        return { signedIn: 'yes', signedInWith: method?.startsWith('api_key') ? 'api-key' : undefined };
      },
    },
  },
  codex: {
    names: ['codex'],
    itsName: /codex/i,
    speaks: 'codex',
    args: ['app-server'],
    signIn: ['login'],
    signOut: ['logout'],
    profileVariable: 'CODEX_HOME',
    overrides: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
    status: {
      args: ['login', 'status'],
      read: ({ code, output }) => {
        if (/not logged in/i.test(output)) return { signedIn: 'no' };
        if (code !== 0) return { signedIn: 'unknown' };
        if (/api key/i.test(output)) return { signedIn: 'yes', signedInWith: 'api-key' };
        return { signedIn: 'yes', signedInWith: /chatgpt/i.test(output) ? 'plan' : undefined };
      },
    },
  },
  copilot: {
    names: ['copilot'],
    itsName: /copilot/i,
    speaks: 'acp',
    args: ['--acp', '--stdio'],
    signIn: ['login'],
    overrides: [],
    otherProgram: /^copilot version:/im,
  },
  antigravity: {
    names: ['agy'],
    speaks: 'acp',
    args: ['acp'],
    signIn: ['acp', '--login'],
    keyVariable: 'GEMINI_API_KEY',
    overrides: [],
    methods: { key: 'gemini-api-key' },
  },
  'gemini-cli': {
    names: ['gemini'],
    speaks: 'acp',
    args: ['--acp'],
    signIn: [],
    profileVariable: 'GEMINI_CLI_HOME',
    keyVariable: 'GEMINI_API_KEY',
    overrides: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    methods: { key: 'gemini-api-key' },
    readsItself: true,
  },
  'grok-build': {
    names: ['grok'],
    speaks: 'acp',
    args: ['agent', 'stdio'],
    signIn: ['login'],
    keyVariable: 'XAI_API_KEY',
    overrides: [],
    methods: { key: 'xai.api_key', own: 'cached_token' },
  },
  opencode: { names: ['opencode'], speaks: 'acp', args: ['acp'], signIn: ['auth', 'login'], overrides: [] },
  goose: {
    names: ['goose'],
    speaks: 'acp',
    args: ['acp'],
    signIn: ['configure'],
    overrides: [],
    // A database tool has the same name.
    otherProgram: /^goose version:/im,
  },
};

/** Splits a command line the person typed: spaces separate, double quotes hold things together. */
export function splitCommand(line: string): string[] {
  const parts: string[] = [];
  for (const match of line.matchAll(/(?:"([^"]*)"|[^\s"])+/g)) parts.push(match[0].replaceAll('"', ''));
  return parts.filter(Boolean);
}

export interface Ready {
  file: string;
  args: string[];
  env: Record<string, string>;
  program: Program;
  /** To keep out of anything shown or logged. */
  secrets: string[];
}

/** One place a program can be started from. */
interface Copy {
  file: string;
  from?: Detected['from'];
}

/**
 * Every copy worth trying: what the person picked, then normal installs, then what a desktop app
 * brought along. The last ones move with every update of that app, so this list is made anew each time.
 */
async function copiesOf(kind: string, computer: Computer, folders: string[], picked?: string) {
  const app = await desktopApp(kind, computer);
  const all: Copy[] = [
    ...(picked && (await computer.exists(picked)) ? [{ file: picked, from: 'picked' as const }] : []),
    ...(await findPrograms(programs[kind]?.names ?? [], computer, folders)).map((file) => ({ file })),
    ...(app?.programs ?? []).map((file) => ({ file, from: 'desktop-app' as const })),
  ];
  const copies: Copy[] = [];
  for (const copy of all) {
    if (copies.some(({ file }) => file === copy.file) || (await isWindowedApp(copy.file, computer))) continue;
    copies.push(copy);
  }
  return { app, copies };
}

const versionIn = (output: string) => /\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/.exec(output)?.[0];

/** Copies that started, with when each was last changed. Asking again for every message would be slow. */
const started = new Map<string, number>();
const changed = async (file: string, computer: Computer) =>
  (await computer.changed?.(file).catch(() => undefined)) ?? 0;

/** The first copy that really starts, for right before it's used. */
export async function usable(
  kind: string,
  computer: Computer,
  folders: string[],
  picked?: string,
): Promise<Copy | null> {
  const { copies } = await copiesOf(kind, computer, folders, picked);
  // With one copy there's nothing to choose. If that one doesn't start, its own error says why.
  if (copies.length < 2) return copies[0] ?? null;
  const env = await programEnv({}, computer, folders);
  for (const copy of copies) {
    const at = await changed(copy.file, computer);
    if (started.get(copy.file) === at) return copy;
    try {
      const said = await runOnce({
        file: copy.file,
        args: ['--version'],
        cwd: computer.home,
        env,
        timeout: 12_000,
      });
      if (said.code !== 0 || programs[kind]?.otherProgram?.test(said.output)) continue;
      started.set(copy.file, at);
      return copy;
    } catch {
      // On to the next one.
    }
  }
  return copies[0] ?? null;
}

/** Everything needed to start this agent's program, with its own account and nothing of the others'. */
export async function prepare(
  agent: ConnectedAgent,
  key: string | null,
  computer: Computer = thisComputer,
  picked?: string,
): Promise<Ready> {
  const folders = await searchFolders(computer);
  const custom = agent.kind === CUSTOM_KIND;
  const program: Program | undefined = custom
    ? { names: [], speaks: 'acp', args: [], signIn: [], overrides: [] }
    : programs[agent.kind];
  if (!program) throw new AppError('no-driver', `${agent.name} can't be started from here.`);

  let file: string | null;
  let args = program.args;
  if (custom) {
    const [name = '', ...rest] = splitCommand(agent.address ?? '');
    const kit = computer.platform === 'win32' ? path.win32 : path.posix;
    if (kit.isAbsolute(name)) file = (await computer.exists(name)) ? name : null;
    // `.\agent.exe` would be looked up in whichever project is open.
    else file = name && !/[\\/]/.test(name) ? await findProgram([name], computer, folders) : null;
    args = rest;
    if (!file) {
      throw new AppError(
        'not-installed',
        name ? `"${name}" wasn't found on this computer.` : 'This agent has no command to start it with.',
        'Check the command in Settings. A full path always works.',
      );
    }
  } else {
    file = (await usable(agent.kind, computer, folders, picked))?.file ?? null;
    if (!file) {
      const name = kindInfo(agent.kind)?.name ?? agent.name;
      throw new AppError(
        'not-installed',
        `${name} isn't installed on this computer anymore.`,
        'Install it again, or connect another agent.',
      );
    }
  }

  const set: Record<string, string> = {};
  const unset: string[] = [];
  if (agent.profileFolder) {
    if (!program.profileVariable)
      throw new AppError('one-account', `${agent.name} can only use one account.`);
    set[program.profileVariable] = agent.profileFolder;
    if (agent.auth === 'own-sign-in') unset.push(...program.overrides);
  }
  if (agent.auth === 'api-key') {
    if (!program.keyVariable)
      throw new AppError('no-key', `${agent.name} signs in by itself, without a key.`);
    if (!key) {
      throw new AppError('no-key', `The key for ${agent.name} is gone.`, 'Add it again in Settings.');
    }
    unset.push(...program.overrides);
    set[program.keyVariable] = key;
  }
  return {
    file,
    args,
    env: await programEnv({ set, unset }, computer, folders),
    program,
    secrets: key ? [key] : [],
  };
}

/** Looks for one kind: is it here, which version, and does it say it's signed in. */
export async function look(
  kind: string,
  home: string,
  computer: Computer = thisComputer,
  given?: string[],
  picked?: string,
): Promise<Detected> {
  const program = programs[kind];
  const missing: Detected = { kind, found: false, signedIn: 'unknown' };
  if (!program) return missing;
  const folders = given ?? (await searchFolders(computer));
  const env = await programEnv({}, computer, folders);
  const { app, copies } = await copiesOf(kind, computer, folders, picked);
  /** What to say when there are copies, but none that starts. */
  let broken: Detected | null = null;
  let locked = false;
  for (const { file, from } of copies) {
    const run = (args: string[]) => runOnce({ file, args, cwd: home, env, timeout: 12_000 });
    const found: Detected = { kind, found: true, program: file, signedIn: 'unknown', from };
    if (app && from === 'desktop-app') found.desktopApp = { name: app.name };
    try {
      const [version, status] = await Promise.all([
        run(['--version']),
        program.status ? run(program.status.args) : null,
      ]);
      if (program.otherProgram?.test(version.output)) continue;
      found.version = versionIn(version.output);
      if (version.code === 0 || (found.version && !version.timedOut)) {
        if (status && !status.timedOut) Object.assign(found, program.status?.read(status));
        return found;
      }
      found.problem = version.timedOut
        ? 'It was found, but it takes very long to answer.'
        : 'It was found, but it stopped with an error when it was started.';
    } catch (error) {
      found.problem = error instanceof AppError ? error.message : "It was found, but it didn't start.";
    }
    // Nobody installed the app's copy as a program, so when that one fails, installing one is the answer.
    if (from === 'desktop-app') locked = true;
    else broken ??= found;
  }
  if (broken) return broken;
  if (app?.here || locked) {
    missing.desktopApp = { name: app?.name ?? '', why: locked ? 'locked' : app?.why };
  }
  return { ...missing, looked: [...folders, ...(app?.looked ?? [])] };
}

/**
 * The program inside what someone picked. A Mac app is a folder, and the app it names can hold the
 * command line program too: `ChatGPT.app` does.
 */
async function insideApp(file: string, program: Program, computer: Computer): Promise<string> {
  if (computer.platform !== 'darwin' || !/\.app\/?$/i.test(file)) return file;
  for (const inside of ['Contents/Resources', 'Contents/MacOS']) {
    const folder = path.posix.join(file, inside);
    // Asked by listing, because most Macs don't tell `Claude`, the app, from `claude`.
    const name = (await computer.list?.(folder))?.find((entry) => program.names.includes(entry));
    if (name) return path.posix.join(folder, name);
  }
  return file;
}

/** Starts what someone picked once, to see that it's the right program. Answers with its full path. */
export async function checkPicked(kind: string, given: string, computer: Computer): Promise<string> {
  const program = programs[kind];
  const name = kindInfo(kind)?.name ?? kind;
  if (!program) throw new AppError('no-driver', "This agent isn't started from a program.");
  const windows = computer.platform === 'win32';
  const wrong = (message: string, hint: string) => new AppError('wrong-program', message, hint);
  const wanted = `Look for a file called ${program.names[0]}${windows ? '.exe or .cmd' : ''}.`;
  const file = await insideApp(given, program, computer);
  if ((await isWindowedApp(file, computer)) || (file === given && /\.app\/?$/i.test(file))) {
    throw wrong(
      `That's an app with a window of its own, not ${name}.`,
      `${name} is a program without one. ${wanted}`,
    );
  }
  if (windows && !/\.(exe|cmd|bat)$/i.test(file)) throw wrong("That file isn't a program.", wanted);
  const folders = await searchFolders(computer);
  const env = await programEnv({}, computer, folders);
  let said: Awaited<ReturnType<typeof runOnce>>;
  try {
    said = await runOnce({ file, args: ['--version'], cwd: computer.home, env, timeout: 12_000 });
  } catch (error) {
    throw wrong("That file couldn't be started.", error instanceof AppError ? error.message : wanted);
  }
  if (said.timedOut) throw wrong("That program started, but didn't say which version it is.", wanted);
  const kit = windows ? path.win32 : path.posix;
  const called = kit.basename(file).replace(windows ? /\.(exe|cmd|bat)$/i : /^$/, '');
  const right = program.itsName
    ? program.itsName.test(said.output)
    : program.names.includes(called.toLowerCase()) && Boolean(versionIn(said.output));
  if (said.code !== 0 || !right || program.otherProgram?.test(said.output)) {
    const answer = said.output.trim().split('\n')[0]?.trim().slice(0, 80);
    throw wrong(answer ? `That isn't ${name}. It says "${answer}".` : `That isn't ${name}.`, wanted);
  }
  return file;
}

/**
 * The sign-in command as someone would type it: by name when a terminal can find it that way. Outside
 * Windows it's always the whole path. A login shell puts its PATH together anew, so the same name can
 * be another copy there, and that one would be signed in instead of the one that runs here.
 */
export async function signInCommand(
  file: string,
  program: Program,
  computer: Computer = thisComputer,
): Promise<{ command: string; shell?: string }> {
  if (computer.platform !== 'win32') return { command: [`"${file}"`, ...program.signIn].join(' ') };
  const name = path.win32.basename(file).replace(/\.(exe|cmd|bat)$/i, '');
  const byName = await findProgram([name], computer, await searchFolders(computer, true));
  if (byName === file) return { command: [name, ...program.signIn].join(' ') };
  // PowerShell needs the `&`, so ask for the one that every Windows has.
  return { command: [`& "${file}"`, ...program.signIn].join(' '), shell: 'powershell' };
}

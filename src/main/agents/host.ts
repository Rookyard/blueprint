/** The desktop side of agents: which programs are here, how to talk to them, keys and accounts. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import * as electron from 'electron';
import { z } from 'zod';
import { agentCatalog, CUSTOM_KIND, kindInfo, PRACTICE_KIND } from '../../core/agents/catalog';
import { practiceDriver } from '../../core/agents/drivers/practice';
import type { AgentHost } from '../../core/agents/service';
import type { AgentDriver } from '../../core/ports';
import {
  type AgentKind,
  AppError,
  type ConnectedAgent,
  type Detected,
  system,
  type TerminalInfo,
} from '../../shared';
import { JsonFile } from '../json-file';
import type { DiskFolder } from '../platform/disk';
import { acpDriver } from './acp';
import { claudeDriver } from './claude-code';
import { codexDriver } from './codex';
import type { Extras } from './conversation';
import { type Computer, findProgram, searchFolders, thisComputer } from './find';
import { Keys, type Vault } from './keys';
import { runOnce } from './launch';
import { checkPicked, look, type Program, prepare, programs, signInCommand, usable } from './programs';
import { trustBook } from './trust';

/** Opens a terminal the person can see. `main/terminal` has this as `start`. */
interface SignInTerminal {
  start(input: {
    command: string;
    title: string;
    env: Record<string, string>;
    cwd: string;
    shell?: string;
  }): Promise<Pick<TerminalInfo, 'id'>>;
}
export interface HostParts extends Extras {
  terminal?: SignInTerminal;
  /** Drivers from elsewhere, such as the agent for API keys. */
  drivers?: AgentDriver[];
  computer?: Computer;
  vault?: () => Vault;
  /** Asks the person for a file. The system's own window, unless a test answers. */
  pickFile?: (title: string) => Promise<string | null>;
}

async function askForFile(title: string): Promise<string | null> {
  const { BrowserWindow, dialog } = electron;
  const options: Electron.OpenDialogOptions = {
    title,
    message: title,
    buttonLabel: 'Use this one',
    properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent'],
    ...(process.platform === 'win32'
      ? { filters: [{ name: 'Programs', extensions: ['exe', 'cmd', 'bat'] }] }
      : {}),
  };
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const result = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

const agentShape = z.looseObject({
  id: z.string().min(1),
  kind: z.string().min(1),
  name: z.string().min(1),
  color: z.number().int().min(0).max(7).catch(0),
  auth: z.enum(['own-sign-in', 'api-key', 'none']),
  hasKey: z.boolean().catch(false),
  addedAt: z.string().catch(''),
});

export function createAgentHost(data: DiskFolder, parts: HostParts = {}): AgentHost {
  const computer = parts.computer ?? thisComputer;
  const file = new JsonFile<ConnectedAgent[]>(data, 'agents.json', (raw) =>
    // One bad entry shouldn't take the others with it.
    z
      .array(z.unknown())
      .parse(raw ?? [])
      .flatMap((entry) => {
        const agent = agentShape.safeParse(entry);
        return agent.success ? [agent.data as ConnectedAgent] : [];
      }),
  );
  const keys = new Keys(data, parts.vault ?? (() => electron.safeStorage), computer.platform);
  const profiles = path.join(data.root, 'profiles');
  /** Programs the person pointed at, by kind. */
  const picks = new JsonFile<Record<string, string>>(data, 'agent-programs.json', (raw) =>
    z
      .record(z.string(), z.string())
      .catch({})
      .parse(raw ?? {}),
  );
  const pickOf = async (kind: AgentKind) => (await picks.read())[kind];

  const extras: Extras = { trust: trustBook(data), ...parts };

  const speaks = (agent: ConnectedAgent, language: Program['speaks']) =>
    (agent.kind === CUSTOM_KIND ? 'acp' : programs[agent.kind]?.speaks) === language;
  const start = async (agent: ConnectedAgent, key: string | null) =>
    prepare(agent, key, computer, await pickOf(agent.kind));
  const driver = (language: Program['speaks'], make: typeof acpDriver) =>
    make({ handles: (agent) => speaks(agent, language), prepare: start, extras });

  // Looking takes seconds: every program is started once. Asking twice at the same time looks once.
  let looking: { key: string; work: Promise<Detected[]> } | null = null;
  async function detect(kind?: AgentKind): Promise<Detected[]> {
    const kinds = agentCatalog
      .filter((a) => a.connect === 'installed' && a.kind !== CUSTOM_KIND && (!kind || a.kind === kind))
      .map((a) => a.kind);
    await computer.refresh?.();
    const [folders, picked, linux] = await Promise.all([
      searchFolders(computer),
      picks.read(),
      computer.linux?.() ?? [],
    ]);
    const found: Detected[] = [];
    const waiting = [...kinds];
    const worker = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const one = await look(next, computer.home, computer, folders, picked[next]);
        found.push(!one.found && linux.length > 0 ? { ...one, linux } : one);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return kinds.flatMap((k) => found.filter((f) => f.kind === k));
  }

  const folderOf = (agentId: string) => {
    if (!/^[\w-]+$/.test(agentId)) throw new AppError('bad-id', "That isn't an agent.");
    return path.join(profiles, agentId);
  };
  /** Folders of second accounts that were disconnected: signed out by the program, then removed. */
  async function tidyProfiles(before: ConnectedAgent[], after: ConnectedAgent[]) {
    for (const agent of before) {
      if (!agent.profileFolder || after.some((a) => a.id === agent.id)) continue;
      const folder = folderOf(agent.id);
      // Only ever a folder we made ourselves.
      if (path.resolve(agent.profileFolder) !== folder) continue;
      const signOut = programs[agent.kind]?.signOut;
      if (signOut) {
        try {
          const ready = await start({ ...agent, auth: 'own-sign-in' }, null);
          await runOnce({ file: ready.file, args: signOut, cwd: folder, env: ready.env, timeout: 8000 });
        } catch {
          // The program is gone, or was never signed in. The folder goes either way.
        }
      }
      await fs.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error) => {
        console.error('[agents] a profile folder could not be removed', error);
      });
    }
  }

  return {
    drivers: [
      practiceDriver,
      ...(parts.drivers ?? []),
      driver('claude', claudeDriver),
      driver('codex', codexDriver),
      driver('acp', acpDriver),
    ],
    detect: (kind) => {
      const key = kind ?? '';
      if (looking?.key === key) return looking.work;
      const work = detect(kind).finally(() => {
        if (looking?.work === work) looking = null;
      });
      looking = { key, work };
      return work;
    },
    load: () => file.read(),
    save: async (agents) => {
      const before = await file.read();
      await file.write(agents);
      void tidyProfiles(before, agents);
    },
    setKey: (id, key) => keys.set(id, key),
    key: (id) => keys.get(id),
    makeProfile: async (agentId, kind) => {
      if (kindInfo(kind)?.accounts !== 'many' || !programs[kind]?.profileVariable) {
        if (kind === CUSTOM_KIND || kind === PRACTICE_KIND || !programs[kind]) return undefined;
        throw new AppError(
          'one-account',
          `${kindInfo(kind)?.name ?? 'This agent'} keeps one account at a time.`,
          'Switch accounts inside the program itself.',
        );
      }
      const folder = folderOf(agentId);
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      return folder;
    },
    signIn: async (agent) => {
      const program = programs[agent.kind];
      const name = kindInfo(agent.kind)?.name ?? agent.name;
      if (!program || agent.auth !== 'own-sign-in') {
        throw new AppError('no-sign-in', `${agent.name} doesn't sign in this way.`);
      }
      const folders = await searchFolders(computer);
      const place = await usable(agent.kind, computer, folders, await pickOf(agent.kind));
      if (!place)
        throw new AppError('not-installed', `${name} isn't installed on this computer.`, 'Install it first.');
      const { command, shell } = await signInCommand(place.file, program, computer);
      const env =
        agent.profileFolder && program.profileVariable
          ? { [program.profileVariable]: agent.profileFolder }
          : {};
      if (!parts.terminal) {
        throw new AppError(
          'no-terminal',
          "The terminal can't be opened from here.",
          `Open ${system.terminal}, run ${command}, then come back.`,
        );
      }
      const { id } = await parts.terminal.start({
        command,
        title: `Sign in: ${agent.name}`,
        env,
        cwd: computer.home,
        ...(shell ? { shell } : {}),
      });
      return { terminalId: id };
    },
    install: async (kind) => {
      const info = kindInfo(kind);
      if (!info?.install) throw new AppError('no-install', "That one can't be installed from here.");
      const { command } = info.install;
      if (!parts.terminal) {
        throw new AppError(
          'no-terminal',
          "The terminal can't be opened from here.",
          `Open ${system.terminal}, run ${command}, then come back.`,
        );
      }
      const windows = computer.platform === 'win32';
      const needs = /^(npm|winget)\b/.exec(command)?.[1];
      await computer.refresh?.();
      if (needs && !(await findProgram([needs], computer))) {
        throw needs === 'npm'
          ? new AppError(
              'no-npm',
              `${info.name} is installed with npm, which isn't on this computer.`,
              'npm comes with Node.js. Get that from nodejs.org first, then try again.',
            )
          : new AppError(
              'no-winget',
              `${info.name} is installed with WinGet, which isn't on this computer.`,
              'It comes with "App Installer" from the Microsoft Store. Get that first, then try again.',
            );
      }
      const { id } = await parts.terminal.start({
        // The end of the terminal is how the window knows to look again.
        command: `${command}; exit`,
        title: `Install ${info.name}`,
        // Windows starts out refusing every script, npm's own among them. For this one terminal it
        // allows those that are on this computer.
        env: windows ? { PSExecutionPolicyPreference: 'RemoteSigned' } : {},
        cwd: computer.home,
        ...(windows ? { shell: 'powershell' } : {}),
      });
      return { terminalId: id };
    },
    pickProgram: async (kind) => {
      const name = kindInfo(kind)?.name;
      if (!name || !programs[kind]) throw new AppError('no-driver', "That one isn't started from a program.");
      const file = await (parts.pickFile ?? askForFile)(`Where is ${name}?`);
      if (!file) return null;
      const program = await checkPicked(kind, file, computer);
      await picks.write({ ...(await picks.read()), [kind]: program });
      return look(kind, computer.home, computer, undefined, program);
    },
    forgetProgram: async (kind) => {
      const { [kind]: _gone, ...rest } = await picks.read();
      await picks.write(rest);
      return look(kind, computer.home, computer);
    },
  };
}

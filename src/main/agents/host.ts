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
import { look, type Program, prepare, programs, signInCommand } from './programs';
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

  const extras: Extras = { trust: trustBook(data), ...parts };

  const speaks = (agent: ConnectedAgent, language: Program['speaks']) =>
    (agent.kind === CUSTOM_KIND ? 'acp' : programs[agent.kind]?.speaks) === language;
  const start = (agent: ConnectedAgent, key: string | null) => prepare(agent, key, computer);
  const driver = (language: Program['speaks'], make: typeof acpDriver) =>
    make({ handles: (agent) => speaks(agent, language), prepare: start, extras });

  // Looking takes seconds: every program is started once. Asking twice at the same time looks once.
  let looking: { key: string; work: Promise<Detected[]> } | null = null;
  async function detect(kind?: AgentKind): Promise<Detected[]> {
    const kinds = agentCatalog
      .filter((a) => a.connect === 'installed' && a.kind !== CUSTOM_KIND && (!kind || a.kind === kind))
      .map((a) => a.kind);
    await computer.refresh?.();
    const folders = await searchFolders(computer);
    const found: Detected[] = [];
    const waiting = [...kinds];
    const worker = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        found.push(await look(next, computer.home, computer, folders));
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
      const place = await findProgram(program.names, computer);
      if (!place)
        throw new AppError('not-installed', `${name} isn't installed on this computer.`, 'Install it first.');
      const { command, shell } = await signInCommand(place, program, computer);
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
  };
}

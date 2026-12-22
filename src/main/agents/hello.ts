/** "Say hello": one real, tiny conversation in an empty folder. The only honest way to know it works. */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentDriver, DriverContext, DriverSession } from '../../core/ports';
import { AppError, type ConnectedAgent, newId, PRODUCT, type ProjectGraph } from '../../shared';
import { DiskFolder } from '../platform/disk';
import { within } from './conversation';

const nothing: ProjectGraph = { version: 0, status: 'ready', files: {}, symbols: {}, wires: {}, areas: [] };
/** Conversations with an id that starts like this are never kept by a program that can be told so. */
export const HELLO = 'hello';

export interface CheckResult {
  ok: boolean;
  message: string;
  hint?: string;
  fix?: 'sign-in' | 'install' | 'key';
}
const fixes: Record<string, CheckResult['fix']> = {
  'sign-in': 'sign-in',
  'not-installed': 'install',
  key: 'key',
  'no-key': 'key',
  'locked-key': 'key',
};
export function problem(error: unknown, name: string): CheckResult {
  if (!(error instanceof AppError)) {
    console.error(`[agents] ${name}`, error);
    return { ok: false, message: `${name} couldn't be started.` };
  }
  return { ok: false, message: error.message, hint: error.hint, fix: fixes[error.code] };
}

export async function sayHello(
  start: AgentDriver['start'],
  agent: ConnectedAgent,
  key: () => Promise<string | null>,
  seconds = 90,
): Promise<CheckResult> {
  const root = await mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-hello-`));
  const sessionId = newId(HELLO);
  let words = '';
  const refuse = async () => {
    throw new AppError('not-allowed', 'Nothing may be changed while saying hello.');
  };
  const context: DriverContext = {
    sessionId,
    agent,
    actor: { kind: 'agent', agentId: agent.id, sessionId, name: agent.name },
    folder: new DiskFolder(root),
    root,
    isSample: false,
    key,
    say: (item) => {
      if (item.type === 'agent') words = item.text;
    },
    focus: () => {},
    ask: async ({ options }) => (options.find((o) => o.meaning === 'deny') ?? options[0])?.id ?? '',
    writeFile: refuse,
    removeFile: refuse,
    willChange: () => {},
    addNote: refuse,
    graph: async () => nothing,
    wantsNotes: () => 'off',
  };
  let session: DriverSession | undefined;
  try {
    session = await start(context);
    const result = await within(
      session.send({ text: 'Say hello in one short, friendly sentence. Do not use any tools.' }),
      seconds * 1000,
      () => {
        throw new AppError('too-slow', `${agent.name} started, but didn't say anything for ${seconds} seconds.`);
      },
    );
    if (result.reason === 'done') {
      const said = words.trim().replace(/\s+/g, ' ');
      return {
        ok: true,
        message: said ? `It said: "${said.length > 140 ? `${said.slice(0, 140)}...` : said}"` : 'It answered.',
      };
    }
    return { ok: false, message: result.message ?? `${agent.name} didn't answer.` };
  } catch (error) {
    return problem(error, agent.name);
  } finally {
    await session?.close().catch(() => {});
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

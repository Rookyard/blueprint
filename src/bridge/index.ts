/**
 * The tools bridge: lets any agent this app runs leave notes and look at the blueprint.
 *
 * The agent starts a small program (`process.ts`) as an MCP server over stdio. That program
 * talks to the app over a named pipe that is made for one conversation and closed with it.
 *
 *   const bridge = await bridgeFor(context);
 *   // hand { command, args, env } to the agent as an MCP server called bridge.name
 *   await bridge.close();   // when the conversation ends
 */
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  type BlueprintContext,
  blueprintTools,
  useBlueprintTool,
} from '../core/agents/drivers/blueprint-tools';
import { PRODUCT } from '../shared/product';
import {
  type FromBridge,
  newChallenge,
  newSecret,
  PIPE_VARIABLE,
  proofOf,
  readLines,
  SECRET_VARIABLE,
  sameProof,
  sendLine,
} from './pipe';

export interface Bridge {
  /** What the agent sees the server as. Its tools are leave_note, whats_connected and read_notes. */
  name: string;
  command: string;
  args: string[];
  /**
   * Holds this conversation's secret. Give it to the agent as the server's environment.
   * Never put it on a command line, where other programs could read it, or in a log.
   */
  env: Record<string, string>;
  /** Closes the pipe. The bridge process ends by itself, and the secret is worth nothing. */
  close(): Promise<void>;
}

export interface BridgeProgram {
  /** Defaults to this app's own program, run as plain Node. */
  command?: string;
  /** Defaults to `bridge.js`, which the build puts next to the main process. */
  script?: string;
}

/** Greeting and proof have to arrive this quickly. */
const PATIENCE = 5000;
const CONNECTIONS_MOST = 8;

/** Any `DriverContext` fits. */
export async function bridgeFor(context: BlueprintContext, program: BridgeProgram = {}): Promise<Bridge> {
  const secret = newSecret();
  const { address, cleanUp } = await newAddress();
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    if (sockets.size >= CONNECTIONS_MOST) return socket.destroy();
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    serve(socket, secret, context);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ path: address, readableAll: false, writableAll: false }, () => {
      server.off('error', reject);
      server.on('error', () => {});
      resolve();
    });
  });
  let closed = false;
  return {
    name: PRODUCT.slug,
    command: program.command ?? process.execPath,
    args: [program.script ?? findScript()],
    env: { ELECTRON_RUN_AS_NODE: '1', [PIPE_VARIABLE]: address, [SECRET_VARIABLE]: secret },
    close: async () => {
      if (closed) return;
      closed = true;
      const done = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await done;
      await cleanUp();
    },
  };
}

function serve(socket: Socket, secret: string, context: BlueprintContext) {
  const challenge = newChallenge();
  let trusted = false;
  const timer = setTimeout(() => socket.destroy(), PATIENCE);
  socket.on('close', () => clearTimeout(timer));
  readLines<FromBridge>(socket, (message) => {
    if (!trusted) {
      const fits =
        message.type === 'hello' &&
        typeof message.challenge === 'string' &&
        sameProof(message.proof, proofOf(secret, 'bridge', challenge));
      if (!fits) return socket.destroy();
      trusted = true;
      clearTimeout(timer);
      const proof = proofOf(secret, 'app', message.challenge);
      return sendLine(socket, { type: 'welcome', proof, tools: blueprintTools(context) });
    }
    if (message.type !== 'use' || typeof message.id !== 'number') return socket.destroy();
    const input = typeof message.input === 'object' && message.input !== null ? message.input : {};
    void useBlueprintTool(context, String(message.tool), input).then((answer) =>
      sendLine(socket, { type: 'answer', id: message.id, ...answer }),
    );
  });
  sendLine(socket, { type: 'hello', challenge });
}

/** A name nobody can guess. Outside Windows it's a file in a folder only this person can open. */
async function newAddress() {
  const name = `${PRODUCT.slug}-${newSecret().slice(0, 32)}`;
  if (process.platform === 'win32') {
    return { address: `\\\\.\\pipe\\${name}`, cleanUp: async () => {} };
  }
  const folder = await mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-`));
  await chmod(folder, 0o700);
  return {
    address: path.join(folder, 'pipe'),
    cleanUp: () => rm(folder, { recursive: true, force: true }),
  };
}

/** The build may put this code in `out/main` or in a folder below it. */
function findScript(): string {
  const here = import.meta.dirname;
  const tries = [path.join(here, 'bridge.js'), path.join(here, '..', 'bridge.js')];
  return tries.find((file) => existsSync(file)) ?? (tries[0] as string);
}

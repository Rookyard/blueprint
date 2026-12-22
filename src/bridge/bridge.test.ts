import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { BlueprintContext } from '../core/agents/drivers/blueprint-tools';
import { openMemoryProject } from '../core/testing/project';
import type { Actor } from '../shared';
import { type Bridge, bridgeFor } from './index';
import { newChallenge, PIPE_VARIABLE, proofOf, SECRET_VARIABLE } from './pipe';

let folder = '';
let script = '';
beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'bridge-test-'));
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true },
    build: {
      ssr: 'src/bridge/process.ts',
      outDir: folder,
      target: 'node22',
      rollupOptions: { output: { entryFileNames: 'bridge.mjs' } },
    },
  });
  script = path.join(folder, 'bridge.mjs');
}, 60_000);
afterAll(() => rm(folder, { recursive: true, force: true }));

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});

const FILES = {
  'src/cart.ts':
    "import { price } from './price';\n/** What the cart costs. */\nexport function total(items: string[]): number {\n  return items.reduce((sum, item) => sum + price(item), 0);\n}\n",
  'src/price.ts': 'export function price(item: string): number {\n  return item.length;\n}\n',
};

async function start(patch: Partial<BlueprintContext> = {}) {
  const { project, folder: files } = await openMemoryProject(FILES);
  const actor: Actor = { kind: 'agent', agentId: 'a', sessionId: 's', name: 'Codex, work' };
  const bridge = await bridgeFor(
    {
      folder: files,
      root: 'C:\\code\\shop',
      graph: () => project.graph.get(),
      addNote: (draft) => project.notes.add(draft, actor),
      notes: () => project.notes.list(),
      wantsNotes: () => 'always',
      ...patch,
    },
    { command: process.execPath, script },
  );
  open.push(bridge.close);
  return { bridge, project };
}
async function client(bridge: Bridge, env: Record<string, string> = {}) {
  const transport = new StdioClientTransport({
    command: bridge.command,
    args: bridge.args,
    env: { ...bridge.env, ...env },
    stderr: 'pipe',
  });
  const errors: string[] = [];
  transport.stderr?.on('data', (d) => errors.push(String(d)));
  const mcp = new Client({ name: 'test', version: '1.0.0' });
  open.push(() => mcp.close());
  return { mcp, errors, connected: mcp.connect(transport) };
}
const words = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0]?.text;

describe('the bridge, with a real MCP client', () => {
  it('lets an agent look around, leave a note and read it back', async () => {
    const { bridge, project } = await start();
    const { mcp, connected } = await client(bridge);
    await connected;
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['leave_note', 'read_notes', 'whats_connected']);

    const wires = await mcp.callTool({
      name: 'whats_connected',
      arguments: { path: 'src/price.ts', function: 'price' },
    });
    expect(words(wires)).toContain('total in src/cart.ts, line 4');

    const left = await mcp.callTool({
      name: 'leave_note',
      arguments: {
        path: 'c:\\Code\\shop\\src\\cart.ts',
        function: 'total()',
        kind: 'why',
        title: 'Adds up as it goes',
        body: 'Items can repeat.',
      },
    });
    expect(left.isError).toBe(false);
    const [note] = await project.notes.list();
    expect(note).toMatchObject({
      symbolId: 'src/cart.ts#total',
      kind: 'why',
      title: 'Adds up as it goes',
      author: { kind: 'agent', name: 'Codex, work' },
    });
    const read = await mcp.callTool({ name: 'read_notes', arguments: { path: 'src/cart.ts' } });
    expect(words(read)).toContain('by Codex, work');
  });

  it('answers mistakes in words an agent can use', async () => {
    const { bridge, project } = await start();
    const { mcp, connected } = await client(bridge);
    await connected;
    const note = (args: Record<string, unknown>) =>
      mcp.callTool({ name: 'leave_note', arguments: { kind: 'why', title: 'T', body: 'B', ...args } });
    const wrongName = await note({ path: 'src/cart.ts', function: 'sum' });
    expect(wrongName.isError).toBe(true);
    expect(words(wrongName)).toContain('It has: total');
    for (const outside of ['../secret.ts', 'C:\\Windows\\win.ini', '/etc/passwd']) {
      const answer = await note({ path: outside });
      expect(answer.isError).toBe(true);
      expect(words(answer)).toContain("isn't inside the project");
    }
    expect((await note({ path: 'src/nothing.ts' })).isError).toBe(true);
    expect(await project.notes.list()).toEqual([]);
  });

  it('offers no notes tool when notes are off', async () => {
    const { bridge } = await start({ wantsNotes: () => 'off', notes: undefined });
    const { mcp, connected } = await client(bridge);
    await connected;
    expect((await mcp.listTools()).tools.map((t) => t.name)).toEqual(['whats_connected']);
  });

  it('turns away a program with the wrong secret', async () => {
    const { bridge } = await start();
    const { connected, errors } = await client(bridge, { [SECRET_VARIABLE]: 'f'.repeat(64) });
    await expect(connected).rejects.toThrow();
    expect(errors.join('')).toContain("didn't let this program in");
  });

  it('does nothing for a program that skips the greeting or replays an old proof', async () => {
    const { bridge, project } = await start();
    const address = bridge.env[PIPE_VARIABLE] as string;
    const secret = bridge.env[SECRET_VARIABLE] as string;
    const note = {
      type: 'use',
      id: 1,
      tool: 'leave_note',
      input: { path: 'src/cart.ts', kind: 'why', title: 'Sneaky', body: '' },
    };
    const oldProof = {
      type: 'hello',
      challenge: newChallenge(),
      proof: proofOf(secret, 'bridge', newChallenge()),
    };
    for (const lines of [[note], [oldProof, note], ['not json']]) {
      const said = await new Promise<string>((resolve) => {
        let all = '';
        const socket = connect(address, () =>
          socket.write(lines.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join('')),
        );
        socket.on('data', (d) => {
          all += d;
        });
        socket.on('error', () => {});
        socket.on('close', () => resolve(all));
      });
      expect(said).not.toContain('welcome');
      expect(said).not.toContain(secret);
    }
    expect(await project.notes.list()).toEqual([]);
  });

  it('stops working when the conversation is closed', async () => {
    const { bridge } = await start();
    const { mcp, connected } = await client(bridge);
    await connected;
    const gone = new Promise<void>((resolve) => {
      mcp.onclose = () => resolve();
    });
    await bridge.close();
    await gone;
    const again = await client(bridge);
    await expect(again.connected).rejects.toThrow();
  });
});

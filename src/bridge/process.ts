/**
 * The bridge program. An agent starts it as an MCP server over stdio, and it passes every
 * tool call to the app over the conversation's own pipe. It knows nothing else: which tools
 * there are and what they answer comes from the app.
 */
import { connect } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ToolAnswer, ToolSpec } from '../core/agents/drivers/blueprint-tools';
import { PRODUCT } from '../shared/product';
import {
  type FromApp,
  newChallenge,
  PIPE_VARIABLE,
  proofOf,
  readLines,
  SECRET_VARIABLE,
  sameProof,
  sendLine,
} from './pipe';

const PATIENCE = 10_000;

function quit(message: string): never {
  // Standard output belongs to the protocol, so words for people go to the other one.
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const address = process.env[PIPE_VARIABLE];
const secret = process.env[SECRET_VARIABLE];
// Nothing this process might start should inherit them.
delete process.env[PIPE_VARIABLE];
delete process.env[SECRET_VARIABLE];
if (!address || !secret) quit(`This program is started by ${PRODUCT.name} and does nothing by itself.`);

const waiting = new Map<number, (answer: ToolAnswer) => void>();
let last = 0;

const socket = connect(address);
const tools = await new Promise<ToolSpec[]>((resolve) => {
  const challenge = newChallenge();
  const timer = setTimeout(() => quit(`${PRODUCT.name} didn't answer.`), PATIENCE);
  socket.on('error', () => quit(`${PRODUCT.name} isn't running, or this conversation has ended.`));
  let welcome = false;
  socket.on('close', () => {
    // Afterwards it only means that the conversation ended.
    if (welcome) process.exit(0);
    quit(`${PRODUCT.name} didn't let this program in. The conversation may have ended.`);
  });
  readLines<FromApp>(socket, (message) => {
    if (message.type === 'hello') {
      const proof = proofOf(secret, 'bridge', message.challenge);
      sendLine(socket, { type: 'hello', challenge, proof });
    } else if (message.type === 'welcome') {
      if (!sameProof(message.proof, proofOf(secret, 'app', challenge))) {
        quit(`Something other than ${PRODUCT.name} answered.`);
      }
      clearTimeout(timer);
      welcome = true;
      resolve(message.tools);
    } else {
      waiting.get(message.id)?.({ text: message.text, failed: message.failed });
      waiting.delete(message.id);
    }
  });
});

const server = new Server({ name: PRODUCT.slug, version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.input,
    annotations: { readOnlyHint: tool.name !== 'leave_note', destructiveHint: false, openWorldHint: false },
  })),
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const id = ++last;
  const answer = await new Promise<ToolAnswer>((resolve) => {
    waiting.set(id, resolve);
    sendLine(socket, { type: 'use', id, tool: params.name, input: params.arguments ?? {} });
  });
  return { content: [{ type: 'text' as const, text: answer.text }], isError: answer.failed };
});

process.stdin.on('end', () => process.exit(0));
await server.connect(new StdioServerTransport());

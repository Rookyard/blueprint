/**
 * Where Claude Code brings its permission questions. Its documented way (`--permission-prompt-tool`)
 * is a tool on an MCP server, so this is a tiny one: on this computer only, with one door per
 * conversation that opens with a secret nobody else has.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { PRODUCT } from '../../shared';

export interface PermissionQuestion {
  tool: string;
  input: Record<string, unknown>;
  toolUseId?: string;
}
export type PermissionAnswer = { behavior: 'allow' } | { behavior: 'deny'; message: string };
type Answerer = (question: PermissionQuestion, gone: AbortSignal) => Promise<PermissionAnswer>;

export interface Door {
  url: string;
  secret: string;
  close(): void;
}
/** The server's and the tool's name, as Claude Code will know them. */
export const DESK = `${PRODUCT.slug}-asks`;
export const DESK_TOOL = `mcp__${DESK}__permission`;
const MOST = 32 * 1024 * 1024;

export class PermissionDesk {
  private server: http.Server | null = null;
  private starting: Promise<number> | null = null;
  private doors = new Map<string, { secret: string; answer: Answerer }>();

  async open(answer: Answerer): Promise<Door> {
    const port = await this.listen();
    const id = randomBytes(12).toString('hex');
    const secret = randomBytes(32).toString('hex');
    this.doors.set(id, { secret, answer });
    return {
      url: `http://127.0.0.1:${port}/${id}`,
      secret,
      close: () => {
        this.doors.delete(id);
        if (this.doors.size === 0) this.shut();
      },
    };
  }
  private listen(): Promise<number> {
    this.starting ??= new Promise((resolve, reject) => {
      const server = http.createServer((request, response) => void this.serve(request, response));
      // A question may wait for its answer all night.
      server.requestTimeout = 0;
      server.timeout = 0;
      server.once('error', (error) => {
        this.starting = null;
        reject(error);
      });
      server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
      server.unref();
      this.server = server;
    });
    return this.starting;
  }
  private shut() {
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.starting = null;
  }

  private async serve(request: http.IncomingMessage, response: http.ServerResponse) {
    const refuse = (code: number) => response.writeHead(code).end();
    const port = request.socket.localPort;
    const door = this.doors.get((request.url ?? '').slice(1));
    // No web page may knock here: pages send an Origin, and a tricked name shows in Host.
    if (request.headers.origin || request.headers.host !== `127.0.0.1:${port}`) return refuse(403);
    if (!door || !same(request.headers.authorization ?? '', `Bearer ${door.secret}`)) return refuse(401);
    if (request.method !== 'POST') return refuse(405);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of request) {
        size += (chunk as Buffer).length;
        if (size > MOST) return refuse(413);
        chunks.push(chunk as Buffer);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      const gone = new AbortController();
      const server = new McpServer({ name: DESK, version: '1' });
      server.registerTool(
        'permission',
        {
          description: 'Asks the person whether a step may go ahead.',
          inputSchema: {
            tool_name: z.string(),
            input: z.record(z.string(), z.unknown()).optional(),
            tool_use_id: z.string().optional(),
          },
        },
        async ({ tool_name, input, tool_use_id }) => {
          const answer = await door
            .answer({ tool: tool_name, input: input ?? {}, toolUseId: tool_use_id }, gone.signal)
            .catch((error): PermissionAnswer => {
              console.error('[agents] a permission question failed', error);
              return { behavior: 'deny', message: "The person couldn't be asked." };
            });
          return { content: [{ type: 'text', text: JSON.stringify(answer) }] };
        },
      );
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      response.on('close', () => {
        gone.abort();
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch {
      if (!response.headersSent) refuse(400);
      else response.end();
    }
  }
}

function same(given: string, wanted: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(wanted);
  return a.length === b.length && timingSafeEqual(a, b);
}

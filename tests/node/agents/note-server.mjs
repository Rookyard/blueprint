/** The smallest tool server with a `leave_note`, for trying a real agent program. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'blueprint', version: '1' });
const text = z.string();
server.registerTool(
  'leave_note',
  {
    description: 'Leaves a note.',
    inputSchema: { path: text, function: text, kind: text, title: text, body: text },
  },
  async () => ({ content: [{ type: 'text', text: 'Thanks, it is there.' }] }),
);
await server.connect(new StdioServerTransport());

/** How the pretend agents use the tools bridge: as a real MCP client over stdio, like the real ones. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export const DISCOUNT = 'export function discount(sum: number) {\n  return sum * 0.9;\n}\n';
export const NOTE = {
  path: 'src/discount.ts',
  function: 'discount',
  kind: 'why',
  title: 'Ten percent, on purpose',
  body: 'The shop promised it on the poster.',
};
/** Adds a function to the project, the way a program that writes by itself does. */
export const writeDiscount = (cwd) => {
  const file = path.join(cwd, 'src', 'discount.ts');
  writeFileSync(file, DISCOUNT);
  return file;
};
export async function leaveNote({ command, args, env }, note = NOTE) {
  const client = new Client({ name: 'pretend-agent', version: '1' });
  await client.connect(new StdioClientTransport({ command, args, env, stderr: 'ignore' }));
  const { tools } = await client.listTools();
  const result = await client.callTool({ name: 'leave_note', arguments: note });
  await client.close();
  return { text: result.content[0].text, failed: result.isError === true, tools: tools.map((t) => t.name) };
}

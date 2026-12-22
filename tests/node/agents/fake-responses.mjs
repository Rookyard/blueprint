/**
 * A pretend model service for the real `codex` program, so it can be tried without an account or the
 * internet. It answers what the last message asks for, the way the newest models work: with a small
 * script that calls Codex's own tools.
 */
import http from 'node:http';

const PATCH = `*** Begin Patch
*** Add File: new.ts
+export const made = true;
*** Update File: src/cart.ts
@@
 export function total() {
-  return 1;
+  return 2;
 }
*** End Patch`;
const SCRIPTS = {
  'please write': `text(await tools.apply_patch(${JSON.stringify(PATCH)}))`,
  'please look': `text(await tools.exec_command({ cmd: 'cat src/cart.ts' }))`,
  'please run': `text(await tools.exec_command({ cmd: 'touch made.txt' }))`,
  'please leave': `text(await tools.exec_command({ cmd: 'touch ../outside.txt', sandbox_permissions: 'require_escalated', justification: 'May I write next to the project?' }))`,
  'please note': `text(await tools.mcp__blueprint__leave_note({ path: 'src/cart.ts', function: 'total', kind: 'why', title: 'One is enough', body: 'There is one thing in it.' }))`,
};

export function startFakeResponses() {
  let count = 0;
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (d) => {
      body += d;
    });
    request.on('end', () => {
      if (!/\/v1\/responses(\?|$)/.test(request.url)) {
        response.writeHead(404, { 'content-type': 'application/json' });
        return response.end('{"error":{"message":"no"}}');
      }
      const question = JSON.parse(body);
      const last = JSON.stringify(question.input.at(-1));
      seen.push({ last, all: JSON.stringify(question.input), model: question.model });
      const id = `resp_${++count}`;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (type, more) =>
        response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
      send('response.created', { response: { id } });
      const say = (text) => {
        const item = { type: 'message', role: 'assistant', id: `msg_${count}`, content: [] };
        send('response.output_item.added', { output_index: 0, item });
        for (const delta of text.match(/.{1,6}/gs))
          send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta });
        return { ...item, content: [{ type: 'output_text', text }] };
      };
      const finish = (item) => {
        send('response.output_item.done', { output_index: 0, item });
        const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };
        send('response.completed', {
          response: {
            id,
            usage: { ...usage, input_tokens_details: null, output_tokens_details: null },
          },
        });
        response.end();
      };
      const asks = Object.keys(SCRIPTS).find((words) => last.includes(words));
      if (asks) {
        const call = { type: 'custom_tool_call', id: `ctc_${count}`, call_id: `call_${count}` };
        return finish({ ...call, status: 'completed', name: 'exec', input: SCRIPTS[asks] });
      }
      if (last.includes('please wait')) return void say('I am slow');
      finish(say(last.includes('tool_call_output') ? 'All done with that.' : 'Hello from the pretend one.'));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}/v1`,
        seen,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      }),
    );
  });
}

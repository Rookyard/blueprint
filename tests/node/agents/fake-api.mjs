/**
 * A pretend model service on this computer, so the real `claude` program can be tried without an
 * account or the internet. It answers what the last message asks for.
 */
import http from 'node:http';

export function startFakeApi(project) {
  let count = 0;
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (d) => {
      body += d;
    });
    request.on('end', () => {
      if (!/\/v1\/messages(\?|$)/.test(request.url)) {
        response.writeHead(404, { 'content-type': 'application/json' });
        return response.end('{"type":"error","error":{"type":"not_found_error","message":"no"}}');
      }
      const question = JSON.parse(body);
      const last = JSON.stringify(question.messages.at(-1).content);
      const all = JSON.stringify(question.messages);
      const system = JSON.stringify(question.system ?? '');
      seen.push({ last, all, system, tools: (question.tools ?? []).map((t) => t.name) });
      const id = `msg_fake_${++count}`;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      send({
        type: 'message_start',
        message: {
          id,
          type: 'message',
          role: 'assistant',
          model: question.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 1 },
        },
      });
      let index = 0;
      const block = (content_block, deltas) => {
        send({ type: 'content_block_start', index, content_block });
        for (const delta of deltas) send({ type: 'content_block_delta', index, delta });
        send({ type: 'content_block_stop', index });
        index++;
      };
      const say = (text) =>
        block(
          { type: 'text', text: '' },
          text.match(/.{1,6}/gs).map((t) => ({ type: 'text_delta', text: t })),
        );
      const use = (name, input) =>
        block(
          { type: 'tool_use', id: `toolu_fake_${count}`, name, input: {} },
          JSON.stringify(input)
            .match(/.{1,12}/gs)
            .map((t) => ({ type: 'input_json_delta', partial_json: t })),
        );
      const end = (stop_reason) => {
        send({
          type: 'message_delta',
          delta: { stop_reason, stop_sequence: null },
          usage: { output_tokens: 20 },
        });
        send({ type: 'message_stop' });
        response.end();
      };
      if (last.includes('tool_result')) {
        say('All done with that.');
        return end('end_turn');
      }
      if (last.includes('please write')) {
        say('Writing it.');
        use('Write', { file_path: `${project}/new.ts`, content: 'export const made = true;\n' });
        return end('tool_use');
      }
      if (last.includes('please run')) {
        use('Bash', { command: 'touch made.txt', description: 'Make a file' });
        return end('tool_use');
      }
      if (last.includes('please wait')) return say('I am slow');
      say('Hello from the pretend service.');
      end('end_turn');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        seen,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      }),
    );
  });
}

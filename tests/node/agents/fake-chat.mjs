/**
 * Pretend model services for the real Gemini CLI and OpenCode, so they can be tried without an account
 * or the internet: Google's way of answering, and the one most other services share.
 */
import http from 'node:http';

export function startFakeChat(project) {
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (d) => {
      body += d;
    });
    request.on('end', () => {
      const google = /:(stream)?[gG]enerateContent/.exec(request.url);
      if (!google && !request.url.endsWith('/chat/completions')) {
        response.writeHead(404, { 'content-type': 'application/json' });
        return response.end('{"error":{"message":"no","code":404}}');
      }
      const question = JSON.parse(body);
      const list = question.contents ?? question.messages;
      const last = JSON.stringify(list.at(-1));
      const all = JSON.stringify(list);
      const tools = google
        ? (question.tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((f) => f.name))
        : (question.tools ?? []).map((t) => t.function.name);
      // Questions on the side, like a title for the conversation, come without tools.
      const aside = tools.length === 0;
      seen.push({ url: request.url, last, all, tools });
      const answered = google ? last.includes('functionResponse') : last.includes('"role":"tool"');
      const file = `${project}/new.ts`;
      const content = 'export const made = true;\n';
      const calls = {
        'please write': google
          ? ['write_file', { file_path: file, content }]
          : ['write', { filePath: file, content }],
        'please run': google
          ? ['run_shell_command', { command: 'touch made.txt', description: 'Make a file' }]
          : ['bash', { command: 'touch made.txt', description: 'Make a file' }],
      };
      const wanted = Object.keys(calls).find((words) => last.includes(words));
      const call = !aside && !answered && wanted ? calls[wanted] : null;
      // Gemini CLI asks which model fits, and other programs ask for a title.
      const side = google ? '{"complexity_reasoning":"","complexity_score":10}' : 'A title';
      const text = aside ? side : answered ? 'All done with that.' : 'Hello from the pretend one.';
      if (google) {
        const parts = call ? [{ functionCall: { name: call[0], args: call[1] } }] : [{ text }];
        const usageMetadata = { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 };
        const answer = {
          candidates: [{ index: 0, content: { role: 'model', parts }, finishReason: 'STOP' }],
          usageMetadata,
        };
        if (!google[1]) {
          response.writeHead(200, { 'content-type': 'application/json' });
          return response.end(JSON.stringify(answer));
        }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        return response.end(`data: ${JSON.stringify(answer)}\n\n`);
      }
      const send = (delta, finish_reason = null, more = {}) => {
        const choices = [{ index: 0, delta, finish_reason }];
        const all = { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'pretend', choices };
        response.write(`data: ${JSON.stringify({ ...all, ...more })}\n\n`);
      };
      if (!question.stream) {
        response.writeHead(200, { 'content-type': 'application/json' });
        const message = { role: 'assistant', content: text };
        return response.end(
          JSON.stringify({ id: 'c1', choices: [{ index: 0, message, finish_reason: 'stop' }] }),
        );
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if (call) {
        const [name, args] = call;
        const fn = { name, arguments: JSON.stringify(args) };
        send({
          role: 'assistant',
          tool_calls: [{ index: 0, id: `call_${seen.length}`, type: 'function', function: fn }],
        });
      } else send({ role: 'assistant', content: text });
      send({}, call ? 'tool_calls' : 'stop', {
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
      response.end('data: [DONE]\n\n');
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

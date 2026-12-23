import { type ChildProcess, spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeWorlds, debugWorld, isAlive } from './world';

const started: ChildProcess[] = [];
afterEach(async () => {
  await closeWorlds();
  for (const one of started.splice(0)) one.kill('SIGKILL');
});

const TICK = `let count = 0;
setInterval(() => {
  count++; // count
  console.log('tick', { count });
}, 20);
`;
async function running(file: string, flag = '--inspect=127.0.0.1:0') {
  const program = spawn(process.execPath, [flag, file], { stdio: ['ignore', 'pipe', 'pipe'] });
  started.push(program);
  let text = '';
  let printed = '';
  const said = (part: string) =>
    new Promise<void>((resolve) => {
      const look = () => printed.includes(part) && resolve();
      program.stdout?.on('data', look);
      look();
    });
  program.stdout?.on('data', (chunk) => {
    printed += chunk;
  });
  const port = await new Promise<number>((resolve) =>
    program.stderr?.on('data', (chunk) => {
      text += chunk;
      const found = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(text);
      if (found) resolve(Number(found[1]));
    }),
  );
  return { pid: program.pid as number, port, said };
}
const ask = (port: number, host: string) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/json/list', headers: { host } }, (answer) => {
        let text = '';
        answer.on('data', (chunk) => {
          text += chunk;
        });
        answer.on('end', () => resolve({ status: answer.statusCode ?? 0, text }));
      })
      .on('error', reject);
  });

describe('joining a program that runs already', () => {
  it('stops in it, shows what it writes, and leaves it running', async () => {
    const w = await debugWorld({ 'tick.js': TICK });
    const { pid, port } = await running(path.join(w.root, 'tick.js'));
    await w.stopAt('tick.js', 'count');
    const session = await w.start({ port });
    expect(session.title).toBe(`tick.js on port ${port}`);
    expect((await w.paused(session.id)).at).toMatchObject({ path: 'tick.js', line: 3 });
    await w.debug.removeAllBreakpoints();
    await w.goOn(session.id);
    const line = await w.until('a line', () => w.lines.find((l) => l.kind === 'output'));
    expect(line).toMatchObject({
      text: expect.stringMatching(/^tick \{ count: \d+ \}$/),
      at: { path: 'tick.js', line: 4 },
    });
    await w.debug.stop(session.id);
    expect((await w.ended(session.id))?.exitCode).toBe(null);
    expect(isAlive(pid)).toBe(true);
    // And again, because it's free now.
    const again = await w.debug.again(session.id);
    await w.debug.pause(again.id);
    expect((await w.paused(again.id)).why).toBe('pause');
  });

  it('shows what it wrote before anybody joined, with what was in it', async () => {
    const w = await debugWorld({ 'tick.js': TICK });
    const { port, said } = await running(path.join(w.root, 'tick.js'));
    await said('count: 3 }');
    await w.start({ port });
    const texts = () => w.lines.filter((l) => l.kind === 'output').map((l) => l.text);
    await w.until('three lines', () => (texts().length > 3 ? true : undefined));
    expect(texts().slice(0, 3)).toEqual(['tick { count: 1 }', 'tick { count: 2 }', 'tick { count: 3 }']);
  });

  it('starts one that waits at its first line', async () => {
    const w = await debugWorld({ 'tick.js': TICK });
    const { port } = await running(path.join(w.root, 'tick.js'), '--inspect-brk=127.0.0.1:0');
    const { id } = await w.start({ port });
    expect(await w.paused(id)).toMatchObject({ why: 'start', at: { path: 'tick.js', line: 1 } });
  });

  it('says so when nobody is there', async () => {
    const w = await debugWorld({ 'tick.js': TICK });
    const server = http.createServer((_, answer) => answer.end('<h1>Shop</h1>'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    await expect(w.start({ port })).rejects.toMatchObject({ code: 'no-debugger' });
    server.close();
    await expect(w.start({ port: 99_999 })).rejects.toMatchObject({ code: 'bad-port' });
    expect(await w.debug.sessions()).toEqual([]);
  });
});

describe('who else can get in', () => {
  it('nobody from outside, and no web page', async () => {
    const w = await debugWorld({ 'tick.js': TICK });
    await w.stopAt('tick.js', 'count');
    const { id } = await w.start({ path: 'tick.js' });
    await w.paused(id);
    const url = JSON.parse((await w.debug.evaluate(id, "process.getBuiltinModule('inspector').url()")).value);
    // Only this computer, at an address with a long random name in it.
    expect(url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/);
    const port = Number(new URL(url).port);
    // A page that got its own name to point at this computer asks with that name, and learns nothing.
    const page = await ask(port, `evil.example:${port}`);
    expect(page.status).not.toBe(200);
    expect(page.text).not.toContain('ws://');
    // The address isn't shown to anyone either.
    expect(
      JSON.stringify([w.lines.filter((l) => l.kind !== 'asked' && l.kind !== 'answer'), w.states]),
    ).not.toContain('ws://127.0.0.1');
  });
});

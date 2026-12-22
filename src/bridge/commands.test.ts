import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandRunner } from './commands';

let cwd = '';
beforeAll(async () => {
  cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'commands-')));
});
afterAll(() => rm(cwd, { recursive: true, force: true }));

const runner = commandRunner();
const node = JSON.stringify(process.execPath);
async function run(command: string, timeoutMs = 10_000, signal = new AbortController().signal) {
  let output = '';
  const started = Date.now();
  const result = await runner.run(command, {
    cwd,
    signal,
    timeoutMs,
    onOutput: (text) => {
      output += text;
    },
  });
  return { ...result, output, took: Date.now() - started };
}

describe('running commands', () => {
  it('runs in the folder and gives back output and the code', async () => {
    const good = await run(`${node} -e "console.log(process.cwd()); console.error('to the side')"`);
    expect(good.code).toBe(0);
    expect(good.output).toContain(cwd);
    expect(good.output).toContain('to the side');
    expect((await run(`${node} -e "process.exit(3)"`)).code).toBe(3);
  });
  it('ends a command that takes too long, with everything it started', async () => {
    const slow = await run(`${node} -e "setInterval(()=>console.log('x'),50)" && echo never`, 400);
    expect(slow.timedOut).toBe(true);
    expect(slow.took).toBeLessThan(3500);
    expect(slow.output).not.toContain('never');
  });
  it('stops when told to', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const stopped = await run(`${node} -e "setInterval(()=>{},50)"`, 10_000, controller.signal);
    expect(stopped.timedOut).toBe(false);
    expect(stopped.took).toBeLessThan(3500);
  });
  it.skipIf(process.platform === 'win32')('comes back when only a background program is left', async () => {
    const result = await run('sleep 30 & echo started');
    expect(result.output).toContain('started');
    expect(result.took).toBeLessThan(5000);
  });
});

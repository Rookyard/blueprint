import os from 'node:os';
import { describe, expect, test } from 'vitest';
import { commandRunner } from '../../../src/main/agents/runner';

describe('running a command', () => {
  const run = (command: string, more: Partial<Parameters<typeof commandRunner.run>[1]> = {}) => {
    let output = '';
    const work = commandRunner.run(command, {
      cwd: os.tmpdir(),
      signal: new AbortController().signal,
      timeoutMs: 5000,
      onOutput: (text) => {
        output += text;
      },
      ...more,
    });
    return work.then((result) => ({ ...result, output: output.trim() }));
  };
  test('gives its output and its exit code', async () => {
    expect(await run(`echo hi && node -e "process.exit(4)"`)).toEqual({
      code: 4,
      timedOut: false,
      output: 'hi',
    });
  });
  test('ends one that takes too long, and one that is stopped', async () => {
    const forever = `node -e "setInterval(() => {}, 1000)"`;
    expect(await run(forever, { timeoutMs: 200 })).toMatchObject({ timedOut: true });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    expect(await run(forever, { signal: stop.signal })).toMatchObject({ code: null, timedOut: false });
  });
});

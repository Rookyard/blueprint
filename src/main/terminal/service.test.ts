import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Emitter } from '../../core/emitter';
import type { TerminalInfo } from '../../shared';
import { createTerminalService, type TerminalService } from './service';

/** These run a real shell. On Windows the end-to-end tests cover the same ground. */
const unix = process.platform !== 'win32';

describe('starting on Windows', () => {
  it("falls back to Windows' own console engine when ours can't start", async () => {
    const tries: unknown[] = [];
    const service = createTerminalService(new Emitter(), () => null, {
      computer: {
        platform: 'win32',
        env: { SystemRoot: 'C:\\Windows', Path: 'C:\\Windows' },
        exists: async (file) => file.endsWith('cmd.exe'),
        registry: async () => '',
      },
      spawn: ((_file: string, _args: string[], options: { useConptyDll?: boolean }) => {
        tries.push(options.useConptyDll);
        if (options.useConptyDll) throw new Error('Cannot launch conpty');
        return { pid: 1, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), kill() {} };
      }) as never,
    });
    expect(await service.create()).toMatchObject({ title: 'Command Prompt', running: true });
    expect(tries).toEqual([true, undefined]);
  });
});

describe.runIf(unix)('real terminals', () => {
  let folder: string;
  let emitter: Emitter;
  let service: TerminalService;
  let shown: Record<string, string>;
  let changes: TerminalInfo[];

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(path.join(os.tmpdir(), 'blueprint-term-')));
    emitter = new Emitter();
    shown = {};
    changes = [];
    emitter.on('terminal:data', ({ id, data }) => {
      shown[id] = (shown[id] ?? '') + data;
      void service.received(id, data.length);
    });
    emitter.on('terminal:changed', (info) => changes.push(info));
    service = createTerminalService(emitter, () => folder, {
      computer: {
        platform: 'linux',
        env: { ...process.env, SHELL: '/bin/bash', ELECTRON_RUN_AS_NODE: '1' },
        exists: async (file) => file === '/bin/bash',
        registry: async () => '',
      },
    });
  });
  afterEach(async () => {
    service.closeAll();
    await rm(folder, { recursive: true, force: true });
  });
  const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 8000 });

  it('starts in the project folder, runs the command, and keeps the text', async () => {
    const { id } = await service.create({ command: 'pwd; echo "[$ELECTRON_RUN_AS_NODE]"; echo do""ne' });
    await until(() => shown[id]?.includes('done') ?? false);
    expect(shown[id]).toContain(folder);
    expect(shown[id]).toContain('[]');
    const again = await service.replay(id);
    expect(again.text).toBe(shown[id]);
    expect(again.end).toBe(shown[id]?.length);
  });

  it('gives two of the same shell different names, and takes a new name', async () => {
    const one = await service.create();
    const two = await service.create();
    expect([one.title, two.title]).toEqual(['bash', 'bash 2']);
    expect((await service.rename(two.id, '  Server\u0007 ')).title).toBe('Server');
    expect(await service.rename(two.id, '')).toMatchObject({ title: 'bash 2', named: false });
  });

  it('says how a shell ended and can start it again', async () => {
    const { id } = await service.create({ command: 'exit 3' });
    await until(() => changes.some((c) => c.id === id && !c.running));
    expect((await service.list())[0]).toMatchObject({ running: false, exitCode: 3 });
    const again = await service.restart(id);
    expect(again).toMatchObject({ id, running: true });
    expect(again.exitCode).toBeUndefined();
    await until(() => !changes.at(-1)?.running);
  });

  it('ends everything that runs in it when it closes', async () => {
    const mark = `31${Math.floor(Math.random() * 1e6)}`;
    const { id } = await service.create({ command: `sleep ${mark} & sleep ${mark}5` });
    const running = () => {
      try {
        return execFileSync('pgrep', ['-f', `sleep ${mark}`], { encoding: 'utf8' })
          .trim()
          .split('\n').length;
      } catch {
        return 0;
      }
    };
    await until(() => running() === 2);
    await service.close(id);
    await until(() => running() === 0);
    expect(await service.list()).toEqual([]);
    expect(changes.at(-1)).toMatchObject({ id, closed: true });
  });

  it('ends a program that would rather stay', async () => {
    const mark = `32${Math.floor(Math.random() * 1e6)}`;
    const { id } = await service.create({
      command: `sh -c 'trap "" HUP TERM; sleep ${mark}; sleep ${mark}'`,
    });
    const running = () => spawnSync('pgrep', ['-f', `^sleep ${mark}`]).status === 0;
    await until(running);
    await service.close(id);
    await until(() => !running());
  });

  it('closes with the project', async () => {
    await service.create();
    emitter.emit('projects:closed', { id: 'p' });
    expect(await service.list()).toEqual([]);
  });

  it('keeps a runaway program from filling the memory', async () => {
    const { id } = await service.create({ command: 'yes runaway | head -c 30000000; echo fin""ished' });
    await until(() => shown[id]?.includes('finished') ?? false);
    expect((await service.history(id)).length).toBeLessThan(600_000);
  }, 20_000);

  it('puts a command on one line, so nothing runs behind it unseen', async () => {
    const { id } = await service.create({ command: 'echo a\necho b' });
    await until(() => shown[id]?.includes('a echo b') ?? false);
  });

  it('answers clearly for a terminal that is gone', async () => {
    await expect(service.history('nope')).rejects.toMatchObject({ code: 'no-terminal' });
    await expect(service.resize('nope', 80, 24)).resolves.toBeUndefined();
    await expect(service.close('nope')).resolves.toBeUndefined();
  });
});

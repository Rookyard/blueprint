import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Computer } from './find';
import { cmdLine, hideSecrets, launch, programEnv, readShim, resolveCommand, runOnce } from './launch';

const npmShim = (run: string) =>
  `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ${run}
`.replaceAll('\n', '\r\n');

describe("npm's .cmd files", () => {
  test('a script is started with node directly', () => {
    expect(
      readShim(npmShim('"%_prog%"  "%dp0%\\node_modules\\@google\\gemini-cli\\dist\\index.js" %*')),
    ).toEqual({ target: 'node_modules\\@google\\gemini-cli\\dist\\index.js', node: [] });
  });
  test('flags meant for node are kept', () => {
    expect(readShim(npmShim('"%_prog%" --no-warnings=DEP0040 "%dp0%\\x\\cli.mjs" %*'))).toEqual({
      target: 'x\\cli.mjs',
      node: ['--no-warnings=DEP0040'],
    });
  });
  test('a program is started directly', () => {
    const text = `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n`;
    expect(readShim(text)).toEqual({
      target: 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
      node: null,
    });
  });
  test('anything unusual is left alone', () => {
    expect(readShim('@echo off\r\nset FOO=1\r\n"%~dp0\\x.exe" %*')).toBeNull();
    expect(readShim('@echo off\r\n"%~dp0\\x.exe" --extra %*')).toBeNull();
    expect(readShim('@echo off\r\ncall other.bat %*')).toBeNull();
    expect(readShim('')).toBeNull();
  });
});

describe('starting a .cmd', () => {
  const pc = (files: string[]): Computer => ({
    platform: 'win32',
    home: 'C:\\Users\\sam',
    env: { SystemRoot: 'C:\\Windows', PATH: 'C:\\Program Files\\nodejs' },
    storedPaths: async () => [],
    exists: async (file) => files.includes(file),
  });
  const shim = 'C:\\npm\\gemini.cmd';
  const script = 'C:\\npm\\node_modules\\g\\index.js';
  const readFile = async () => npmShim('"%_prog%"  "%dp0%\\node_modules\\g\\index.js" %*');

  test('goes around cmd.exe, so arguments arrive exactly as they are', async () => {
    const node = 'C:\\Program Files\\nodejs\\node.exe';
    const nasty = ['--model', 'a" & calc.exe & "%PATH%', 'two\nlines'];
    expect(await resolveCommand(shim, nasty, { computer: pc([script, node]), readFile })).toEqual({
      file: node,
      args: [script, ...nasty],
    });
  });
  test('falls back to cmd.exe with quoted arguments', async () => {
    const result = await resolveCommand('C:\\t\\run it.cmd', ['acp', 'a & b'], {
      computer: pc([]),
      readFile: async () => 'echo hi',
    });
    expect(result).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/v:off', '/c', '""C:\\t\\run it.cmd" "acp" "a & b""'],
      verbatim: true,
    });
  });
  test.each(['a" & calc.exe & "', '%PATH%', 'one\ntwo', 'nul\0'])('refuses %j there', (argument) => {
    expect(() => cmdLine('C:\\x.cmd', [argument])).toThrow(/can't be started safely/);
  });
  test('a final backslash does not swallow the closing quote', () => {
    expect(cmdLine('C:\\x.cmd', ['C:\\folder\\'])).toBe('""C:\\x.cmd" "C:\\folder\\\\""');
  });
});

test('programs get the own environment, without what belongs to us or to another agent', async () => {
  const env = await programEnv(
    { set: { CODEX_HOME: 'C:\\p' }, unset: ['OPENAI_API_KEY'] },
    {
      platform: 'win32',
      home: 'C:\\Users\\sam',
      env: {
        Path: 'C:\\a',
        HOME: 'x',
        ELECTRON_RUN_AS_NODE: '1',
        CLAUDECODE: '1',
        NODE_OPTIONS: '--inspect',
        openai_api_key: 'sk-secret',
      },
      storedPaths: async () => ['C:\\new'],
      exists: async () => false,
    },
  );
  expect(env.Path?.startsWith('C:\\a;C:\\new;')).toBe(true);
  expect(env).toMatchObject({ HOME: 'x', CODEX_HOME: 'C:\\p', NoDefaultCurrentDirectoryInExePath: '1' });
  expect(Object.keys(env).filter((k) => /electron|claudecode|node_options|openai/i.test(k))).toEqual([]);
});

test('secrets never come back out', () => {
  expect(hideSecrets('bad key my-own-key-1', ['my-own-key-1'])).toBe('bad key [hidden]');
  expect(hideSecrets(`Incorrect key sk-${'x1'.repeat(12)}.`)).toBe('Incorrect key [hidden].');
  expect(hideSecrets('skip_everything_in_this_folder')).toBe('skip_everything_in_this_folder');
});

describe('running programs', () => {
  let folder = '';
  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'launch-'));
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));
  const script = async (name: string, text: string) => {
    const file = path.join(folder, name);
    await writeFile(file, text);
    return file;
  };
  const env = { PATH: process.env.PATH ?? '' };

  test('lines arrive whole, however they were cut up, accents included', async () => {
    const file = await script(
      'lines.cjs',
      `const b = Buffer.from('{"a":"héllo ✓"}\\n{"b":2}\\nlast');
       let i = 0; const t = setInterval(() => { if (i >= b.length) { clearInterval(t); return; } process.stdout.write(b.subarray(i, i += 3)); }, 1);`,
    );
    const lines: string[] = [];
    const program = await launch({
      file: process.execPath,
      args: [file],
      cwd: folder,
      env,
      onLine: (line) => lines.push(line),
    });
    await program.ended;
    expect(lines).toEqual(['{"a":"héllo ✓"}', '{"b":2}', 'last']);
  });

  test('ending a program ends what it started, even when it refuses', async () => {
    const pidFile = path.join(folder, 'child.pid');
    const child = await script(
      'child.cjs',
      `process.on('SIGTERM', () => {}); process.on('SIGHUP', () => {});
       require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`,
    );
    const parent = await script(
      'parent.cjs',
      `process.on('SIGTERM', () => {});
       require('child_process').spawn(process.execPath, [${JSON.stringify(child)}], { stdio: 'inherit' });
       setInterval(() => {}, 1000);`,
    );
    const program = await launch({ file: process.execPath, args: [parent], cwd: folder, env });
    const pid = await until(async () => Number(await readFile(pidFile, 'utf8').catch(() => '')) || null);
    await program.end(50);
    expect(program.running).toBe(false);
    await until(async () => (isAlive(pid) ? null : true));
  });

  // Windows keeps no trace of who started a program once that one is gone.
  test.skipIf(process.platform === 'win32')(
    'it also ends what went off in a group of its own, as agents do with commands',
    async () => {
      const pidFile = path.join(folder, 'loner.pid');
      const loner = await script(
        'loner.cjs',
        `process.on('SIGTERM', () => {}); process.on('SIGHUP', () => {});
       require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`,
      );
      const parent = await script(
        'agent.cjs',
        `require('child_process').spawn(process.execPath, [${JSON.stringify(loner)}], { detached: true, stdio: 'ignore' });
       process.stdin.on('end', () => process.exit(0)).resume();`,
      );
      const program = await launch({ file: process.execPath, args: [parent], cwd: folder, env });
      const pid = await until(async () => Number(await readFile(pidFile, 'utf8').catch(() => '')) || null);
      await program.end();
      await until(async () => (isAlive(pid) ? null : true));
    },
  );

  test('a program that says too much for too long is cut off with what it said', async () => {
    const file = await script('slow.cjs', `console.log('hello'); setInterval(() => {}, 1000);`);
    const result = await runOnce({ file: process.execPath, args: [file], cwd: folder, env, timeout: 400 });
    expect(result).toMatchObject({ timedOut: true, output: 'hello\n' });
  });

  test('a missing program says so in plain words', async () => {
    const start = launch({ file: path.join(folder, 'codex.exe'), cwd: folder, env });
    await expect(start).rejects.toMatchObject({
      code: 'not-installed',
      message: "codex isn't where it used to be.",
    });
  });
});

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until<T>(look: () => Promise<T | null>, patience = 5000): Promise<T> {
  for (const end = Date.now() + patience; Date.now() < end; ) {
    const found = await look();
    if (found !== null) return found;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('It never happened.');
}

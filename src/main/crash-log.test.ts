import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CrashLog, safeStack, safeWords } from './crash-log';

describe('what a crash report keeps', () => {
  const key = 'sk-ant-api03-AbCdEf0123456789AbCdEf0123456789';
  it.each([
    [`Request failed with key ${key}`, 'AbCdEf'],
    [`Unexpected token 'c', "const password = 1" is not valid JSON`, 'password'],
    ["ENOENT: no such file or directory, open 'C:\\Users\\Sam Doe\\secret plan\\a.ts'", 'secret'],
    ['ENOENT: no such file, open C:\\Users\\Sam Doe\\secret plan\\a.ts', 'secret'],
    ['EACCES: permission denied, mkdir /home/sam/secret', 'secret'],
    ['fetch failed for https://company.example/secret?token=abc', 'secret'],
    ['bad address sam.secret@example.com', 'secret'],
    ['`const secret = 4', 'secret'],
    ['first line\nconst secret = 1', 'secret'],
    ['token ghp_0123456789abcdefghijABCDEFGHIJ012345 refused', 'ghp_'],
  ])('leaves private things out of %j', (message, secret) => {
    expect(safeWords(message)).not.toContain(secret);
  });
  it('keeps the words that help', () => {
    expect(safeWords('Cannot read properties of undefined')).toBe('Cannot read properties of undefined');
    expect(safeWords("ENOENT: no such file or directory, open 'C:\\x'")).toBe(
      'ENOENT: no such file or directory, open <text>',
    );
  });
  it('names places in our own code and nothing else', () => {
    const stack = [
      'Error: secret things',
      '    at async Projects.open (file:///C:/Users/Sam/AppData/Local/Programs/Blueprint/resources/app.asar/out/main/index.js:120:7)',
      '    at C:\\Users\\Sam\\AppData\\Local\\Programs\\Blueprint\\resources\\app.asar\\node_modules\\node-pty\\lib\\index.js:9:1',
      '    at Socket.emit (node:events:519:28)',
      '    at secret (C:\\Users\\Sam\\Kettle\\src\\secret.ts:1:1)',
      '  const secret = 1',
    ].join('\n');
    expect(safeStack(stack)).toEqual([
      '  async Projects.open, out/main/index.js:120:7',
      '  somewhere, node_modules/node-pty/lib/index.js:9:1',
      '  Socket.emit, node:events:519:28',
    ]);
  });
  it('stays quick on hostile text', () => {
    const before = performance.now();
    for (const piece of ['/', 'a/ ', '"', '`\\', 'a1', "'’", ' /a']) safeWords(piece.repeat(50_000));
    expect(performance.now() - before).toBeLessThan(2_000);
  });
});

describe('the folder of reports', () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'blueprint-crash-'));
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  it('writes one report for the same problem, and stops after ten different ones', async () => {
    let tick = 0;
    const log = new CrashLog({ folder, version: '1.0.0', now: () => new Date(1e12 + tick++ * 1000) });
    const file = log.add('The main program hit a problem', new TypeError('Cannot read x'));
    expect(log.add('The main program hit a problem', new TypeError('Cannot read x'))).toBeNull();
    const text = await readFile(file ?? '', 'utf8');
    expect(text).toContain('TypeError: Cannot read x');
    expect(text).toContain('Version: 1.0.0');
    for (let i = 0; i < 30; i++) log.add(`Problem ${i}`);
    expect(await readdir(folder)).toHaveLength(10);
  });
  it('keeps the newest twenty', async () => {
    for (let run = 0; run < 3; run++) {
      let tick = run * 100;
      const log = new CrashLog({ folder, version: '1', now: () => new Date(1e12 + tick++ * 1000) });
      for (let i = 0; i < 10; i++) log.add(`Problem ${i}`);
    }
    const names = (await readdir(folder)).sort();
    expect(names).toHaveLength(20);
    expect(names.at(-1)).toContain(new Date(1e12 + 209 * 1000).toISOString().slice(0, 13));
  });
  it('never gets in the way when it cannot write', async () => {
    const file = path.join(folder, 'a-file');
    await writeFile(file, '');
    expect(new CrashLog({ folder: path.join(file, 'nope'), version: '1' }).add('x', 'just text')).toBeNull();
  });
});

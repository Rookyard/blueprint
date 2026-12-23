/** Pulls the plug at any moment, again and again, and looks for anything that got lost. */
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { packed } from '../../packaging/packed';

const ROUNDS = Number(process.env.CRASH_ROUNDS ?? 4);
let place = '';
let worker = '';

beforeAll(async () => {
  place = await fs.mkdtemp(path.join(os.tmpdir(), 'crash-'));
  await build({
    configFile: false,
    plugins: [packed()],
    logLevel: 'error',
    build: {
      ssr: path.join(import.meta.dirname, 'crash-worker.ts'),
      outDir: path.join(place, 'worker'),
      target: 'node22',
      minify: false,
      rollupOptions: { output: { entryFileNames: 'worker.mjs' } },
    },
    ssr: { noExternal: true },
  });
  worker = path.join(place, 'worker', 'worker.mjs');
}, 60_000);
afterAll(() => fs.rm(place, { recursive: true, force: true }));

type Said = Record<string, unknown>;
/** Runs until it ends by itself, or for so many milliseconds after it's ready. */
function run(root: string, task: 'work' | 'check', seed: number, killAfter?: number): Promise<Said[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, root, task, String(seed)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let problem = '';
    child.stdout.on('data', (data) => {
      const wasReady = out.includes('"ready"');
      out += data;
      if (killAfter !== undefined && !wasReady && out.includes('"ready"')) {
        setTimeout(() => child.kill('SIGKILL'), killAfter);
      }
    });
    child.stderr.on('data', (data) => {
      problem += data;
    });
    child.on('exit', (code, signal) => {
      if (code !== 0 && signal !== 'SIGKILL') return reject(new Error(problem || `It ended with ${code}.`));
      const lines = out.slice(0, out.lastIndexOf('\n')).split('\n').filter(Boolean);
      resolve(lines.map((line) => JSON.parse(line) as Said));
    });
  });
}

test('nothing that was saved is lost, whenever the app is killed', {
  timeout: 60_000 + ROUNDS * 6000,
}, async () => {
  const root = path.join(place, 'world');
  await fs.mkdir(path.join(root, 'project', 'src'), { recursive: true });
  await fs.mkdir(path.join(root, 'data'));
  await fs.writeFile(path.join(root, 'project', 'a.txt'), 'the first day\n');
  const kept = new Set<string>();
  let first: unknown;
  for (let round = 1; round <= ROUNDS; round++) {
    const seed = Number(process.env.CRASH_SEED ?? 1) * 1000 + round;
    const said = await run(root, 'work', seed, 60 + ((round * 7919) % 700));
    for (const { kept: key } of said) if (key) kept.add(key as string);
    const [found] = (await run(root, 'check', seed)) as Array<{
      readable: string[];
      damaged: string[];
      before: Said;
      first: Said;
      after: Said;
    }>;
    expect(found?.damaged).toEqual([]);
    const readable = new Set(found?.readable);
    expect([...kept].filter((key) => !readable.has(key))).toEqual([]);
    // Half a file would be a version nobody ever wrote.
    expect(Object.values(found?.before ?? {}).filter((key) => !readable.has(key as string))).toEqual([]);
    expect(found?.after).toEqual(found?.before);
    first ??= found?.first;
    expect(found?.first).toEqual(first);
    const everything = await fs.readdir(path.join(root, 'project'), { recursive: true });
    expect(everything.filter((name) => path.basename(name).startsWith('.~'))).toEqual([]);
  }
  // On a slow computer some rounds end before the second save.
  expect(kept.size).toBeGreaterThanOrEqual(ROUNDS);
});

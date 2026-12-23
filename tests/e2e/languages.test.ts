/**
 * Every language the app says it reads, in the real app: each grammar is a packed file of its own that has
 * to be found there, by the program beside the window that does the reading. What exactly is found in them
 * is tested in `src/core/analysis`, with the same small projects.
 */
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Sample } from '../../src/core/analysis/sample';
import type { ProjectGraph } from '../../src/shared';
import { App, dropHome, type Home, makeHome } from './app';

const analysis = path.resolve(import.meta.dirname, '../../src/core/analysis');

test('reads every language', async () => {
  const home: Home = await makeHome();
  const root = path.join(home.documents, 'everything');
  const folders: string[] = [];
  for (const name of readdirSync(analysis)) {
    const file = path.join(analysis, name, 'sample.ts');
    if (!existsSync(file)) continue;
    const { sample, samples } = (await import(file)) as { sample?: Sample; samples?: Record<string, Sample> };
    for (const [id, one] of Object.entries(samples ?? { [name]: sample })) {
      if (!one) continue;
      folders.push(id);
      for (const [at, text] of Object.entries(one.files)) {
        await mkdir(path.dirname(path.join(root, id, at)), { recursive: true });
        await writeFile(path.join(root, id, at), text);
      }
    }
  }
  expect(folders.length).toBeGreaterThan(20);
  const app = await App.start(home);
  try {
    await app.call('settings', 'update', {
      name: 'Sam',
      setupDone: true,
      appearance: { opening: 'never', theme: 'day' },
    });
    await app.call('projects', 'open', root);
    // Something this big crosses to the window as text.
    const { text } = await app.page.evaluate(() =>
      (window as unknown as { bridge: { call(...x: unknown[]): Promise<{ text: string }> } }).bridge.call(
        'graph',
        'get',
        [],
      ),
    );
    const graph: ProjectGraph = JSON.parse(text);
    const inside = (id: string) =>
      Object.values(graph.symbols).filter((box) => box.kind !== 'file' && box.path.startsWith(`${id}/`));
    expect(folders.filter((id) => inside(id).length === 0)).toEqual([]);
    expect(Object.values(graph.files).flatMap(({ path: at, problem }) => (problem ? [at] : []))).toEqual([]);
    const wired = new Set(Object.values(graph.wires).map(({ from }) => from.split('/')[0]));
    expect(folders.filter((id) => !wired.has(id))).toEqual([]);
  } finally {
    await app.stop();
    await dropHome(home);
  }
});

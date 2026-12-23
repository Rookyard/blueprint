import ts from 'typescript-api';
import { afterEach, describe, expect, it } from 'vitest';
import { closeWorlds, debugWorld } from './world';

afterEach(closeWorlds);

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const strips = major > 23 || (major === 22 && minor >= 18) || (major === 23 && minor >= 6);

/** Types above the code, so its lines are others once it's compiled. */
const BREW = `export interface Tea {
  name: string;
  minutes: number;
}
type Strength = 'light' | 'strong';

export function brew(tea: Tea, strength: Strength): string {
  const seconds: number = tea.minutes * 60; // seconds

  // Nothing here.
  const words = [tea.name, strength, String(seconds)]; // words
  return words.join(' '); // done
}
`;
const APP = `import { brew, type Tea } from './brew.ts';
interface Order { tea: Tea }
const order: Order = { tea: { name: 'Assam', minutes: 4 } };
console.log(brew(order.tea, 'strong')); // print
`;

/** What every one of them has to be able to do. */
async function follow(
  w: Awaited<ReturnType<typeof debugWorld>>,
  input: { path?: string; targetId?: string },
) {
  await w.debug.setBreakpoint({ path: 'src/brew.ts', line: 9 });
  await w.stopAt('src/brew.ts', 'done', { when: 'words.length === 3' });
  const { id } = await w.start(input);
  expect(await w.paused(id)).toMatchObject({
    why: 'breakpoint',
    at: { path: 'src/brew.ts', line: 11, symbolId: 'src/brew.ts#brew' },
  });
  expect((await w.debug.breakpoints())[0]).toMatchObject({ line: 11, state: 'set', hits: 1 });
  expect((await w.values(id)).seconds?.value).toBe('240');
  expect((await w.debug.evaluate(id, 'tea.name', { look: true })).value).toBe('"Assam"');
  const stack = await w.debug.stack(id);
  expect(stack.filter((frame) => frame.from === 'project').map(({ path, line }) => [path, line])).toEqual(
    expect.arrayContaining([['src/brew.ts', 11]]),
  );
  expect((await w.step(id, 'over')).at?.line).toBe(12);
  const back = await w.step(id, 'out');
  expect(back.at?.path).not.toBe('src/brew.ts');
  await w.goOn(id);
  return { id, back, ended: await w.ended(id) };
}

describe('TypeScript', () => {
  it.runIf(strips)('runs as it is, in a Node that can', async () => {
    const w = await debugWorld({
      'package.json': '{"type":"module"}',
      'src/brew.ts': BREW,
      'src/app.ts': APP,
    });
    const { back, ended } = await follow(w, { path: 'src/app.ts' });
    expect(back.at).toMatchObject({ path: 'src/app.ts', line: 4 });
    expect(ended?.exitCode).toBe(0);
    expect(w.text()).toContain('Assam strong 240');
  });

  it('runs compiled, with a map in a file of its own', async () => {
    const compiled: Record<string, string> = {};
    for (const [name, text] of [
      ['brew', BREW],
      ['app', APP],
    ] as const) {
      const out = ts.transpileModule(text, {
        fileName: `${name}.ts`,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, sourceMap: true },
      });
      compiled[`dist/${name}.js`] = out.outputText.replace('./brew.ts', './brew.js');
      const map = JSON.parse(out.sourceMapText as string);
      compiled[`dist/${name}.js.map`] = JSON.stringify({
        ...map,
        sourceRoot: '../src/',
        sources: [`${name}.ts`],
      });
    }
    const w = await debugWorld({
      'package.json': '{"main":"dist/app"}',
      'src/brew.ts': BREW,
      'src/app.ts': APP,
      ...compiled,
    });
    const [target] = await w.debug.targets();
    expect(target).toMatchObject({ kind: 'file', path: 'dist/app.js' });
    const { back } = await follow(w, { targetId: target?.id as string });
    expect(back.at).toMatchObject({ path: 'src/app.ts', line: 4 });

    // The very first thing a compiled file does can be stopped at too.
    await w.debug.removeAllBreakpoints();
    await w.debug.setBreakpoint({ path: 'src/app.ts', line: 1, when: 'typeof require === "function"' });
    const again = await w.debug.start({ targetId: target?.id as string });
    expect(await w.paused(again.id)).toMatchObject({
      why: 'breakpoint',
      at: { path: 'src/app.ts', line: 1 },
    });
    // Going over a line that loads another file stays in this one.
    expect((await w.step(again.id, 'over')).at).toMatchObject({ path: 'src/app.ts', line: 3 });
  });

  it('runs through a tool that compiles on the way, started by a script', async () => {
    // What tsx and ts-node do, in a few lines.
    const register = `const ts = require('typescript-api');
require('module')._extensions['.ts'] = (module, file) => {
  const { outputText, sourceMapText } = ts.transpileModule(require('fs').readFileSync(file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, sourceMap: true, inlineSources: true } });
  const map = Buffer.from(JSON.stringify({ ...JSON.parse(sourceMapText), sources: [file] })).toString('base64');
  module._compile(outputText.replace(/\\/\\/# sourceMappingURL.*/, '') + '//# sourceMappingURL=data:application/json;charset=utf-8;base64,' + map, file);
};
`;
    const w = await debugWorld(
      {
        'package.json': JSON.stringify({
          scripts: { dev: 'node -r ./register.cjs src/app.ts', build: 'tsc' },
        }),
        'register.cjs': register,
        'src/brew.ts': BREW,
        'src/app.ts': APP,
      },
      { packages: true },
    );
    const targets = await w.debug.targets();
    expect(targets.map(({ title }) => title)).toEqual(['npm run dev']);
    const { ended } = await follow(w, { targetId: targets[0]?.id as string });
    expect(ended?.exitCode).toBe(0);
    // npm itself is never a part of it.
    expect([...new Set(w.states.flatMap(({ threads }) => threads.map(({ name }) => name)))]).toEqual([
      'src/app.ts',
    ]);

    const again = await w.debug.start({ targetId: targets[0]?.id as string, stopAtStart: true });
    expect(await w.paused(again.id)).toMatchObject({ why: 'start' });
  });

  it('runs in vitest, one test file at a time', async () => {
    const w = await debugWorld(
      {
        'package.json': JSON.stringify({
          type: 'module',
          scripts: { test: 'vitest' },
          devDependencies: { vitest: '*' },
        }),
        'src/brew.ts': BREW,
        'src/brew.test.ts': `import { expect, test } from 'vitest';
import { brew } from './brew';
test('brews', () => {
  const tea = brew({ name: 'Assam', minutes: 4 }, 'light');
  expect(tea).toBe('Assam light 240');
});
`,
        'src/other.test.ts': `throw new Error('Not this one');\n`,
      },
      { packages: true },
    );
    const target = await w.debug.targetFor('src/brew.test.ts');
    expect(target).toMatchObject({
      kind: 'test',
      title: 'Tests of brew.ts',
      command: 'vitest run src/brew.test.ts',
    });
    const { back, ended } = await follow(w, { path: 'src/brew.test.ts' });
    // Nothing else happens on the line it was called from.
    expect(back.at).toMatchObject({ path: 'src/brew.test.ts', line: 5 });
    expect(ended?.exitCode).toBe(0);
  }, 40_000);

  it('runs in a server made with vite, started with npm', async () => {
    const w = await debugWorld(
      {
        'package.json': JSON.stringify({ type: 'module', scripts: { dev: 'node server.js' } }),
        'server.js': `import { createServer } from 'vite';
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
await vite.ssrLoadModule('/src/app.ts');
await vite.close();
`,
        'src/brew.ts': BREW,
        'src/app.ts': APP,
      },
      { packages: true },
    );
    const { back } = await follow(w, { targetId: 'node:script::dev' });
    expect(back.at).toMatchObject({ path: 'src/app.ts', line: 4 });
  }, 40_000);
});

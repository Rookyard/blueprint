import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript-api';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Swarm } from '../../../shared';
import type { AskInput } from '../../ports';
import { memberBrief, overlapMessage, ownPart } from '../swarm/brief';
import { createPracticeDriver, pickScript, suggestions } from './practice';
import { scripts } from './practice/scripts';
import { type Bench, bench } from './testing';

const SAMPLE = path.resolve('resources/sample/kettle');
let kettle: Record<string, string> = {};
beforeAll(async () => {
  const entries = await readdir(SAMPLE, { recursive: true, withFileTypes: true });
  const files = entries.filter((e) => e.isFile());
  kettle = Object.fromEntries(
    await Promise.all(
      files.map(async (e) => {
        const full = path.join(e.parentPath, e.name);
        return [path.relative(SAMPLE, full).replaceAll('\\', '/'), await readFile(full, 'utf8')] as const;
      }),
    ),
  );
});

/** Always picks the given kind of answer: the first, the second, or no. */
const choose =
  (index: number) =>
  ({ options }: AskInput): string =>
    options[index]?.id ?? '';

async function setUp(
  options: Parameters<typeof bench>[1] & { files?: Record<string, string>; pace?: number } = {},
) {
  const t = await bench(options.files ?? kettle, {
    isSample: true,
    key: null,
    answer: choose(0),
    ...options,
  });
  const session = await createPracticeDriver({ pace: options.pace ?? 0 }).start(t.context);
  return { ...t, session };
}
const everything = async (b: Bench) =>
  Object.fromEntries(await Promise.all(b.folder.paths().map(async (p) => [p, await b.read(p)] as const)));

const cache = new Map<string, ts.SourceFile>();
const known = new Map<string, string[]>();
let last: ts.Program | undefined;
/** Checks the whole project the way `tsc` would, with React's real types. */
function problems(files: Record<string, string | null>): string[] {
  const key = JSON.stringify(files);
  const found = known.get(key) ?? check(files);
  known.set(key, found);
  return found;
}
function check(files: Record<string, string | null>): string[] {
  const base = path.resolve('kettle-in-memory');
  const own = new Map(Object.entries(files).map(([p, text]) => [path.join(base, p), text ?? '']));
  const settings = ts.convertCompilerOptionsFromJson(
    JSON.parse(files['tsconfig.json'] ?? '{}').compilerOptions,
    base,
  ).options;
  const host = ts.createCompilerHost(settings);
  const { fileExists, readFile: read, getSourceFile, directoryExists } = host;
  host.fileExists = (f) => own.has(path.normalize(f)) || fileExists(f);
  host.readFile = (f) => own.get(path.normalize(f)) ?? read(f);
  host.directoryExists = (f) => f.startsWith(base) || (directoryExists?.(f) ?? true);
  host.getSourceFile = (f, language) => {
    const text = own.get(path.normalize(f));
    const name = `${f} ${text ?? ''}`;
    const source =
      cache.get(name) ??
      (text === undefined ? getSourceFile(f, language) : ts.createSourceFile(f, text, language, true));
    if (source) cache.set(name, source);
    return source;
  };
  // Vite's own types aren't here, and only the stylesheet import would need them.
  const roots = [...own.keys()].filter((f) => /src[\\/].*\.tsx?$/.test(f));
  const program = ts.createProgram(roots, { ...settings, types: [], skipLibCheck: true }, host, last);
  last = program;
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => `${d.file?.fileName ?? ''}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
}

const orders = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

describe('the code it writes', () => {
  it('starts from a project without problems', () => expect(problems(kettle)).toEqual([]), 30_000);

  const ends = new Map<number, unknown>();
  it.each(orders.map((order, i) => ({ order, answer: i % 2, every: i < 2 })))(
    'is correct in the order $order with answer $answer, and the order makes no difference',
    async ({ order, answer, every }) => {
      const t = await setUp({ answer: choose(answer) });
      for (const index of order) {
        const result = await t.session.send({ text: suggestions()[index] ?? '' });
        expect(result).toEqual({ reason: 'done' });
        if (every) expect(problems(await everything(t))).toEqual([]);
      }
      const end = await everything(t);
      expect(end).toEqual(ends.get(answer) ?? end);
      ends.set(answer, end);
      expect(problems(end)).toEqual([]);
      expect(t.tools().every((i) => i.status === 'done')).toBe(true);
      expect(t.words()).not.toContain('One thing: the blueprint');
    },
    30_000,
  );

  it('gives different code for a different answer', async () => {
    for (const script of scripts) {
      const [a, b] = await Promise.all([setUp({ answer: choose(0) }), setUp({ answer: choose(1) })]);
      await a.session.send({ text: script.suggestion });
      await b.session.send({ text: script.suggestion });
      expect(await everything(a)).not.toEqual(await everything(b));
    }
  });
});

describe('one request', () => {
  it('plans, reads, asks once, types, leaves notes on real functions and sums up', async () => {
    const t = await setUp({ answer: choose(1) });
    await t.session.send({ text: suggestions()[0] ?? '' });
    expect(t.asks).toHaveLength(1);
    const plan = t.items().find((i) => i.type === 'plan');
    expect(plan?.type === 'plan' && plan.steps.every((s) => s.status === 'done')).toBe(true);
    const edits = t.tools().flatMap((i) => i.edits);
    expect(edits.map((e) => e.path)).toEqual([
      'src/lib/steep.ts',
      'src/components/CupPicker.tsx',
      'src/App.tsx',
    ]);
    expect(await t.read('src/lib/steep.ts')).toContain('(cup - 1) * 30');

    const graph = await t.project.graph.get();
    const notes = await t.project.notes.list();
    expect(notes).toHaveLength(4);
    for (const note of notes) expect(graph.symbols[note.symbolId ?? '']).toBeDefined();
    expect(Object.values(graph.wires).map((w) => `${w.from} ${w.to}`)).toContain(
      'src/App.tsx#App.pourAgain src/lib/steep.ts#nextCup',
    );
    expect(t.words()).toMatch(/^I'm the practice agent, so this follows a script/);
    expect(t.focus.at(-1)).toBeNull();
  });

  it('shows real typing, and what it types is what it saves', async () => {
    const t = await setUp({ answer: choose(0) });
    await t.session.send({ text: suggestions()[1] ?? '' });
    const drafts = t.focus.filter((f) => f?.path === 'src/App.tsx' && f.draft !== undefined);
    expect(drafts.length).toBeGreaterThan(30);
    expect(drafts.at(-1)?.draft).toBe(await t.read('src/App.tsx'));
    for (const f of t.focus) if (f?.symbolId) expect(f.symbolId.startsWith(`${f.path}#`)).toBe(true);
  });

  it('respects the settings about notes', async () => {
    const t = await setUp({ notes: 'off' });
    await t.session.send({ text: suggestions()[2] ?? '' });
    expect(await t.project.notes.list()).toEqual([]);
  });

  it('leaves everything alone after a no', async () => {
    const t = await setUp({ answer: () => 'no' });
    expect(await t.session.send({ text: suggestions()[0] ?? '' })).toEqual({ reason: 'done' });
    expect(await everything(t)).toEqual(kettle);
  });
});

describe('again and again', () => {
  it('does nothing the second time, and does it once more after going back', async () => {
    const t = await setUp();
    const [start] = (await t.project.history.list({})).moments.slice(-1);
    for (const text of suggestions()) await t.session.send({ text });
    const done = await everything(t);
    const notes = (await t.project.notes.list()).length;
    const writes = t.tools().filter((i) => i.kind === 'edit').length;
    for (const text of suggestions()) await t.session.send({ text });
    expect(await everything(t)).toEqual(done);
    expect(t.tools().filter((i) => i.kind === 'edit')).toHaveLength(writes);
    expect(t.words()).toContain('already in your project');

    const plan = await t.project.history.planGoBack({
      momentId: start?.id ?? '',
      side: 'after',
      scope: { kind: 'project' },
    });
    await t.project.history.goBack(plan.id);
    expect(await everything(t)).toEqual(kettle);
    for (const text of suggestions()) await t.session.send({ text });
    expect(await everything(t)).toEqual(done);
    expect((await t.project.notes.list()).length).toBe(notes);
  });

  it('can be stopped anywhere, always leaves working code, and picks up where it was', async () => {
    const whole = await setUp({ answer: choose(0) });
    await whole.session.send({ text: suggestions()[0] ?? '' });
    const finished = await everything(whole);
    const moments = whole.focus.length;
    // A stop at eight places spread over the whole performance.
    for (let part = 0; part < 8; part++) {
      const stopAt = Math.floor((moments * part) / 8) + 1;
      const t = await setUp({ answer: choose(0) });
      const { focus } = t.context;
      let count = 0;
      t.context.focus = (f) => {
        focus(f);
        if (++count === stopAt) void t.session.stop();
      };
      expect(await t.session.send({ text: suggestions()[0] ?? '' })).toEqual({ reason: 'stopped' });
      expect(t.tools().every((i) => i.status !== 'running')).toBe(true);
      expect(t.items().every((i) => i.type !== 'agent' || !i.streaming)).toBe(true);
      expect(problems(await everything(t))).toEqual([]);
      t.context.focus = focus;
      expect(await t.session.send({ text: suggestions()[0] ?? '' })).toEqual({ reason: 'done' });
      expect(await everything(t)).toEqual(finished);
    }
  }, 60_000);

  it('stops while it waits for an answer', async () => {
    const t = await setUp({ answer: () => new Promise<string>(() => {}) });
    const turn = t.session.send({ text: suggestions()[0] ?? '' });
    await expect.poll(() => t.asks.length).toBe(1);
    await t.session.stop();
    expect(await turn).toEqual({ reason: 'stopped' });
  });
});

describe('when the person changed things', () => {
  const change = (file: string, from: string, to: string) => {
    expect(kettle[file]).toContain(from);
    return { ...kettle, [file]: (kettle[file] ?? '').replace(from, to) };
  };

  it('works around their own code and keeps it', async () => {
    const files = change('src/App.tsx', '<h1>Kettle</h1>', '<h1>My kettle</h1>\n      <p>Hello</p>');
    const t = await setUp({ files });
    for (const text of suggestions()) await t.session.send({ text });
    const app = await t.read('src/App.tsx');
    expect(app).toContain('<h1>My kettle</h1>\n      <p>Hello</p>');
    expect(app).toContain('<CupPicker');
    expect(problems(await everything(t))).toEqual([]);
  });

  it('touches nothing when it cannot find its place, and says which file', async () => {
    const files = change('src/App.tsx', '<TimerDial timer={timer} tea={tea} />', '<p>gone</p>');
    const t = await setUp({ files });
    await t.session.send({ text: suggestions()[0] ?? '' });
    expect(await everything(t)).toEqual(files);
    expect(t.words()).toContain('You changed App.tsx');
    expect(t.asks).toEqual([]);
  });

  it('keeps what they type in the same file while it is typing', async () => {
    const t = await setUp();
    const { focus } = t.context;
    let changed = false;
    t.context.focus = (f) => {
      focus(f);
      if (changed || f?.path !== 'src/App.tsx' || !f.draft?.includes('pourAgain')) return;
      changed = true;
      const mine = (kettle['src/App.tsx'] ?? '').replace('<h1>Kettle</h1>', '<h1>Mine</h1>');
      void t.folder.write('src/App.tsx', new TextEncoder().encode(mine));
    };
    await t.session.send({ text: suggestions()[0] ?? '' });
    const app = await t.read('src/App.tsx');
    expect(app).toContain('<h1>Mine</h1>');
    expect(app).toContain('function pourAgain()');
  });

  it('keeps Windows line ends', async () => {
    const files = Object.fromEntries(
      Object.entries(kettle).map(([p, text]) => [p, text.replaceAll('\n', '\r\n')]),
    );
    const t = await setUp({ files });
    for (const text of suggestions()) await t.session.send({ text });
    expect((await t.read('src/App.tsx'))?.replaceAll('\r\n', '')).not.toContain('\n');
  });
});

describe('what it understands', () => {
  it('takes its own suggestions and words that point to one', () => {
    for (const script of scripts) expect(pickScript(script.suggestion)).toBe(script);
    expect(pickScript('can you add another cup please')?.id).toBe('second-cup');
    expect(pickScript('I want a favorite')?.id).toBe('favorite');
    expect(pickScript('the timer rings twice')?.id).toBe('rings-twice');
    expect(pickScript('write me a poem')).toBeNull();
    expect(pickScript('')).toBeNull();
  });
  it('does its own part of a swarm, not the part of somebody else', async () => {
    const [cup, favorite, twice] = suggestions().map((brief) => ({ agentId: 'a', brief, area: ['src'] }));
    if (!cup || !favorite || !twice) throw new Error('no parts');
    const swarm = { goal: 'A second cup', workspace: 'shared', members: [cup, favorite, twice] } as Swarm;
    for (const member of swarm.members) {
      const told = memberBrief(swarm, member, () => 'Practice agent');
      expect(ownPart(told)).toBe(member.brief);
      const t = await setUp({ answer: choose(0) });
      await t.session.send({ text: told });
      const { opening } = pickScript(member.brief) ?? { opening: 'nothing' };
      expect(t.words()).toContain(opening);
    }
  });
  it('looks whether its part is still there when somebody changed the same function', async () => {
    const t = await setUp();
    await t.session.send({ text: suggestions()[0] ?? '' });
    const news = overlapMessage([{ path: 'src/App.tsx', name: 'App', who: ['Codex'] }]);
    const before = await everything(t);
    expect(await t.session.send({ text: news })).toEqual({ reason: 'done' });
    expect(t.words()).toContain('Everything I added is still there');
    expect(await everything(t)).toEqual(before);
    await t.folder.write('src/App.tsx', new TextEncoder().encode(kettle['src/App.tsx'] ?? ''));
    await t.session.send({ text: news });
    expect(t.words()).toContain('not everything I added is there anymore');
  });
  it('says plainly what it is, and that it only knows the practice project', async () => {
    const t = await setUp();
    expect(await t.session.send({ text: 'Write me a poem' })).toEqual({ reason: 'done' });
    for (const s of suggestions()) expect(t.words()).toContain(s);
    const other = await setUp({ isSample: false });
    await other.session.send({ text: suggestions()[0] ?? '' });
    expect(other.words()).toContain('only knows the practice project');
    expect(other.tools()).toEqual([]);
    expect(await everything(other)).toEqual(kettle);
  });
});

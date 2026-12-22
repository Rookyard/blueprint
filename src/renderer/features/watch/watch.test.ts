import { expect, test } from 'vitest';
import type { ChatItem } from '../../../shared';
import { craneFrame, HEIGHT, LOOP, WIDTH } from './crane';
import { apart, changedRegion, locate, locateFinished, touchedBoxes } from './locate';
import { changedMarks, frameAt, makeReplay, textAt } from './replay';
import { lastTurn, openAsk, rowsOf } from './steps';
import { readBoxes } from './testing';
import { listNames, sayDone, sayNow, sentence } from './words';

const path = 'src/steep.ts';
const file = `const FACTOR = 2;

/** How long to steep. */
export function steepSeconds(cup = 1): number {
  const base = 10 * FACTOR;
  return base + extra(cup);
}

function extra(cup: number): number {
  if (cup <= 1) return 0;
  return (cup - 1) * 20;
}
`;
const boxes = (text: string) => readBoxes(path, text);
const version = async (text: string) => ({ text, boxes: await boxes(text) });
const find = async (before: string | null, after: string, symbolId?: string) =>
  locate({
    path,
    before,
    after,
    beforeBoxes: before === null ? [] : await boxes(before),
    afterBoxes: await boxes(after),
    symbolId,
  });
const lines = (text: string, range: { start: { line: number }; end: { line: number } }) =>
  text.split('\n').slice(range.start.line - 1, range.end.line);

test('finds a new function while it is being typed in the middle of a file', async () => {
  const added =
    '/** Times for each cup. */\nexport function cupTimes(cups = 3) {\n  return [1, 2].map(steepSeconds);\n}\n\n';
  const [top = '', rest = ''] = file.split('function extra');
  for (let i = 30; i < added.length - 3; i++) {
    const draft = `${top}${added.slice(0, i)}\nfunction extra${rest}`;
    const place = await find(file, draft);
    if (i > 51) expect(place.name, `after ${i} letters`).toBe('cupTimes');
    // Half a name is never shown as a function.
    expect(['cupTimes', 'steep.ts']).toContain(place.name);
    if (place.name !== 'cupTimes') continue;
    expect(place.isNew).toBe(true);
    const shown = lines(draft, place.range);
    expect(shown[0]).toBe('/** Times for each cup. */');
    expect(shown.join('\n')).not.toContain('function extra');
  }
});

test('an open brace in a function that was there does not swallow the ones below', async () => {
  const draft = file.replace(
    'const base = 10 * FACTOR;',
    'const base = 10 * FACTOR;\n  if (cup > 4) {\n    warn(',
  );
  const place = await find(file, draft);
  expect(place.name).toBe('steepSeconds');
  expect(place.isNew).toBe(false);
  const shown = lines(draft, place.range);
  expect(shown[0]).toBe('/** How long to steep. */');
  expect(shown.at(-1)).toBe('}');
  expect(shown.join('\n')).not.toContain('function extra');
});

test('a file written again from the top follows the last line', async () => {
  const changed = file.replace('* 20', '* 30');
  const draft = changed.slice(0, changed.indexOf('* 30') + 2);
  const place = await find(file, draft);
  expect(place.name).toBe('extra');
  expect(place.range.end.line).toBe(draft.split('\n').length);
});

test('believes the agent about which function it is on, even before the name is typed', async () => {
  const place = await find(file, `${file}\n/** Tim`, `${path}#cupTimes`);
  expect(place).toMatchObject({ name: 'cupTimes', symbolId: `${path}#cupTimes`, isNew: true });
  expect(place.range.start.line).toBeGreaterThan(11);
});

test('a stylesheet shows the lines around the change', () => {
  const css = Array.from({ length: 200 }, (_, i) => `.a${i} { top: ${i}px }`).join('\n');
  const place = locate({
    path: 'a.css',
    before: css,
    after: css.replace('.a100 { top: 100px }', '.a100 { top: 1px }'),
    beforeBoxes: [],
    afterBoxes: [],
  });
  expect(place).toMatchObject({ symbolId: null, name: 'a.css' });
  expect(place.range.start.line).toBe(95);
  expect(place.range.end.line).toBe(107);
});

test('the same text has no changed region', () => {
  expect(changedRegion('a\nb', 'a\nb')).toBeNull();
  expect(changedRegion('a\nb\nc', 'a\nc')).toMatchObject({ from: 2 });
});

test('a finished edit names what it added, and nested changes only once', async () => {
  const after = file.replace('* 20', '* 30').concat('\nexport function cupTimes() {\n  return [1];\n}\n');
  expect(
    touchedBoxes(await version(file), await version(after)).map((t) => `${t.change} ${t.box.name}`),
  ).toEqual(['changed extra', 'added cupTimes']);
  const place = locateFinished({
    path,
    before: file,
    after,
    beforeBoxes: await boxes(file),
    afterBoxes: await boxes(after),
  });
  expect(place.name).toBe('cupTimes');

  const app = 'export function App() {\n  function finish() {\n    done(1);\n  }\n  return finish;\n}\n';
  const touched = touchedBoxes(await version(app), await version(app.replace('done(1)', 'done(2)')));
  expect(touched.map((t) => t.box.id)).toEqual([`${path}#App.finish`]);
  const both = app.replace('done(1)', 'done(2)').replace('return finish', 'return [finish]');
  expect(touchedBoxes(await version(app), await version(both)).map((t) => t.box.name)).toEqual([
    'App',
    'finish',
  ]);
  const fresh = touchedBoxes({ text: null, boxes: [] }, await version(app));
  expect(fresh.map((t) => t.box.id)).toEqual([`${path}#App`]);
});

test('lines typed above another one do not stick to it', () => {
  const old = 'one\n/** Each cup */\ntwo\n';
  const added = '/** Times */\nexport function cupTimes() {}\n\n';
  for (let i = 1; i < added.length; i++) {
    const draft = `one\n${added.slice(0, i)}/** Each cup */\ntwo\n`;
    const shown = apart(old, draft);
    expect(shown.split('\n').slice(-3), JSON.stringify(added.slice(0, i))).toEqual([
      '/** Each cup */',
      'two',
      '',
    ]);
    expect(shown.startsWith(`one\n${added.slice(0, i).trimEnd()}`)).toBe(true);
  }
  // Inside a line, letters stay where they are.
  expect(apart('call(a);\n', 'call(a, b);\n')).toBe('call(a, b);\n');
  expect(apart('x\n', 'x\nmore')).toBe('x\nmore');
  expect(apart(null, 'x')).toBe('x');
});

const edit = (id: string, before: string | null, after: string, extra: Partial<ChatItem> = {}): ChatItem =>
  ({
    id,
    at: '2026-12-22T06:00:00.000Z',
    type: 'tool',
    kind: 'edit',
    title: 'Edit',
    status: 'done',
    places: [{ path }],
    edits: [{ path, before, after }],
    ...extra,
  }) as ChatItem;
const at = '2026-12-22T06:00:00.000Z';

test('the last turn starts at the latest request', () => {
  const items: ChatItem[] = [
    { id: 'y1', at, type: 'you', input: { text: 'first' } },
    edit('e1', 'a', 'b'),
    { id: 't1', at, type: 'turn-end', reason: 'done' },
    { id: 'y2', at, type: 'you', input: { text: 'second' } },
    { ...edit('r1', '', ''), kind: 'read', edits: [] } as ChatItem,
    { ...edit('r2', '', ''), kind: 'read', edits: [] } as ChatItem,
    edit('e2', 'b', 'c'),
  ];
  const turn = lastTurn(items);
  expect(turn?.asked?.input.text).toBe('second');
  expect(turn?.end).toBeNull();
  expect(turn?.steps.map((s) => s.id)).toEqual(['r1:0', 'e2:0']);
  expect(lastTurn([])).toBeNull();
});

test('something the person said no to, or has yet to answer, is not a step it did', () => {
  const ask = (toolId: string, answer?: string) =>
    ({
      id: `q-${toolId}`,
      at,
      type: 'ask',
      title: 'Change it?',
      risk: 'low',
      toolId,
      options: [
        { id: 'yes', label: 'Allow', meaning: 'allow' },
        { id: 'no', label: "Don't allow", meaning: 'deny' },
      ],
      answer,
    }) as ChatItem;
  const turn = lastTurn([
    { id: 'y', at, type: 'you', input: { text: 'Go' } },
    edit('refused', 'a', 'b', { status: 'failed' }),
    ask('refused', 'no'),
    edit('allowed', 'b', 'c'),
    ask('allowed', 'yes'),
    edit('waits', 'c', 'd', { status: 'waiting' }),
    ask('waits'),
  ]);
  expect(turn?.steps.map((s) => s.id)).toEqual(['allowed:0']);
});

test('only an unanswered question of this turn is open', () => {
  const ask: ChatItem = { id: 'q', at, type: 'ask', title: 'Run it?', risk: 'low', options: [] };
  expect(openAsk([ask])?.id).toBe('q');
  expect(openAsk([{ ...ask, answer: 'yes' }])).toBeNull();
  expect(openAsk([ask, { id: 't', at, type: 'turn-end', reason: 'stopped' }])).toBeNull();
});

test('a replay starts with the old text, ends with the new and never loses the lines below', () => {
  const after = file
    .replace('const base = 10 * FACTOR;', 'const base = 12 * FACTOR;\n  const more = extra(cup);')
    .replace('* 20', '* 30');
  const turn = lastTurn([edit('e', file, after), edit('same', after, after), edit('new', null, 'hello\n')]);
  const replay = makeReplay(turn?.steps ?? []);
  expect(replay.clips.length).toBe(2);
  const clip = replay.clips[0]!;
  expect(textAt(clip, 0).text).toBe(file);
  expect(textAt(clip, 1).text).toBe(after);
  for (let p = 0; p <= 1; p += 0.01) {
    const typed = textAt(clip, p);
    const total = typed.text.split('\n').length;
    expect(typed.text.startsWith('const FACTOR = 2;')).toBe(true);
    expect(typed.text.endsWith('}\n')).toBe(true);
    expect(typed.line).toBeLessThanOrEqual(total);
    for (const mark of typed.marks) expect(mark.range.end.line).toBeLessThanOrEqual(total);
  }
  expect(frameAt(replay, 0)?.index).toBe(0);
  expect(frameAt(replay, replay.length + 500)?.index).toBe(1);
  expect(frameAt(replay, clip.length)?.index).toBe(1);
  expect(frameAt(makeReplay([]), 0)).toBeNull();
});

test('marks say whether lines are new or changed', () => {
  const after = file.replace('* 20', '* 30').concat('// end\n');
  expect(changedMarks(file, after).map((m) => [m.range.start.line, m.range.end.line, m.tone])).toEqual([
    [11, 11, 'changed'],
    [13, 13, 'added'],
  ]);
});

test('says what an agent is doing in plain words', () => {
  const now = (...[a]: Parameters<typeof sayNow>) => sentence(sayNow(a));
  expect(now({ doing: 'edit', title: 'Edit', path, name: 'cupTimes', isNew: true })).toBe(
    'Writing cupTimes in steep.ts',
  );
  expect(now({ doing: 'edit', title: 'Edit', path, name: 'steep.ts' })).toBe('Changing steep.ts');
  expect(now({ doing: 'read', title: 'Read src/App.tsx', path: 'src/App.tsx' })).toBe('Reading App.tsx');
  expect(now({ doing: 'run', title: 'Run `npm test`' })).toBe('Running npm test');
  expect(now({ doing: 'run', title: 'npm test' })).toBe('Running npm test');
  expect(now({ doing: 'search', title: 'Search for steep' })).toBe('Searching for steep');
  expect(now({ doing: 'think', title: 'Thinking' })).toBe('Thinking it through');
  expect(sentence(sayDone({ doing: 'edit', title: '', path, name: 'cupTimes', isNew: true }))).toBe(
    'Wrote cupTimes in steep.ts',
  );
});

test('reading around becomes one line, edits never do', () => {
  const read = (id: string, file: string) =>
    ({ ...edit(id, '', ''), kind: 'read', places: [{ path: file }], edits: [] }) as ChatItem;
  const items = [
    read('a', 'a.ts'),
    read('b', 'b.ts'),
    read('c', 'c.ts'),
    edit('e', 'x', 'y'),
    read('d', 'd.ts'),
  ];
  const steps = lastTurn(items)?.steps ?? [];
  const shape = (keep: string | null) => rowsOf(steps, keep).map((r) => (Array.isArray(r) ? r.length : r.id));
  expect(shape(null)).toEqual([3, 'e:0', 'd:0']);
  expect(shape('b:0')).toEqual(['a:0', 'b:0', 'c:0', 'e:0', 'd:0']);
  expect(listNames(['a', 'b', 'a'])).toBe('a and b');
  expect(listNames(['a', 'b', 'c', 'd', 'e'])).toBe('a, b and 3 more');
  expect(listNames(['a', 'b', 'c'], 1)).toBe('a and 2 more');
});

test('the crane never changes size and always finishes the box', () => {
  for (let t = 0; t < LOOP; t++) {
    for (const layer of Object.values(craneFrame(t))) {
      const rows = layer.split('\n');
      expect(rows.length).toBe(HEIGHT);
      expect(rows.every((r) => r.length === WIDTH)).toBe(true);
    }
  }
  expect(craneFrame(LOOP - 1).box).toContain('steep');
});

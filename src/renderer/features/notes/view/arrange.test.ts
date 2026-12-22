import { expect, test } from 'vitest';
import type { Note, ProjectGraph } from '../../../../shared';
import { arrange, linesOf, matches, noFilter, sayDay } from './arrange';

const graph = {
  symbols: {
    'src/b.ts#late': { range: { start: { line: 40 } } },
    'src/b.ts#early': { range: { start: { line: 4 } } },
  },
} as unknown as ProjectGraph;
let n = 0;
const note = (patch: Partial<Note>): Note => {
  n += 1;
  return {
    id: `n${n}`,
    path: 'src/b.ts',
    symbolId: null,
    symbolName: null,
    kind: 'why',
    title: `Note ${n}`,
    body: '',
    author: { kind: 'you' },
    createdAt: `2026-03-0${Math.min(9, n)}T12:00:00.000Z`,
    updatedAt: `2026-03-0${Math.min(9, n)}T12:00:00.000Z`,
    state: 'fresh',
    done: false,
    ...patch,
  };
};
const agent = (sessionId: string) =>
  ({ kind: 'agent', agentId: 'a1', sessionId, name: 'Claude Code' }) as const;
const late = note({ symbolId: 'src/b.ts#late', author: agent('s1') });
const early = note({ symbolId: 'src/b.ts#early', body: 'Rounds to five seconds.', author: agent('s2') });
const file = note({});
const gone = note({ symbolId: 'src/b.ts#gone', state: 'lost' });
const other = note({ path: 'a.ts' });
const all = [late, early, file, gone, other];

test('by file: folders in order, and inside a file from top to bottom with lost ones last', () => {
  const sections = arrange(all, 'file', graph);
  expect(sections.map((s) => s.key)).toEqual(['a.ts', 'src/b.ts']);
  expect(sections[1]?.rows.map((r) => r.symbolId)).toEqual([
    null,
    'src/b.ts#early',
    'src/b.ts#late',
    'src/b.ts#gone',
  ]);
});
test('a function with two notes has one name and one line that branches', () => {
  const second = note({ symbolId: 'src/b.ts#late' });
  const lines = linesOf(arrange([late, second, early], 'file', graph));
  expect(lines.map((l) => (l.kind === 'heading' ? 'heading' : [l.note.id, l.first, l.last]))).toEqual([
    'heading',
    [early.id, true, true],
    [second.id, true, false],
    [late.id, false, true],
  ]);
});
test('newest first, a section for each day', () => {
  const sections = arrange(all, 'newest', graph);
  expect(sections.flatMap((s) => s.rows.flatMap((r) => r.notes))).toEqual([other, gone, file, early, late]);
  expect(sections).toHaveLength(5);
});
test('all conversations with one agent are one writer', () => {
  expect(arrange(all, 'writer', graph).map((s) => [s.key, s.count])).toEqual([
    ['you', 3],
    ['agent a1', 2],
  ]);
});
test('search looks at words, names, places and writers, in any order', () => {
  const found = (text: string) =>
    all.filter((x) => matches(x, { ...noFilter, text }, x === early ? 'Claude Code' : 'Sam'));
  expect(found('seconds ROUNDS')).toEqual([early]);
  expect(found('b.ts late')).toEqual([late]);
  expect(found('claude')).toEqual([early]);
  expect(found('nothing like this')).toEqual([]);
  expect(all.filter((x) => matches(x, { ...noFilter, state: 'lost' }, ''))).toEqual([gone]);
});
test('days have friendly names', () => {
  const now = new Date(2026, 11, 22, 9);
  expect(sayDay(new Date(2026, 11, 22, 1), now)).toBe('Today');
  expect(sayDay(new Date(2026, 11, 21, 23), now)).toBe('Yesterday');
  expect(sayDay(new Date(2025, 11, 21), now)).toContain('2025');
});

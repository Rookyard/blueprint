import { describe, expect, it } from 'vitest';
import type { ChatItem, Focus } from '../../../shared';
import { sameRow, type Tool, toRows } from './row-list';
import { focusWords, lineCounts, readWords, stepWords } from './words';

const at = '2026-12-22T10:00:00.000Z';
let n = 0;
const you = (text: string): ChatItem => ({ id: `y${n++}`, at, type: 'you', input: { text } });
const said = (text: string): ChatItem => ({ id: `a${n++}`, at, type: 'agent', text, streaming: false });
const tool = (patch: Partial<Tool>): Tool => ({
  id: `t${n++}`,
  at,
  type: 'tool',
  kind: 'read',
  title: '',
  status: 'done',
  places: [],
  edits: [],
  ...patch,
});
const read = (path: string) => tool({ places: [{ path }] });
const end = (patch: object = {}): ChatItem => ({
  id: `e${n++}`,
  at,
  type: 'turn-end',
  reason: 'done',
  ...patch,
});

describe('rows', () => {
  it('names the agent once per turn', () => {
    const types = toRows([you('Hi'), said('One'), said('Two'), end(), you('More'), said('Three')]).map(
      (r) => r.type,
    );
    expect(types).toEqual(['you', 'who', 'said', 'said', 'you', 'who', 'said']);
  });
  it('folds a run of reading into one line, and leaves short ones alone', () => {
    const long = toRows([read('a'), read('b'), read('c'), tool({ kind: 'edit' }), read('d')]);
    expect(long.map((r) => r.type)).toEqual(['who', 'steps', 'step', 'step']);
    expect(toRows([read('a'), read('b')]).map((r) => r.type)).toEqual(['who', 'step', 'step']);
  });
  it('shows the end only when there is something to say', () => {
    expect(toRows([end()])).toEqual([]);
    expect(toRows([end({ momentId: 'm' })]).map((r) => r.type)).toEqual(['who', 'end']);
    expect(toRows([said('Hi'), end({ reason: 'stopped' })]).at(-1)?.type).toBe('end');
  });
  it('never says a step runs while it waits for a yes, or that it failed after a no', () => {
    const step = tool({ kind: 'run', title: 'npm test', status: 'waiting' });
    const ask = {
      id: 'q',
      at,
      type: 'ask' as const,
      title: 'Run npm test',
      toolId: step.id,
      risk: 'high' as const,
      options: [
        { id: 'y', label: 'Yes', meaning: 'allow' as const },
        { id: 'n', label: 'No', meaning: 'deny' as const },
      ],
    };
    const types = (items: ChatItem[]) => toRows(items).map((r) => r.type);
    expect(types([step, ask])).toEqual(['who', 'ask']);
    expect(
      types([
        { ...step, status: 'failed' },
        { ...ask, answer: 'n' },
      ]),
    ).toEqual(['who', 'ask']);
    expect(
      types([
        { ...step, status: 'running' },
        { ...ask, answer: 'y' },
      ]),
    ).toEqual(['who', 'step', 'ask']);
  });
  it('knows which rows did not change', () => {
    const items = [you('Hi'), read('a'), read('b'), read('c'), said('x')];
    const [before, after] = [toRows(items), toRows([...items, said('y')])];
    expect(before.every((row, i) => after[i] !== undefined && sameRow(row, after[i]))).toBe(true);
  });
});

describe('words', () => {
  it('says what a step did', () => {
    const edits = [{ path: 'src/steep.ts', before: 'a\nb\n', after: 'a\nc\nd\n' }];
    expect(stepWords(tool({ kind: 'edit', edits }))).toMatchObject({ verb: 'Changed', what: 'steep.ts' });
    expect(lineCounts(tool({ kind: 'edit', edits }))).toEqual({ plus: 2, minus: 1 });
    expect(stepWords(tool({ kind: 'run', title: 'Run `npm test`', status: 'running' }))).toEqual({
      verb: 'Running',
      what: 'npm test',
      code: true,
    });
    expect(stepWords(tool({ kind: 'edit', edits: [{ path: 'n.ts', before: null, after: '' }] })).verb).toBe(
      'Added',
    );
    expect(stepWords(tool({ kind: 'search', title: 'Search for "tea"' })).what).toBe('Search for "tea"');
  });
  it('counts reading', () => {
    expect(readWords([read('a'), read('b'), read('a'), tool({ kind: 'search' })])).toBe(
      'Read 2 files, searched once',
    );
    expect(readWords([tool({ kind: 'search' })])).toBe('Searched once');
  });
  it('says what is going on now', () => {
    const focus = {
      doing: 'edit',
      path: 'src/steep.ts',
      symbolId: 'src/steep.ts#cupTimes',
      title: '',
    } as Focus;
    expect(focusWords(focus, 'working')).toBe('Writing cupTimes in steep.ts');
    expect(focusWords({ ...focus, doing: 'note', title: 'Leave a note on cupTimes' }, 'working')).toBe(
      'Leaving a note on cupTimes',
    );
    expect(focusWords(undefined, 'asking')).toBe('Waiting for your answer');
  });
});

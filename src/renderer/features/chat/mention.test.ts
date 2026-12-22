import { describe, expect, it } from 'vitest';
import type { ProjectGraph, SymbolNode } from '../../../shared';
import { candidates, droppedPaths, findCandidates, insertMention, mentionAt } from './mention';

const graph = {
  symbols: {
    'src/lib/steep.ts#cupTimes': {
      id: 'src/lib/steep.ts#cupTimes',
      name: 'cupTimes',
      kind: 'function',
      path: 'src/lib/steep.ts',
    },
    'src/lib/steep.ts#Tea': {
      id: 'src/lib/steep.ts#Tea',
      name: 'Tea',
      kind: 'type',
      path: 'src/lib/steep.ts',
    },
  } as unknown as Record<string, SymbolNode>,
} as ProjectGraph;

describe('mentions', () => {
  it('starts at an "@" that begins a word', () => {
    expect(mentionAt('look at @ste', 12)).toEqual({ start: 8, query: 'ste' });
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('sam@home.org', 12)).toBeNull();
    expect(mentionAt('@steep and', 10)).toBeNull();
  });
  it('finds files and functions together', () => {
    const all = candidates(['src/lib/steep.ts', 'src/App.tsx'], graph);
    expect(findCandidates(all, 'cupt')[0]).toMatchObject({ name: 'cupTimes', kind: 'symbol' });
    expect(findCandidates(all, 'steep')[0]).toMatchObject({ name: 'steep.ts', kind: 'file' });
    expect(findCandidates(all, 'zzzz')).toEqual([]);
    expect(findCandidates(all, '', ['src/App.tsx'])[0]?.name).toBe('App.tsx');
    expect(all.some((c) => c.name === 'Tea')).toBe(false);
  });
  it('leaves a sentence that reads well', () => {
    expect(insertMention('fix @cu please', 4, 7, 'cupTimes')).toEqual({
      text: 'fix cupTimes please',
      cursor: 13,
    });
    expect(insertMention('fix @cu', 4, 7, 'cupTimes').text).toBe('fix cupTimes ');
  });
});

it('reads dropped files, brackets and commas in names included', () => {
  expect(droppedPaths('["app/[id]/page.tsx","a, b.ts"]')).toEqual(['app/[id]/page.tsx', 'a, b.ts']);
  expect(droppedPaths('src\\a.ts\nsrc/b.ts\n')).toEqual(['src/a.ts', 'src/b.ts']);
});

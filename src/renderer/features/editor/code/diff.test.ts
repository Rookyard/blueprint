import { describe, expect, it } from 'vitest';
import { pairUp, planDiff } from './diff';

const lines = (n: number, name = 'line') =>
  `${Array.from({ length: n }, (_, i) => `${name} ${i + 1}`).join('\n')}\n`;
const shape = (before: string | null, after: string | null, fold = true) =>
  planDiff(before, after, fold).rows.map((r) =>
    r.kind === 'fold'
      ? `fold ${r.count}`
      : r.kind === 'removed'
        ? `-${r.a}`
        : r.kind === 'added'
          ? `+${r.b}`
          : `${r.a}=${r.b}`,
  );

describe('planDiff', () => {
  it('shows a changed line with a little around it and folds the rest', () => {
    const before = lines(40);
    expect(shape(before, before.replace('line 20\n', 'line twenty\n'))).toEqual([
      'fold 16',
      '17=17',
      '18=18',
      '19=19',
      '-20',
      '+20',
      '21=21',
      '22=22',
      '23=23',
      'fold 17',
    ]);
  });
  it('accounts for every line on both sides', () => {
    const before = lines(60);
    const after = before
      .replace('line 5\n', '')
      .replace('line 30\n', 'new a\nnew b\nline 30\n')
      .replace('line 60\n', 'end\n');
    const { rows, plus, minus } = planDiff(before, after, false);
    expect(rows.filter((r) => 'a' in r).map((r) => (r as { a: number }).a)).toEqual(
      Array.from({ length: 60 }, (_, i) => i + 1),
    );
    expect(rows.filter((r) => 'b' in r).map((r) => (r as { b: number }).b)).toEqual(
      Array.from({ length: 61 }, (_, i) => i + 1),
    );
    expect([plus, minus]).toEqual([3, 2]);
  });
  it('folds add up to the same lines', () => {
    const before = lines(300);
    const after = before.replace('line 100\n', 'x\n').replace('line 200\n', '');
    let a = 0;
    for (const row of planDiff(before, after).rows)
      a += row.kind === 'fold' ? row.count : row.kind === 'added' ? 0 : 1;
    expect(a).toBe(300);
  });
  it('handles new, removed, empty and equal files', () => {
    expect(shape(null, 'a\nb\n')).toEqual(['+1', '+2']);
    expect(shape('a\nb', null)).toEqual(['-1', '-2']);
    expect(shape(null, '')).toEqual([]);
    expect(shape('a\n', 'a\n')).toEqual([]);
    expect(shape('', 'a\n')).toEqual(['+1']);
  });
  it('adds lines at the very end', () => {
    expect(shape('a\nb\n', 'a\nb\nc\nd\n')).toEqual(['1=1', '2=2', '+3', '+4']);
    expect(shape('a\nb', 'a\nb\nc')).toEqual(['1=1', '2=2', '+3']);
  });
  it('shows no changed lines when only the last line break differs', () => {
    expect(planDiff('a\nb', 'a\nb\n')).toMatchObject({ plus: 0, minus: 0 });
  });
  it('points at the words that changed', () => {
    const { rows } = planDiff('const total = price * count;\n', 'const total = price * amount;\n');
    expect(rows).toEqual([
      { kind: 'removed', a: 1, words: [[22, 27]] },
      { kind: 'added', b: 1, words: [[22, 28]] },
    ]);
  });
});
describe('pairUp', () => {
  it('puts removed lines beside the added ones', () => {
    const pairs = pairUp(planDiff('a\nb\nc\n', 'a\nx\ny\nc\n').rows);
    expect(pairs.map((p) => ('fold' in p ? 'fold' : [p.left?.kind ?? '', p.right?.kind ?? '']))).toEqual([
      ['same', 'same'],
      ['removed', 'added'],
      ['', 'added'],
      ['same', 'same'],
    ]);
  });
});

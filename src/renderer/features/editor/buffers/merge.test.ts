import { describe, expect, it } from 'vitest';
import { editsBetween, mergeThree, putTogether } from './merge';

const base = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n';
const apply = (text: string, edits: ReturnType<typeof editsBetween>) =>
  [...edits].reverse().reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);

describe('mergeThree', () => {
  it('keeps both when the changes are apart', () => {
    const mine = base.replace('one', 'ONE');
    const theirs = base.replace('six', 'SIX\nsix and a half');
    const merge = mergeThree(mine, base, theirs);
    expect(merge.places).toBe(0);
    expect(merge.text).toBe('ONE\ntwo\nthree\nfour\nfive\nSIX\nsix and a half\nseven\n');
  });
  it('takes the only side that changed, exactly', () => {
    expect(mergeThree(base, base, 'x').text).toBe('x');
    expect(mergeThree('x', base, base).text).toBe('x');
    expect(mergeThree('same', base, 'same').text).toBe('same');
  });
  it('sees the same change made twice as one', () => {
    const both = base.replace('three', 'THREE');
    expect(mergeThree(`${both}mine\n`, base, both).text).toBe(`${both}mine\n`);
  });
  it('asks when the same line changed in two ways', () => {
    const merge = mergeThree(base.replace('four', 'mine'), base, base.replace('four', 'theirs'));
    expect(merge.text).toBeNull();
    expect(merge.places).toBe(1);
    expect(putTogether(merge.pieces, ['mine'])).toBe(base.replace('four', 'mine'));
    expect(putTogether(merge.pieces, ['theirs'])).toBe(base.replace('four', 'theirs'));
    expect(putTogether(merge.pieces, ['both'])).toBe(base.replace('four', 'mine\ntheirs'));
  });
  it('keeps what was typed when a place has no choice yet', () => {
    const mine = base.replace('four', 'mine');
    const merge = mergeThree(mine, base, base.replace('four', 'theirs'));
    expect(putTogether(merge.pieces, [])).toBe(mine);
  });
  it('asks when one side removed what the other changed', () => {
    expect(mergeThree(base.replace('four\n', ''), base, base.replace('four', 'FOUR')).places).toBe(1);
  });
  it('keeps a missing or added last newline', () => {
    expect(mergeThree('A\nb\nc', 'a\nb\nc', 'a\nb\nc\n').text).toBe('A\nb\nc\n');
    expect(mergeThree('A\nb\nc\n', 'a\nb\nc\n', 'a\nb\nc').text).toBe('A\nb\nc');
  });
  it('survives random edits without losing a line that only one side touched', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let round = 0; round < 60; round++) {
      const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
      const mine = [...lines];
      const theirs = [...lines];
      const a = random(18);
      const b = 22 + random(18);
      mine[a] = `mine ${round}`;
      theirs.splice(b, random(3), `theirs ${round}`);
      const merged = mergeThree(mine.join('\n'), lines.join('\n'), theirs.join('\n'));
      expect(merged.text).toContain(`mine ${round}`);
      expect(merged.text).toContain(`theirs ${round}`);
    }
  });
});

describe('editsBetween', () => {
  it('turns one text into the other and leaves the rest alone', () => {
    const after = base.replace('two', 'zwei').replace('seven\n', 'seven\neight\n');
    const edits = editsBetween(base, after);
    expect(apply(base, edits)).toBe(after);
    expect(edits.every((e) => e.to - e.from < 6)).toBe(true);
  });
  it('is quick for a long file', () => {
    const long = Array.from({ length: 20_000 }, (_, i) => `const value${i} = compute(${i});`).join('\n');
    const after = long.replace('value500 ', 'renamed ').replace('compute(19000)', 'compute(1, 2)');
    const start = performance.now();
    const edits = editsBetween(long, after);
    expect(performance.now() - start).toBeLessThan(600);
    expect(apply(long, edits)).toBe(after);
  });
});

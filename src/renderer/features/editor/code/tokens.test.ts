import { describe, expect, it } from 'vitest';
import { languageOf, loadLanguage } from './languages';
import { changedSpan, dropColumns, markInside, parse, sharedIndent, toLines } from './tokens';

const code =
  "import { a } from './a';\n\n/** Adds. */\nexport function add(x: number) {\n  return x + 1;\n}\n";
const flat = (lines: ReturnType<typeof toLines>) =>
  lines.map((l) => l.map((t) => t.text).join('')).join('\n');

describe('colored lines', () => {
  it('never changes the text', async () => {
    const support = await loadLanguage('a.ts');
    expect(support).not.toBeNull();
    const lines = toLines(code, parse(code, support!).tree);
    expect(flat(lines)).toBe(code);
    expect(lines[3]?.some((t) => t.look === 'c-keyword' && t.text === 'export')).toBe(true);
    expect(lines[3]?.some((t) => t.look === 'c-function' && t.text === 'add')).toBe(true);
  });
  it('cuts out exactly the lines asked for', async () => {
    const support = await loadLanguage('a.ts');
    const { tree } = parse(code, support!);
    expect(flat(toLines(code, tree, 3, 5))).toBe(code.split('\n').slice(3, 6).join('\n'));
    expect(flat(toLines(code, null, 3, 5))).toBe(code.split('\n').slice(3, 6).join('\n'));
    expect(toLines(code, tree, 50, 60)).toEqual([]);
  });
  it('gives the same colors when text grows as when it is read from nothing', async () => {
    const support = await loadLanguage('a.ts');
    let parsed = parse(code, support!);
    let text = code;
    for (const piece of ['const b', ' = `x$', '{add(2)', '}`;\n', '// done']) {
      text += piece;
      parsed = parse(text, support!, parsed);
    }
    expect(toLines(text, parsed.tree)).toEqual(toLines(text, parse(text, support!).tree));
  });
  it('knows common files by name', () => {
    expect(languageOf('src/App.tsx')?.name).toBe('TSX');
    expect(languageOf('.gitignore')?.name).toBe('Properties files');
    expect(languageOf('Dockerfile')?.name).toBe('Dockerfile');
    expect(languageOf('notes.txt')).toBeNull();
    // Mathematica and Octave have this ending too.
    expect(languageOf('Cart.m')?.name).toBe('Objective-C');
    expect(languageOf('cart.inl')?.name).toBe('C++');
  });
});
describe('small tools', () => {
  it('finds what changed from both ends', () => {
    expect(changedSpan('abcd', 'abXd')).toEqual({ fromA: 2, toA: 3, fromB: 2, toB: 3 });
    expect(changedSpan('aaa', 'aaaa')).toEqual({ fromA: 3, toA: 3, fromB: 3, toB: 4 });
    expect(changedSpan('a', 'a')).toBeNull();
  });
  it('marks across pieces and drops indentation', () => {
    const line = [
      { text: '  ', look: '' },
      { text: 'return', look: 'k' },
      { text: ' x', look: '' },
    ];
    expect(markInside(line, [[4, 9]], 'w')).toEqual([
      { text: '  ', look: '' },
      { text: 're', look: 'k' },
      { text: 'turn', look: 'k w' },
      { text: ' ', look: 'w' },
      { text: 'x', look: '' },
    ]);
    expect(dropColumns(line, 2)).toEqual(line.slice(1));
    expect(sharedIndent(['    a', '', '      b'])).toBe(4);
  });
});

import { foldable } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { foldsByDepth } from './folds';
import { loadLanguage } from './languages';

/** What is left to read when the first line is folded. */
async function folded(path: string, text: string, line = 1): Promise<string | null> {
  const support = await loadLanguage(path);
  const state = EditorState.create({ doc: text, extensions: [support ? [support] : [], foldsByDepth] });
  const at = state.doc.line(line);
  const fold = foldable(state, at.from, at.to);
  return fold && `${text.slice(0, fold.from)}...${text.slice(fold.to)}`;
}

describe('folding by how far in a line is', () => {
  it('closes a block up to its bracket', async () => {
    expect(await folded('Cart.m', '- (void)go {\n  [self a];\n\n  [self b];\n}\nint a;\n')).toBe(
      '- (void)go {...}\nint a;\n',
    );
    expect(await folded('Cart.swift', 'func go() {\n\ta()\n}\n')).toBe('func go() {...}\n');
  });
  it('keeps the last word of a block that has no brackets', async () => {
    expect(await folded('cart.rb', 'def go\n  a\nend\n')).toBe('def go...\nend\n');
  });
  it('has nothing to close where nothing is further in', async () => {
    expect(await folded('Cart.m', '\n\n[self a];\n', 1)).toBeNull();
    expect(await folded('Cart.m', '[self a];\n[self b];\n')).toBeNull();
  });
  it('leaves languages with a tree to their tree', async () => {
    expect(await folded('cart.cpp', 'int go() {\n  a();\n}\n')).toBe('int go() {...}\n');
    expect(await folded('cart.cpp', '// a\n  // b\n')).toBeNull();
  });
});

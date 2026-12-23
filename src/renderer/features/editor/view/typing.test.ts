// @vitest-environment happy-dom
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState, type StateCommand } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { indentation } from './indent';
import { look } from './look';
import { enterInTag, lineAbove, overTripleQuote, selectLines, starOnEnter, tabKey } from './typing';

/** `|` is the cursor, and `[` with `]` hold a selection. */
function typed(run: StateCommand, text: string, indent = { tabs: false, size: 2 }): string | null {
  const from = text.search(/[|[]/);
  const doc = text.replace(/[|[\]]/g, '');
  const to = text.includes(']') ? text.indexOf(']') - 1 : from;
  let state = EditorState.create({
    doc,
    selection: { anchor: from, head: to },
    extensions: [javascript({ jsx: true }), indentation(indent)],
  });
  ensureSyntaxTree(state, doc.length, 5000);
  if (!run({ state, dispatch: (tr) => (state = tr.state) })) return null;
  const { main } = state.selection;
  const out = state.doc.toString();
  if (main.empty) return `${out.slice(0, main.head)}|${out.slice(main.head)}`;
  return `${out.slice(0, main.from)}[${out.slice(main.from, main.to)}]${out.slice(main.to)}`;
}

describe('Tab', () => {
  it('steps on from the cursor and leaves the words before it where they are', () => {
    expect(typed(tabKey, 'const a = 1; |')).toBe('const a = 1;  |');
    expect(typed(tabKey, 'abc|', { tabs: false, size: 4 })).toBe('abc |');
    expect(typed(tabKey, 'abc|', { tabs: true, size: 4 })).toBe('abc\t|');
  });
  it('goes all the way in on an empty line', () => {
    expect(typed(tabKey, 'function a() {\n  if (b) {\n|\n  }\n}')).toBe(
      'function a() {\n  if (b) {\n    |\n  }\n}',
    );
  });
  it('moves selected lines in', () => {
    expect(typed(tabKey, '[a\nb]')).toBe('  [a\n  b]');
  });
});

describe('Enter in a comment', () => {
  it('goes on with a star, and ends a comment that was still open', () => {
    expect(typed(starOnEnter, '/** Says hi|\nfunction hi() {}')).toBe(
      '/** Says hi\n * |\n */\nfunction hi() {}',
    );
    expect(typed(starOnEnter, '  /**|')).toBe('  /**\n   * |\n   */');
    expect(typed(starOnEnter, '/**| */')).toBe('/**\n * |\n */');
    expect(typed(starOnEnter, '/**\n * one|\n */')).toBe('/**\n * one\n * |\n */');
  });
  it('leaves everything else to the usual Enter', () => {
    expect(typed(starOnEnter, 'const a = 2\n  * 3|')).toBeNull();
    expect(typed(starOnEnter, '/** done */|')).toBeNull();
    expect(typed(starOnEnter, '/**\n * done\n */|')).toBeNull();
    expect(typed(starOnEnter, '// one|')).toBeNull();
  });
});

describe('Enter between tags', () => {
  it('opens a line for the cursor and leaves the end of the tag below it', () => {
    expect(typed(enterInTag, '  <div className="a">|</div>')).toBe('  <div className="a">\n    |\n  </div>');
    expect(typed(enterInTag, '<>|</>')).toBe('<>\n  |\n</>');
  });
  it('has nothing to do with other brackets', () => {
    expect(typed(enterInTag, 'a > b|</p>')).toBeNull();
    expect(typed(enterInTag, '<b>|</i>')).toBeNull();
    expect(typed(enterInTag, '<br />|')).toBeNull();
  });
});

describe('three quotes', () => {
  const over = (text: string) => {
    const pos = text.indexOf('|');
    const state = EditorState.create({ doc: text.replace('|', ''), extensions: [python()] });
    ensureSyntaxTree(state, state.doc.length, 5000);
    return overTripleQuote(state, pos, '"');
  };
  it('are typed over at the end of a text, one by one', () => {
    expect(over('"""doc|"""')).toBe(true);
    expect(over('"""doc"|""')).toBe(true);
    expect(over('"""doc""|"')).toBe(true);
    expect(over('"""|"""')).toBe(true);
  });
  it('are left alone where they begin, and so are single ones', () => {
    expect(over('|"""doc"""')).toBe(false);
    expect(over('a = "|"')).toBe(false);
    expect(over('"""doc"""|')).toBe(false);
  });
});

describe('whole lines', () => {
  it('takes one more line each time', () => {
    expect(typed(selectLines, 'a|b\nc\nd')).toBe('[ab\n]c\nd');
    expect(typed(selectLines, '[ab\n]c\nd')).toBe('[ab\nc\n]d');
    expect(typed(selectLines, '[ab\nc\n]d')).toBe('[ab\nc\nd]');
  });
  it('opens a line above, as deep as this one', () => {
    expect(typed(lineAbove, 'a\n  b|c')).toBe('a\n  |\n  bc');
  });
});

describe('lines with a color of their own', () => {
  it('keep it under the selection, which is drawn behind the lines', () => {
    const view = new EditorView({ state: EditorState.create({ extensions: [look] }), parent: document.body });
    const rules = [
      ...document.querySelectorAll('style'),
      ...((document as { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets ?? []),
    ]
      .map((sheet) =>
        sheet instanceof CSSStyleSheet
          ? [...sheet.cssRules].map((r) => r.cssText).join('\n')
          : sheet.textContent,
      )
      .join('\n');
    for (const name of ['cm-theirs::before', 'cm-revealed::after']) {
      const rule = rules.slice(rules.indexOf(name)).split('}')[0];
      expect(rule, name).toMatch(/z-index: -9/);
    }
    view.destroy();
  });
});

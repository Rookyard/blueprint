// @vitest-environment happy-dom
import { EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import type { SymbolNode } from '../../../../shared';
import { changedByOther } from '../buffers';
import { editsBetween } from '../buffers/merge';
import { agent } from '../testing/fake-api';
import { changesField, markedLines } from './changes';
import { keysFor, toEditorKey } from './commands';
import { toCompletion } from './complete';
import { columnsIn, detectIndent, guidesFor } from './indent';
import { lensSpot } from './margins';
import { offsetOf, positionOf } from './position';
import { selecting } from './setup';
import { stuckAt } from './sticky';
import { around, place, setSymbols, symbolsField } from './symbols';

const node = (name: string, first: number, last: number, extra: Partial<SymbolNode> = {}): SymbolNode => ({
  id: `a.ts#${name}`,
  name,
  kind: 'function',
  path: 'a.ts',
  range: { start: { line: first, column: 0 }, end: { line: last, column: 1 } },
  nameRange: { start: { line: first, column: 9 }, end: { line: first, column: 9 + name.length } },
  params: [],
  signature: name,
  exported: false,
  async: false,
  lines: last - first + 1,
  bodyHash: '',
  ...extra,
});

describe('places', () => {
  const doc = Text.of(['ab', '', 'cde']);
  it('go there and back', () => {
    for (let i = 0; i <= doc.length; i++) expect(offsetOf(doc, positionOf(doc, i))).toBe(i);
  });
  it('outside the text end up at its edges', () => {
    expect(offsetOf(doc, { line: 99, column: 4 })).toBe(doc.length);
    expect(offsetOf(doc, { line: 1, column: 99 })).toBe(2);
    expect(offsetOf(doc, { line: 0, column: 0 })).toBe(0);
  });
});

describe('indentation', () => {
  const read = (...lines: string[]) => detectIndent(Text.of(lines), 2);
  it('is read from the file', () => {
    expect(read('a {', '    b {', '        c', '    }', '}')).toEqual({ tabs: false, size: 4 });
    expect(read('a {', '\tb', '}')).toEqual({ tabs: true, size: 2 });
    expect(read('/**', ' * x', ' */', 'a {', '  b', '}')).toEqual({ tabs: false, size: 2 });
    expect(read('a', 'b')).toEqual({ tabs: false, size: 2 });
  });
  it('draws one line per level, through blank lines', () => {
    expect(columnsIn('\t  x', 4)).toBe(6);
    expect(columnsIn('   ', 4)).toBeNull();
    const guides = guidesFor([0, 2, 4, null, 4, 2, 0], 2);
    expect(guides).toContainEqual({ level: 0, from: 1, to: 5 });
    expect(guides).toContainEqual({ level: 1, from: 2, to: 4 });
    expect(guides).toHaveLength(2);
  });
});

describe('functions in the text', () => {
  const text = [
    'const x = 1;',
    '',
    '/** Says hi. */',
    'function outer() {',
    '  function inner() {',
    '    x;',
    '    x;',
    '  }',
    '}',
  ];
  const state = () => {
    const s = EditorState.create({ doc: text.join('\n'), extensions: symbolsField });
    const nodes = [node('outer', 4, 9), node('inner', 5, 8, { parentId: 'a.ts#outer' })];
    return s.update({ effects: setSymbols.of(nodes) }).state;
  };
  it('move along with typing above them', () => {
    const next = state().update({ changes: { from: 0, insert: '// new\n' } }).state;
    const inner = next.doc.line(7).from;
    expect(around(next, inner).map((p) => p.node.name)).toEqual(['outer', 'inner']);
  });
  it('get their line in the blank space above their comment, or beside their name', () => {
    const s = state();
    const [outer, inner] = place(s.doc, [node('outer', 4, 9), node('inner', 5, 8)]);
    expect(lensSpot(s, outer!)).toEqual({ at: s.doc.line(2).to, beside: false });
    expect(lensSpot(s, inner!)).toEqual({ at: s.doc.line(5).to, beside: true });
  });
  it('stay on top while their middle is in view', () => {
    const s = state();
    expect(stuckAt(s, s.doc.line(6).from).map((p) => p.node.name)).toEqual(['outer', 'inner']);
    expect(stuckAt(s, s.doc.line(4).from)).toEqual([]);
  });
});

describe('marks for what an agent changed', () => {
  const lines = (before: string, after: string) => {
    const state = EditorState.create({ doc: before, extensions: changesField });
    const edits = editsBetween(before, after);
    const next = state.update({
      changes: edits,
      effects: changedByOther.of({ actor: agent, at: 1, edits }),
    }).state;
    expect(next.doc.toString()).toBe(after);
    return [...markedLines(next)].map(([n, m]) => (m.removed ? `-${n}` : n)).sort();
  };
  it('cover exactly the lines that changed', () => {
    expect(lines('a\nb\nc\n', 'a\nB\nc\n')).toEqual([2]);
    expect(lines('a\nb\n', 'a\nb\nnew one\nnew two\n')).toEqual([3, 4]);
    expect(lines('a\nb', 'a\nb\nnew one')).toEqual([3]);
  });
  it('show where lines went away', () => {
    expect(lines('a\nb\nc\nd\n', 'a\nd\n')).toHaveLength(1);
    expect(lines('a\nb\nc\nd\n', 'a\nd\n')[0]).toMatch(/^-/);
  });
});

describe('keys and suggestions', () => {
  it('follow the person’s own shortcuts', () => {
    expect(toEditorKey('Ctrl+Shift+K')).toBe('Mod-Shift-k');
    expect(toEditorKey('Alt+Up')).toBe('Alt-ArrowUp');
    const keys = keysFor({} as never, { 'editor.save': 'Ctrl+Alt+Q', 'editor.find': null }).map((k) => k.key);
    expect(keys).toContain('Mod-Alt-q');
    expect(keys).not.toContain('Mod-s');
    expect(keys).not.toContain('Mod-f');
  });
  it('keep the helpers’ words', () => {
    expect(toCompletion({ label: 'steep', kind: 'method', insert: 'steep()', sort: '11' })).toMatchObject({
      label: 'steep',
      type: 'method',
      apply: 'steep()',
      sortText: '11',
    });
  });
});

describe('the line of the cursor', () => {
  it('steps back while something is selected, because its color would cover that', () => {
    const view = new EditorView({
      state: EditorState.create({ doc: 'one\ntwo\nthree', extensions: [selecting] }),
      parent: document.body,
    });
    expect(view.dom.classList.contains('cm-selecting')).toBe(false);
    // Everything, with the cursor on the first line, as after selecting upwards.
    view.dispatch({ selection: { anchor: view.state.doc.length, head: 0 } });
    expect(view.dom.classList.contains('cm-selecting')).toBe(true);
    view.dispatch({ selection: { anchor: 0 } });
    expect(view.dom.classList.contains('cm-selecting')).toBe(false);
    view.destroy();
  });
});

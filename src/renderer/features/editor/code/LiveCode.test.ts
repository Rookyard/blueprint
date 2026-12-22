// @vitest-environment happy-dom
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { onlyPart, partField, showPart } from './LiveCode';

const doc = 'one\ntwo\nthree\nfour\nfive';
const part = () => {
  const state = EditorState.create({ doc, extensions: onlyPart });
  return state.update({
    effects: showPart(state.doc, { start: { line: 2, column: 0 }, end: { line: 3, column: 5 } }),
  }).state;
};
const shown = (state: EditorState) => {
  const p = state.field(partField);
  return p && state.sliceDoc(p.from, p.to);
};

describe('changing only some lines of a file', () => {
  it('grows with what is typed at both ends', () => {
    let state = part();
    expect(shown(state)).toBe('two\nthree');
    state = state.update({ changes: { from: 4, insert: 'a\n' } }).state;
    state = state.update({ changes: { from: state.doc.line(4).to, insert: '\nb' } }).state;
    expect(shown(state)).toBe('a\ntwo\nthree\nb');
    expect(state.doc.toString()).toBe('one\na\ntwo\nthree\nb\nfour\nfive');
  });
  it('never touches the lines that are out of sight', () => {
    const state = part();
    expect(state.update({ changes: { from: 0, to: doc.length } }).state.doc.toString()).toBe(doc);
    expect(state.update({ changes: { from: 3, to: 5 } }).state.doc.toString()).toBe(doc);
  });
  it('keeps the selection inside', () => {
    const { selection } = part().update({ selection: { anchor: 0, head: doc.length } }).state;
    expect([selection.main.from, selection.main.to]).toEqual([4, 13]);
  });
  it('lets the rest of the file change from elsewhere', () => {
    const state = part().update({ changes: { from: 0, insert: 'zero\n' }, filter: false }).state;
    expect(shown(state)).toBe('two\nthree');
  });
});

// @vitest-environment happy-dom
import { acceptCompletion, completionStatus, startCompletion } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { completions } from './complete';
import {
  emptyFind,
  finding,
  hasFind,
  replaceNext,
  selectAllLike,
  showFirst,
  startFinding,
  wantedText,
} from './find';

let view: EditorView;
const open = (doc: string, anchor = 0, head = anchor) => {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      extensions: [finding, completions, EditorState.allowMultipleSelections.of(true)],
    }),
  });
  return view;
};
const picked = () => view.state.selection.ranges.map((r) => r.from);
afterEach(() => view.destroy());

describe('selecting every one like this', () => {
  it('works from the cursor, taking whole words', () => {
    selectAllLike(open('tea teapot tea', 1));
    expect(picked()).toEqual([0, 11]);
  });
  it('works from a selection, and when some are selected already', () => {
    selectAllLike(open('tea teapot tea', 0, 3));
    expect(picked()).toEqual([0, 4, 11]);
    selectAllLike(view);
    expect(picked()).toEqual([0, 4, 11]);
  });
  it('says when there are too many, and still selects', () => {
    expect(selectAllLike(open('tea\n'.repeat(6000), 0, 3))).toBe(true);
    expect(picked()).toHaveLength(5000);
  });
});

describe('looking for something', () => {
  it('takes the selection by its letters, also while patterns are on', () => {
    const { state } = open('a.b(c)', 0, 6);
    expect(wantedText(state, { regexp: false })).toBe('a.b(c)');
    expect(wantedText(state, { regexp: true })).toBe('a\\.b\\(c\\)');
  });
  it('replaces with the parts a pattern found', () => {
    const find = { ...emptyFind, text: '(\\w)pot', replace: '$1-pot\\n', regexp: true };
    startFinding(open('teapot tea'), find);
    showFirst(view, find, 0);
    replaceNext(view);
    expect(view.state.doc.toString()).toBe('tea-pot\n tea');
  });
  it('knows when nothing was looked for yet', () => {
    expect(hasFind(open('tea').state)).toBe(false);
    startFinding(view, { ...emptyFind, text: 'tea' });
    expect(hasFind(view.state)).toBe(true);
  });
});

describe('Enter while suggestions show', () => {
  const suggest = async (typed: string) => {
    open(`strongTea ${typed}`, 10 + typed.length);
    startCompletion(view);
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'), { timeout: 3000 });
  };
  const enter = () => runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
  it('takes the suggestion for half a word', async () => {
    await suggest('stro');
    await vi.waitFor(() => expect(acceptCompletion(view)).toBe(true));
    expect(view.state.doc.toString()).toBe('strongTea strongTea');
  });
  it('is a new line once the word is written out', async () => {
    await suggest('strongTe');
    view.dispatch({ changes: { from: 18, insert: 'a' }, selection: { anchor: 19 }, userEvent: 'input.type' });
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'));
    enter();
    expect(completionStatus(view.state)).toBeNull();
    expect(view.state.doc.toString()).toBe('strongTea strongTea');
  });
});

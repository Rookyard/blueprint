/** Finding and replacing. The bar itself is ours; this keeps it and the editor's search in step. */
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  SearchQuery,
  search,
  searchPanelOpen,
  setSearchQuery,
} from '@codemirror/search';
import { EditorSelection, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

export interface Find {
  text: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
}
export const emptyFind: Find = {
  text: '',
  replace: '',
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
};

/** The search lights matches up only while its own panel is open, so it gets an empty one. */
export const finding: Extension = search({
  top: true,
  createPanel: () => {
    const dom = document.createElement('div');
    dom.hidden = true;
    return { dom, top: true };
  },
  scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' }),
});

const queryFrom = (find: Find) =>
  new SearchQuery({
    search: find.text,
    replace: find.replace,
    caseSensitive: find.caseSensitive,
    wholeWord: find.wholeWord,
    regexp: find.regexp,
    literal: !find.regexp,
  });
export const isValid = (find: Find) => find.text === '' || queryFrom(find).valid;

export function startFinding(view: EditorView, find: Find) {
  if (!searchPanelOpen(view.state)) openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(queryFrom(find)) });
}
export function stopFinding(view: EditorView) {
  if (searchPanelOpen(view.state)) closeSearchPanel(view);
}
/** What to look for when the bar opens: the selection, when it's short and on one line. */
export function selectedText(state: EditorState): string | null {
  const { main } = state.selection;
  if (main.empty || main.to - main.from > 200) return null;
  const text = state.sliceDoc(main.from, main.to);
  return text.includes('\n') ? null : text;
}
/** The same, ready for the way of finding that's on: with patterns, a dot in the text means a dot. */
export function wantedText(state: EditorState, { regexp }: Pick<Find, 'regexp'>): string | null {
  const text = selectedText(state);
  return text && regexp ? text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : text;
}
/** Something was looked for in this file before, so the next match means something. */
export const hasFind = (state: EditorState): boolean => getSearchQuery(state).valid;

/** More cursors than this only make typing slow. Replacing does the same without them. */
const MOST_CURSORS = 5000;
/**
 * Selects everything like the selection, or like the word at the cursor, no matter how many of them are
 * selected already. Says whether there were too many to take them all.
 */
export function selectAllLike(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const word = main.empty ? state.wordAt(main.head) : main;
  if (!word || word.empty) return false;
  const query = new SearchQuery({
    search: state.sliceDoc(word.from, word.to),
    caseSensitive: true,
    literal: true,
    wholeWord: main.empty,
  });
  const ranges = [];
  let at = 0;
  const cursor = query.getCursor(state);
  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    if (ranges.length === MOST_CURSORS) break;
    if (step.value.from <= word.from) at = ranges.length;
    ranges.push(EditorSelection.range(step.value.from, step.value.to));
  }
  if (ranges.length > 0) {
    view.dispatch({ selection: EditorSelection.create(ranges, at), userEvent: 'select.search.matches' });
  }
  return ranges.length === MOST_CURSORS;
}
/** Selects the first match at or after where the person started. Keeps the keyboard in the bar. */
export function showFirst(view: EditorView, find: Find, from: number) {
  const query = queryFrom(find);
  if (!query.search || !query.valid) return;
  let match = query.getCursor(view.state, from).next();
  if (match.done) match = query.getCursor(view.state).next();
  if (match.done) return;
  const range = EditorSelection.range(match.value.from, match.value.to);
  view.dispatch({
    selection: { anchor: range.from, head: range.to },
    effects: EditorView.scrollIntoView(range, { y: 'center' }),
    userEvent: 'select.search',
  });
}

const MOST = 5000;
export interface Count {
  total: number;
  /** Which one is selected, from 1. 0 when none is. */
  at: number;
  more: boolean;
}
export function countMatches(state: EditorState, find: Find): Count {
  const query = queryFrom(find);
  if (!query.search || !query.valid) return { total: 0, at: 0, more: false };
  const cursor = query.getCursor(state);
  const { main } = state.selection;
  let total = 0;
  let at = 0;
  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    total++;
    if (step.value.from === main.from && step.value.to === main.to) at = total;
    if (total >= MOST) return { total, at, more: true };
  }
  return { total, at, more: false };
}
export { findNext, findPrevious, replaceAll, replaceNext };

/**
 * Folding where the colors come without a tree: Objective-C, Swift, Kotlin and others whose words are
 * only looked at one after the other. What's further in than its first line belongs to it.
 */
import { foldService, language, StreamLanguage } from '@codemirror/language';
import { countColumn, type EditorState, type Line } from '@codemirror/state';

/** More lines than this aren't looked through for every line that's on the screen. */
const MOST = 5000;

const isEmpty = (line: Line) => !/\S/.test(line.text);
const depthOf = (line: Line, state: EditorState) =>
  countColumn(/^\s*/.exec(line.text)?.[0] ?? '', state.tabSize);

export function foldByDepth(state: EditorState, from: number): { from: number; to: number } | null {
  if (!(state.facet(language) instanceof StreamLanguage)) return null;
  const first = state.doc.lineAt(from);
  if (isEmpty(first)) return null;
  const depth = depthOf(first, state);
  let last: Line | undefined;
  const end = Math.min(state.doc.lines, first.number + MOST);
  for (let number = first.number + 1; number <= end; number++) {
    const line = state.doc.line(number);
    if (isEmpty(line)) continue;
    if (depthOf(line, state) <= depth) {
      // `{ ... }` closes up to its bracket. An `end` keeps its line.
      const closes = /^\s*(?=[)\]}])/.exec(line.text);
      if (last && closes && /[([{]\s*$/.test(first.text))
        return { from: first.to, to: line.from + closes[0].length };
      break;
    }
    last = line;
  }
  return last ? { from: first.to, to: last.to } : null;
}
export const foldsByDepth = foldService.of(foldByDepth);

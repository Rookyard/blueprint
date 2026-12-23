/** Small habits of the hand that the editor's own commands leave out. */
import { indentMore } from '@codemirror/commands';
import { getIndentation, getIndentUnit, indentUnit, syntaxTree } from '@codemirror/language';
import {
  type ChangeSpec,
  countColumn,
  EditorSelection,
  type EditorState,
  type StateCommand,
} from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';

/** Moves selected lines in. With only a cursor it steps to the next stop, right where the cursor is. */
export const tabKey: StateCommand = (target) => {
  const { state, dispatch } = target;
  if (state.readOnly || state.selection.ranges.some((r) => !r.empty)) return indentMore(target);
  const unit = getIndentUnit(state);
  const tabs = state.facet(indentUnit).startsWith('\t');
  dispatch(
    state.update(
      state.changeByRange(({ head }) => {
        const line = state.doc.lineAt(head);
        const column = countColumn(line.text.slice(0, head - line.from), state.tabSize);
        // On an empty line, all the way to where the code around it stands.
        const depth = line.text.trim() === '' ? (getIndentation(state, line.from) ?? 0) : 0;
        const wanted = depth > column ? depth - column : unit - (column % unit);
        const insert = tabs ? '\t'.repeat(Math.max(1, Math.round(wanted / unit))) : ' '.repeat(wanted);
        return { changes: { from: head, insert }, range: EditorSelection.cursor(head + insert.length) };
      }),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
};

/** The block comment around a place, like the one above a function. */
function commentAt(state: EditorState, pos: number): { from: number; to: number } | null {
  for (let node = syntaxTree(state).resolveInner(pos, -1); ; ) {
    if (/comment/i.test(node.name)) return state.sliceDoc(node.from, node.from + 2) === '/*' ? node : null;
    if (!node.parent) return null;
    node = node.parent;
  }
}
/** Enter inside a comment with a star before each line carries on with a star, and closes an open one. */
export const starOnEnter: StateCommand = ({ state, dispatch }) => {
  const { ranges, main } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty) return false;
  const { head } = main;
  const line = state.doc.lineAt(head);
  const before = line.text.slice(0, head - line.from);
  const [, space = '', mark] = /^(\s*)(\/\*\*|\*(?!\/))/.exec(before) ?? [];
  if (!mark || before.indexOf('*/', space.length) !== -1) return false;
  const comment = commentAt(state, head);
  if (!comment) return false;
  const text = state.sliceDoc(comment.from, comment.to);
  // An open one swallows what comes after it, until the next comment ends.
  const open = !text.endsWith('*/') || text.length < 5 || text.indexOf('/*', 2) !== -1;
  const lead = mark === '*' ? space : `${space} `;
  const rest = line.text.slice(before.length);
  const insert = `\n${lead}* `;
  const changes: ChangeSpec[] = [{ from: head, to: head + (rest.length - rest.trimStart().length), insert }];
  if (rest.trimStart().startsWith('*/')) {
    changes.push({ from: head + (rest.length - rest.trimStart().length), insert: `\n${lead}` });
  } else if (open && mark !== '*') changes.push({ from: line.to, insert: `\n${lead}*/` });
  dispatch(
    state.update({
      changes,
      selection: { anchor: head + insert.length },
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};

/** Enter between a tag and its end gives the cursor a line of its own, also where tags are part of the code. */
export const enterInTag: StateCommand = ({ state, dispatch }) => {
  const { ranges, main } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty) return false;
  const { head } = main;
  const line = state.doc.lineAt(head);
  const [, opened] = /<([\w.:-]*)(?:\s[^<]*)?>$/.exec(line.text.slice(0, head - line.from)) ?? [];
  const [, closed] = /^<\/([\w.:-]*)>/.exec(line.text.slice(head - line.from)) ?? [];
  if (opened === undefined || opened !== closed) return false;
  const space = /^\s*/.exec(line.text)?.[0] ?? '';
  const inner = `\n${space}${state.facet(indentUnit)}`;
  dispatch(
    state.update({
      changes: { from: head, insert: `${inner}\n${space}` },
      selection: { anchor: head + inner.length },
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};

/**
 * Three quotes that end a text are typed over one by one. The library jumps over all three with the first,
 * so that the other two would stay behind the text.
 */
export function overTripleQuote(state: EditorState, pos: number, typed: string): boolean {
  if (typed !== '"' && typed !== "'") return false;
  const before = new RegExp(`${typed}*$`).exec(state.sliceDoc(Math.max(0, pos - 6), pos))?.[0].length ?? 0;
  const after = new RegExp(`^${typed}*`).exec(state.sliceDoc(pos, pos + 6))?.[0].length ?? 0;
  if (after === 0 || after > 3) return false;
  // Three on each side of nothing: both the beginning and the end of an empty text.
  if (before + after === 6) return true;
  // At the front of a text these three open it, and there's nothing to type over.
  return before + after === 3 && /string/i.test(syntaxTree(state).resolveInner(pos, -1).name);
}
export const quotes = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to || view.state.readOnly || view.state.selection.ranges.length > 1) return false;
  if (!overTripleQuote(view.state, from, text)) return false;
  view.dispatch({ selection: { anchor: from + 1 }, scrollIntoView: true, userEvent: 'input.type' });
  return true;
});

/** Whole lines, and one more each time. */
export const selectLines: StateCommand = ({ state, dispatch }) => {
  const { doc, selection } = state;
  const ranges = selection.ranges.map((range) =>
    EditorSelection.range(doc.lineAt(range.from).from, Math.min(doc.length, doc.lineAt(range.to).to + 1)),
  );
  dispatch(
    state.update({ selection: EditorSelection.create(ranges, selection.mainIndex), userEvent: 'select' }),
  );
  return true;
};

export const lineAbove: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  dispatch(
    state.update(
      state.changeByRange(({ head }) => {
        const line = state.doc.lineAt(head);
        const indent = /^\s*/.exec(line.text)?.[0] ?? '';
        return {
          changes: { from: line.from, insert: `${indent}\n` },
          range: EditorSelection.cursor(line.from + indent.length),
        };
      }),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
};

/** A press on a line number selects the line, and pulling selects more of them. Shift goes on from before. */
export const numbers = lineNumbers({
  domEventHandlers: {
    mousedown(view, block, event) {
      const press = event as MouseEvent;
      if (press.button !== 0) return false;
      press.preventDefault();
      view.focus();
      const { main } = view.state.selection;
      const first = press.shiftKey ? view.lineBlockAt(main.anchor) : block;
      const start = { from: first.from, to: first.to };
      const reach = (y: number) => {
        const { length } = view.state.doc;
        if (start.to > length) return;
        const here = view.lineBlockAtHeight(y - view.documentTop);
        const up = here.from < start.from;
        const anchor = up ? Math.min(length, start.to + 1) : start.from;
        const head = up ? here.from : Math.min(length, here.to + 1);
        const now = view.state.selection;
        if (now.ranges.length === 1 && now.main.anchor === anchor && now.main.head === head) return;
        view.dispatch({
          selection: { anchor, head },
          // The line itself, not the start of the one after it.
          effects: EditorView.scrollIntoView(here.from, { y: 'nearest', x: 'start' }),
          userEvent: 'select.pointer',
        });
      };
      reach(press.clientY);
      let y = press.clientY;
      const move = (e: MouseEvent) => {
        y = e.clientY;
        reach(y);
      };
      // Held outside the text, it goes on by itself.
      const timer = setInterval(() => {
        const box = view.scrollDOM.getBoundingClientRect();
        if (y < box.top || y > box.bottom) reach(y);
      }, 60);
      const stop = () => {
        clearInterval(timer);
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', stop);
        window.removeEventListener('blur', stop);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', stop);
      window.addEventListener('blur', stop);
      return true;
    },
  },
});

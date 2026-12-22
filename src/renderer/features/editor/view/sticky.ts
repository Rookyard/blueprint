/** While scrolling through a long function, its first line stays in view at the top. */
import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { highlightTree } from '@lezer/highlight';
import { codeHighlighter } from '../code/highlight';
import { reveal } from './jump';
import { positionOf } from './position';
import { isShown, type Placed, symbolsField, symbolsIn } from './symbols';

const MOST = 2;

/**
 * The functions whose beginning is above a position and that go on for a while below it. From the outside
 * in, at most two: the outermost and the innermost say the most.
 */
export function stuckAt(state: EditorState, position: number): Placed[] {
  const line = state.doc.lineAt(position).number;
  const inside = symbolsIn(state).filter((p) => {
    // Asked on every step of a scroll, so first what's quick to answer: a long file has thousands of these.
    if (p.from >= position || p.to <= position || !isShown(p)) return false;
    return state.doc.lineAt(p.nameFrom).number < line && state.doc.lineAt(p.to).number > line + 1;
  });
  if (inside.length <= MOST) return inside;
  return [inside[0]!, inside.at(-1)!];
}

function draw(state: EditorState, placed: Placed): HTMLElement {
  const line = state.doc.lineAt(placed.nameFrom);
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'cm-stuckRow';
  row.tabIndex = -1;
  row.title = `Go to the start of ${placed.node.name}`;
  const number = document.createElement('span');
  number.className = 'cm-stuckNumber';
  number.textContent = String(line.number);
  const text = document.createElement('span');
  text.className = 'cm-stuckText';
  let at = line.from;
  const plain = (to: number) => {
    if (to > at) text.append(state.sliceDoc(at, to));
    at = to;
  };
  highlightTree(
    syntaxTree(state),
    codeHighlighter,
    (from, to, look) => {
      plain(Math.max(at, from));
      const piece = document.createElement('span');
      piece.className = look;
      piece.textContent = state.sliceDoc(at, Math.min(to, line.to));
      text.append(piece);
      at = Math.min(to, line.to);
    },
    line.from,
    line.to,
  );
  plain(line.to);
  row.append(number, text);
  return row;
}

const plugin = ViewPlugin.fromClass(
  class {
    private box = document.createElement('div');
    private now = '';
    private onScroll = () => this.plan();

    constructor(private view: EditorView) {
      this.box.className = 'cm-stuck';
      // It repeats what's in the text, so a screen reader doesn't need it.
      this.box.setAttribute('aria-hidden', 'true');
      this.box.hidden = true;
      view.dom.append(this.box);
      view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
      this.plan();
    }
    update(update: ViewUpdate) {
      const symbols =
        update.startState.field(symbolsField, false) !== update.state.field(symbolsField, false);
      if (symbols || update.docChanged || update.geometryChanged || update.viewportChanged) this.plan();
    }
    private plan() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const { scrollTop, scrollLeft } = view.scrollDOM;
          const height = view.defaultLineHeight;
          const top = view.lineBlockAtHeight(scrollTop + 1);
          // Rows cover the lines under them, so look at the line that's still visible below.
          let list = scrollTop < 4 ? [] : stuckAt(view.state, top.from);
          if (list.length > 0) {
            const below = view.lineBlockAtHeight(scrollTop + 1 + (list.length - 1) * height);
            list = stuckAt(view.state, below.from).slice(0, MOST);
          }
          const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0;
          return { list, scrollLeft, gutters };
        },
        write: ({ list, scrollLeft, gutters }, view) => {
          this.box.style.setProperty('--gutters', `${gutters}px`);
          this.box.style.setProperty('--shift', `${-scrollLeft}px`);
          const { state } = view;
          const key = list
            .map((p) => `${state.doc.lineAt(p.nameFrom).number}${state.doc.lineAt(p.nameFrom).text}`)
            .concat(String(syntaxTree(state).length > 0))
            .join('\n');
          if (key === this.now) return;
          this.now = key;
          this.box.hidden = list.length === 0;
          this.box.replaceChildren(
            ...list.map((placed) => {
              const row = draw(state, placed);
              row.addEventListener('mousedown', (e) => e.preventDefault());
              row.addEventListener('click', () => {
                const { doc } = view.state;
                const start = positionOf(doc, placed.nameFrom);
                if (placed.nameFrom <= doc.length) reveal(view, { start, end: start }, true);
              });
              return row;
            }),
          );
        },
      });
    }
    destroy() {
      this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
      this.box.remove();
    }
  },
);

export const stickyFunctions: Extension = [
  plugin,
  // Jumping somewhere keeps clear of the rows on top.
  EditorView.scrollMargins.of((view) => ({ top: view.defaultLineHeight * 1.5 })),
  EditorView.baseTheme({
    '.cm-stuck': {
      position: 'absolute',
      zIndex: '3',
      top: '0',
      left: '0',
      right: '11px',
      overflow: 'hidden',
      borderBottom: '1px solid var(--line)',
      background: 'var(--panel)',
      fontSize: 'inherit',
      lineHeight: 'var(--code-line, 1.6)',
    },
    '.cm-stuck[hidden]': { display: 'none' },
    '.cm-stuckRow': {
      display: 'flex',
      width: '100%',
      padding: '0',
      border: '0',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      lineHeight: 'inherit',
      textAlign: 'left',
    },
    '.cm-stuckRow:hover': { background: 'var(--panel-2)' },
    '.cm-stuckNumber': {
      flex: 'none',
      width: 'var(--gutters)',
      paddingRight: '24px',
      color: 'var(--ink-3)',
      fontVariantNumeric: 'tabular-nums',
      textAlign: 'right',
    },
    '.cm-stuckText': { paddingLeft: '6px', whiteSpace: 'pre', transform: 'translateX(var(--shift))' },
  }),
];

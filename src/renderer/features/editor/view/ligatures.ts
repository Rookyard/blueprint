/**
 * Joined symbols: `=>` as one arrow, `!==` as one sign. The web version of our font comes without them, so
 * they're drawn here. The text underneath stays as it is, for the cursor, for copying and for search.
 */
import { type Extension, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

/** Lines on a grid where a letter is 60 wide and 120 high, with the text standing at 95. */
const SHAPES: Record<string, string> = {
  '=>': 'M8 50H92M8 72H92M78 34 110 61 78 88',
  '->': 'M8 61H106M80 36 110 61 80 86',
  '<=': 'M92 26 28 49 92 72M28 90H92',
  '>=': 'M28 26 92 49 28 72M28 90H92',
  '==': 'M12 50H108M12 72H108',
  '!=': 'M18 50H102M18 72H102M78 26 42 96',
  '===': 'M12 41H168M12 61H168M12 81H168',
  '!==': 'M18 41H162M18 61H162M18 81H162M108 20 72 102',
};
const picture = (text: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${text.length * 60} 120' preserveAspectRatio='none'><path d='${SHAPES[text]}' fill='none' stroke='#000' stroke-width='8.5' stroke-linecap='round' stroke-linejoin='round'/></svg>`,
  )}")`;

const marks = new Map(
  Object.keys(SHAPES).map((text) => [
    text,
    Decoration.mark({ class: 'cm-joined', attributes: { style: `--shape: ${picture(text)}` } }),
  ]),
);
// Longer runs such as `>>=` or `<=>` mean something else and stay letters.
const SYMBOLS = /(?<![=<>!+\-*/&|^%?~])(?:=>|->|<=|>=|!==|===|!=|==)(?![=<>])/g;

export function findSymbols(text: string): Array<{ at: number; text: string }> {
  return [...text.matchAll(SYMBOLS)].map((m) => ({ at: m.index, text: m[0] }));
}
function draw(view: EditorView): DecorationSet {
  const set = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (const found of findSymbols(view.state.sliceDoc(from, to))) {
      const mark = marks.get(found.text);
      if (mark) set.add(from + found.at, from + found.at + found.text.length, mark);
    }
  }
  return set.finish();
}
export const joinedSymbols: Extension = [
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = draw(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) this.decorations = draw(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
  EditorView.baseTheme({
    '.cm-joined': { position: 'relative', '-webkit-text-fill-color': 'transparent' },
    '.cm-joined::before': {
      position: 'absolute',
      inset: '0',
      background: 'currentColor',
      mask: 'var(--shape) 0 0 / 100% 100% no-repeat',
      content: '""',
      pointerEvents: 'none',
    },
  }),
];

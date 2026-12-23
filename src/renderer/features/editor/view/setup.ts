/** Puts the editor together. */
import { acceptCompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import {
  cursorMatchingBracket,
  indentLess,
  selectParentSyntax,
  selectSyntaxLeft,
  selectSyntaxRight,
  simplifySelection,
  standardKeymap,
  toggleTabFocusMode,
} from '@codemirror/commands';
import { bracketMatching, codeFolding, foldGutter, indentOnInput } from '@codemirror/language';
import { highlightSelectionMatches } from '@codemirror/search';
import { Compartment, EditorState, type Extension, Prec } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  rectangularSelection,
  scrollPastEnd,
  tooltips,
} from '@codemirror/view';
import type { Settings } from '../../../../shared';
import { foldsByDepth } from '../code/folds';
import { changeMarks, changesField } from './changes';
import { keysFor } from './commands';
import { completions } from './complete';
import { finding } from './find';
import { hoverCards } from './hover';
import { indentGuides } from './indent';
import { ctrlClick, revealField } from './jump';
import { joinedSymbols } from './ligatures';
import { look } from './look';
import { functionFacts, margins } from './margins';
import { problems } from './problems';
import { ruler } from './ruler';
import { type Session, sessionFacet } from './session';
import { stickyFunctions } from './sticky';
import { symbolReader, symbolsField } from './symbols';
import { enterInTag, numbers, quotes, starOnEnter, tabKey } from './typing';

/** Parts that can be swapped while the editor is open. */
export class Parts {
  readonly language = new Compartment();
  readonly indent = new Compartment();
  readonly settings = new Compartment();
  readonly margins = new Compartment();
  readonly keys = new Compartment();
  readonly readonly = new Compartment();
  readonly calm = new Compartment();
}

const FOLD =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="%"/></svg>';
const folding: Extension = [
  foldsByDepth,
  codeFolding({
    preparePlaceholder: (state, range) =>
      state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number,
    placeholderDOM: (_view, onclick, lines: number) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cm-foldPlaceholder';
      button.textContent = lines > 0 ? `${lines} line${lines === 1 ? '' : 's'}` : '…';
      button.title = 'Unfold';
      button.setAttribute('aria-label', `Unfold ${button.textContent}`);
      button.onclick = onclick;
      return button;
    },
  }),
  foldGutter({
    markerDOM(open) {
      const mark = document.createElement('span');
      mark.className = 'cm-foldMark';
      mark.dataset.open = String(open);
      mark.title = open ? 'Fold' : 'Unfold';
      mark.innerHTML = FOLD.replace('%', open ? 'M2 3.5 5 6.5 8 3.5' : 'M3.5 2 6.5 5 3.5 8');
      return mark;
    },
  }),
];

/** While something is selected, the line of the cursor has no color of its own. See `look.ts`. */
export const selecting: Extension = EditorView.editorAttributes.compute(['selection'], (state) => ({
  class: state.selection.ranges.some((range) => !range.empty) ? 'cm-selecting' : '',
}));

export function settingsPart(settings: Settings['editor']): Extension {
  return [
    settings.wrap ? EditorView.lineWrapping : [],
    // Inside everything else, so a joined symbol takes the color of what it's in.
    settings.ligatures ? Prec.lowest(joinedSymbols) : [],
    settings.lineNumbers ? [numbers, highlightActiveLineGutter()] : [],
    EditorView.editorAttributes.of({
      style: [`--code-size: ${settings.fontSize}px`, `--code-line: ${settings.lineHeight}`].join('; '),
    }),
  ];
}
export const calmPart = (calm: boolean): Extension => drawSelection({ cursorBlinkRate: calm ? 0 : 1100 });

/** What every editor has, big or small. */
export const basics = (session: Session): Extension => [
  sessionFacet.of(session),
  // Files keep their own line breaks: the text here always uses \n, and saving puts the others back.
  EditorState.lineSeparator.of('\n'),
  EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, '\n')),
  EditorState.allowMultipleSelections.of(true),
  look,
  // Its own list misses some letters that turn code around.
  highlightSpecialChars({ addSpecialChars: /[\u202a-\u202c\u2060-\u2069]/gu }),
  dropCursor(),
  // Its own way is to write what's in a dropped file into the code.
  EditorView.domEventHandlers({
    drop: (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return false;
      event.preventDefault();
      return true;
    },
  }),
  indentOnInput(),
  bracketMatching(),
  quotes,
  closeBrackets(),
  tooltips({ position: 'fixed', parent: document.body }),
  EditorView.clickAddsSelectionRange.of((event) => event.altKey && !event.shiftKey),
  rectangularSelection({ eventFilter: (event) => (event.altKey && event.shiftKey) || event.button === 1 }),
  crosshairCursor({ key: 'Shift' }),
  keymap.of([
    ...closeBracketsKeymap,
    { key: 'Mod-z', run: (view) => session.buffer.undo(view), preventDefault: true },
    { key: 'Mod-y', run: (view) => session.buffer.redo(view), preventDefault: true },
    { key: 'Mod-Shift-z', run: (view) => session.buffer.redo(view), preventDefault: true },
    { key: 'Tab', run: tabKey, shift: indentLess },
    { key: 'Enter', run: starOnEnter },
    { key: 'Enter', run: enterInTag },
    { key: 'Escape', run: simplifySelection },
    // On a Mac, Option with Shift and an arrow selects a word.
    { key: 'Shift-Alt-ArrowLeft', mac: 'Shift-Ctrl-Cmd-ArrowLeft', run: selectSyntaxLeft },
    { key: 'Shift-Alt-ArrowRight', mac: 'Shift-Ctrl-Cmd-ArrowRight', run: selectSyntaxRight },
    { key: 'Mod-i', run: selectParentSyntax, preventDefault: true },
    { key: 'Shift-Mod-\\', run: cursorMatchingBracket },
    // Tab moves lines. This makes it move the focus instead, and Escape followed by Tab works too.
    { key: 'Ctrl-m', run: toggleTabFocusMode },
    ...standardKeymap,
  ]),
];

export function fullEditor(
  session: Session,
  parts: Parts,
  options: { settings: Settings; calm: boolean; readonly: boolean; label: string },
): Extension {
  const { settings, calm, readonly, label } = options;
  return [
    Prec.high(parts.keys.of(keymap.of(keysFor(session, settings.keys)))),
    Prec.high(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
    symbolsField,
    changesField,
    functionFacts,
    parts.margins.of(settings.editor.margins ? margins : []),
    parts.settings.of(settingsPart(settings.editor)),
    folding,
    changeMarks,
    basics(session),
    parts.calm.of(calmPart(calm)),
    parts.language.of([]),
    parts.indent.of([]),
    parts.readonly.of(EditorState.readOnly.of(readonly)),
    highlightActiveLine(),
    selecting,
    highlightSelectionMatches({ minSelectionLength: 2, highlightWordAroundCursor: false }),
    indentGuides,
    finding,
    revealField,
    completions,
    hoverCards,
    ctrlClick,
    problems,
    symbolReader,
    stickyFunctions,
    ruler,
    scrollPastEnd(),
    EditorView.contentAttributes.of({
      'aria-label': label,
      spellcheck: 'false',
      autocorrect: 'off',
      autocapitalize: 'off',
      translate: 'no',
    }),
  ];
}

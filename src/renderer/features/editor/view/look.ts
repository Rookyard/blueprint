/** The editor's look. Every color is a CSS variable, so a new theme shows without rebuilding the editor. */
import { syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeHighlighter } from '../code/highlight';

const soft = (color: string, percent: number, on = 'var(--panel)') =>
  `color-mix(in srgb, ${color} ${percent}%, ${on})`;

/**
 * A line with a color of its own keeps it under everything else: the selection is drawn behind the lines,
 * and a colored line would cover it.
 */
export const UNDER = {
  position: 'absolute',
  inset: '0',
  zIndex: '-9',
  content: '""',
};

const theme = EditorView.theme({
  '&': {
    height: '100%',
    background: 'var(--panel)',
    color: 'var(--ink)',
    fontSize: 'var(--code-size, 13px)',
    '--mono': '1',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-code)',
    lineHeight: 'var(--code-line, 1.6)',
    overscrollBehavior: 'contain',
  },
  '.cm-content': { padding: '6px 0 24px', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 24px 0 6px' },
  '&.cm-focused > .cm-scroller > .cm-cursorLayer .cm-cursor': {
    borderLeft: '2px solid var(--accent)',
    marginLeft: '-1px',
  },
  '.cm-dropCursor': { borderLeft: '2px solid var(--accent)' },
  // Paler while the keyboard is somewhere else, for example in a menu about the selection, but still there.
  '& > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    background: soft('var(--code-selection)', 62),
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    background: 'var(--code-selection)',
  },
  '.cm-activeLine': { background: 'transparent' },
  // The selection is drawn behind the lines. A line with a color of its own would cover it.
  '&.cm-focused:not(.cm-selecting) .cm-activeLine': { background: 'var(--code-active-line)' },
  '.cm-selectionMatch': {
    background: 'var(--panel-3)',
    borderRadius: '2px',
    '--code-comment': 'var(--ink-2)',
  },
  '.cm-searchMatch': { background: 'var(--code-match)', borderRadius: '2px' },
  // Not every code color is clear on a match, so what was found is plain ink.
  '.cm-searchMatch, .cm-searchMatch *': { color: 'var(--ink) !important' },
  '.cm-searchMatch-selected': {
    background: 'var(--code-match)',
    outline: '2px solid var(--accent)',
    outlineOffset: '-1px',
  },
  '&.cm-focused .cm-matchingBracket': {
    background: 'transparent',
    boxShadow: 'inset 0 0 0 1px var(--ink-3)',
    borderRadius: '2px',
  },
  '&.cm-focused .cm-nonmatchingBracket': {
    background: 'transparent',
    boxShadow: 'inset 0 0 0 1px var(--removed)',
    borderRadius: '2px',
  },
  '.cm-specialChar': { color: 'var(--removed)' },
  '.cm-trailingSpace': { background: 'transparent' },

  // Numbers and margins
  '.cm-gutters': {
    background: 'var(--panel)',
    border: 'none',
    color: 'var(--ink-3)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-gutterElement': { display: 'flex', justifyContent: 'flex-end' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '3ch', padding: '0 4px 0 2px' },
  '.cm-activeLineGutter': { background: 'transparent' },
  '&.cm-focused .cm-activeLineGutter': { color: 'var(--ink)' },
  '.cm-foldGutter .cm-gutterElement': {
    width: '16px',
    justifyContent: 'center',
    alignItems: 'center',
  },
  '.cm-foldMark': {
    display: 'grid',
    placeItems: 'center',
    width: '16px',
    height: '16px',
    borderRadius: 'var(--radius-s)',
    color: 'var(--ink-3)',
    opacity: '0',
  },
  '.cm-foldMark[data-open="false"], .cm-gutters:hover .cm-foldMark': { opacity: '1' },
  '.cm-foldMark:hover': { background: 'var(--panel-3)', color: 'var(--ink)' },
  '.cm-foldPlaceholder': {
    margin: '0 4px',
    padding: '0 6px',
    border: '1px solid var(--line-2)',
    borderRadius: 'var(--radius-s)',
    background: 'var(--panel-2)',
    color: 'var(--ink-2)',
    fontSize: '0.86em',
    '--mono': '0',
  },
  '.cm-foldPlaceholder:hover': { background: 'var(--panel-3)', color: 'var(--ink)' },

  // Thin lines that show the depth of the code
  '.cm-guide': { background: 'var(--line)' },
  '.cm-guide-here': { background: 'var(--line-2)' },

  // Things agents changed
  '.cm-changeGutter': { width: '4px' },
  '.cm-changeGutter .cm-gutterElement': { width: '3px', padding: '0' },
  '.cm-changeBar': { width: '3px', background: 'var(--who)' },
  '.cm-changeBar[data-removed="true"]': {
    alignSelf: 'flex-start',
    height: '6px',
    width: '6px',
    clipPath: 'polygon(0 0, 100% 0, 0 100%)',
  },
  '.cm-theirs': { position: 'relative' },
  '.cm-theirs::before': {
    ...UNDER,
    background: soft('var(--who)', 11),
    opacity: '1',
    transition: 'opacity 1600ms linear',
  },
  '.cm-theirs[data-age="old"]::before': { opacity: '0' },
  // Not the color of the line the cursor is on, which would cover this one.
  '.cm-line.cm-line.cm-line.cm-revealed': { position: 'relative', background: 'transparent' },
  '.cm-revealed::after': { ...UNDER, background: 'var(--accent-soft)' },

  // Marks beside functions
  '.cm-aboutGutter .cm-gutterElement': {
    width: '18px',
    justifyContent: 'center',
    alignItems: 'center',
  },
  '.cm-aboutMark': {
    display: 'grid',
    placeItems: 'center',
    width: '18px',
    height: '100%',
    padding: '0',
    border: '0',
    borderRadius: 'var(--radius-s)',
    background: 'transparent',
    color: 'var(--who, var(--ink-3))',
  },
  '.cm-aboutMark[data-note="true"]': { cursor: 'pointer' },
  '.cm-aboutMark[data-note="true"]:hover': { background: 'var(--panel-3)' },
  '.cm-lens': {
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: '2px',
    color: 'var(--ink-3)',
    fontSize: '0.86em',
    lineHeight: '1',
    userSelect: 'none',
    '--mono': '0',
    animation: 'cm-arrive var(--normal) var(--ease-out)',
  },
  '.cm-lens[data-beside="true"]': { marginLeft: '3ch' },
  '.cm-lens button': {
    margin: '-3px 0',
    padding: '3px 5px',
    border: '0',
    borderRadius: 'var(--radius-s)',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    lineHeight: '1',
  },
  '.cm-lens button:hover': { background: 'var(--panel-3)', color: 'var(--ink)' },
  '.cm-lens button:first-child': { marginLeft: '-5px' },
  '@keyframes cm-arrive': { from: { opacity: '0' } },

  // Problems
  '.cm-problem': {
    textDecorationLine: 'underline',
    textDecorationStyle: 'wavy',
    textDecorationThickness: '1px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  '.cm-problem-error': { textDecorationColor: 'var(--removed)' },
  '.cm-problem-warning': { textDecorationColor: 'var(--changed)' },
  '.cm-problem-hint': { textDecorationStyle: 'dotted', textDecorationColor: 'var(--ink-3)' },
  '.cm-problem-point': { boxShadow: 'inset 3px 0 0 -1px var(--removed)' },
  '.cm-goes': {
    color: 'var(--accent-text)',
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
    cursor: 'pointer',
  },
  '.cm-goes *': { color: 'inherit' },
  '.cm-panels': { background: 'transparent', color: 'inherit', border: 'none' },
  '.cm-panels-top': { border: 'none' },

  // Things that float
  '.cm-tooltip': {
    border: '0',
    borderRadius: 'var(--radius-float)',
    background: 'var(--panel)',
    boxShadow: 'var(--lift)',
    color: 'var(--ink)',
    zIndex: '45',
  },
  '.cm-tooltip-section:not(:first-child)': { borderTop: '1px solid var(--line)' },
  '.cm-tooltip.cm-tooltip-autocomplete': { padding: '5px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    minWidth: '260px',
    maxWidth: 'min(560px, 80vw)',
    maxHeight: '262px',
    fontFamily: 'var(--font-code)',
    fontSize: '12.5px',
    '--mono': '1',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '25px',
    padding: '0 8px 0 6px',
    borderRadius: 'var(--radius-s)',
    lineHeight: '25px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'var(--accent-soft)',
    color: 'var(--ink)',
  },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--accent-text)', fontWeight: '680' },
  '.cm-completionDetail': {
    overflow: 'hidden',
    flex: '1 1 auto',
    marginLeft: '12px',
    color: 'var(--ink-3)',
    fontStyle: 'normal',
    textAlign: 'right',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  '.cm-completionLabel': { flex: 'none' },
  '.cm-kindMark': {
    flex: 'none',
    width: '9px',
    height: '9px',
    borderRadius: '2px',
    background: 'var(--kind, var(--ink-3))',
  },
  '.cm-snippetField': { background: 'var(--panel-3)' },
  '.cm-snippetFieldPosition': { borderLeftColor: 'var(--ink-3)' },
});

export const look: Extension = [theme, syntaxHighlighting(codeHighlighter)];

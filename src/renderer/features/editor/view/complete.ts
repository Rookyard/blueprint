/** Suggestions while typing: from the project first, then from the language itself, then from words in the file. */
import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
  closeCompletion,
  completeAnyWord,
  completionStatus,
  selectedCompletion,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import type { Completion as Suggestion } from '../../../../shared';
import { api } from '../../../api';
import { positionOf } from './position';
import { sessionOf } from './session';

/** The helpers name kinds in many ways. These are the ones that get a color, the same as in the blueprint. */
const KIND: Array<[RegExp, string, string]> = [
  [/^(function|local function)$/, 'function', 'var(--box-function)'],
  [/^(method|constructor|getter|setter|call|construct)$/, 'method', 'var(--box-function)'],
  [/^(component)$/, 'component', 'var(--box-component)'],
  [/^(hook)$/, 'hook', 'var(--box-hook)'],
  [/^(class|local class|enum)$/, 'class', 'var(--box-class)'],
  [/^(interface|type|type parameter|alias|primitive type)$/, 'type', 'var(--code-type)'],
  [/^(property|enum member|JSX attribute)$/, 'property', 'var(--box-value)'],
  [/^(const|let|var|local var|parameter|variable|value|constant)$/, 'variable', 'var(--box-value)'],
  [/^(module|external module name|directory|script|namespace|file)$/, 'file', 'var(--box-file)'],
  [/^(keyword)$/, 'keyword', 'var(--code-keyword)'],
];
const kindOf = (kind: string) => KIND.find(([pattern]) => pattern.test(kind));

export function toCompletion(item: Suggestion): Completion {
  return {
    label: item.label,
    detail: item.detail,
    type: kindOf(item.kind)?.[1] ?? 'text',
    apply: item.insert && item.insert !== item.label ? item.insert : undefined,
    // The helpers' own order counts between equally good matches.
    sortText: item.sort,
    boost: item.kind === 'keyword' ? -20 : 0,
  };
}

/** Nobody wants suggestions in the middle of a sentence. Ctrl+Space still brings them. */
function inWords(context: CompletionContext, kinds: RegExp): boolean {
  if (context.explicit) return false;
  for (
    let node: SyntaxNode | null = syntaxTree(context.state).resolveInner(context.pos, -1);
    node;
    node = node.parent
  ) {
    if (kinds.test(node.name)) return true;
  }
  return false;
}

const fromProject: CompletionSource = async (context) => {
  const session = sessionOf(context.state);
  const word = context.matchBefore(/[\w$]*$/);
  const before = context.state.sliceDoc(Math.max(0, context.pos - 1), context.pos);
  const starts = Boolean(word && word.to > word.from) || /[.'"/@<]/.test(before);
  if (!session || (!context.explicit && !starts)) return null;
  // A number that's being typed has nothing to complete.
  if (word && /^\d/.test(word.text)) return null;
  await session.buffer.tellHelpers();
  if (context.aborted) return null;
  const { line, column } = positionOf(context.state.doc, context.pos);
  const items = await api.graph.complete(session.path, line, column).catch(() => []);
  if (items.length === 0 || context.aborted) return null;
  return { from: word?.from ?? context.pos, options: items.map(toCompletion), validFor: /^[\w$]*$/ };
};

const source: CompletionSource = async (context) => {
  if (inWords(context, /Comment/)) return null;
  const found = await fromProject(context);
  if (found || context.aborted) return found;
  for (const own of context.state.languageDataAt<CompletionSource | Completion[]>(
    'autocomplete',
    context.pos,
  )) {
    if (typeof own !== 'function') continue;
    const result = await own(context);
    if (result && result.options.length > 0) return result;
  }
  return inWords(context, /String/) ? null : words(context);
};
/** Longer words that are already in the file, once two letters are there. */
function words(context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> {
  const word = context.matchBefore(/\w+$/);
  if (!context.explicit && (!word || word.text.length < 3 || /^\d/.test(word.text))) return null;
  return completeAnyWord(context);
}

/** With the word written out there's nothing to complete, so Enter is a new line and not a wasted key. */
export function wroteItOut(state: EditorState): boolean {
  const chosen = selectedCompletion(state);
  if (!chosen || chosen.apply !== undefined) return false;
  const { head } = state.selection.main;
  const from = head - chosen.label.length;
  if (from < 0 || state.sliceDoc(from, head) !== chosen.label) return false;
  return !/[\w$]/.test(state.sliceDoc(Math.max(0, from - 1), from));
}
const enterMovesOn = Prec.highest(
  keymap.of([
    {
      key: 'Enter',
      run: (view) => {
        if (completionStatus(view.state) === 'active' && wroteItOut(view.state)) closeCompletion(view);
        return false;
      },
    },
  ]),
);

const suggesting = autocompletion({
  override: [source],
  icons: false,
  maxRenderedOptions: 80,
  activateOnTypingDelay: 60,
  addToOptions: [
    {
      position: 20,
      render(completion) {
        const mark = document.createElement('span');
        mark.className = 'cm-kindMark';
        const color = KIND.find(([, name]) => name === completion.type)?.[2];
        if (color) mark.style.setProperty('--kind', color);
        return mark;
      },
    },
  ],
});
export const completions: Extension = [enterMovesOn, suggesting];

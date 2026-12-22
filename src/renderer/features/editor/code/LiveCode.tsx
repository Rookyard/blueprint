/** A real editor inside a box: for typing in it, and for code that's too long to draw line by line. */
import {
  type ChangeSpec,
  EditorSelection,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { baseName, type Range } from '../../../../shared';
import { useMotion } from '../../../app/motion';
import { useSettings } from '../../../state/settings';
import { acquire, type Buffer, release, saveFile, useBufferInfo } from '../buffers';
import { editsBetween } from '../buffers/merge';
import { completions } from '../view/complete';
import { hoverCards } from '../view/hover';
import { detectIndent, indentation } from '../view/indent';
import { look } from '../view/look';
import { spanOf } from '../view/position';
import { problems } from '../view/problems';
import { Session } from '../view/session';
import { basics, calmPart, settingsPart } from '../view/setup';
import { symbolReader, symbolsField } from '../view/symbols';
import css from './Code.module.css';
import type { CodeBoxProps } from './CodeBox';
import { loadLanguage } from './languages';
import type { Tone } from './Row';
import { changedSpan } from './tokens';

export default function LiveCode(props: CodeBoxProps) {
  return props.editable ? <Editable {...props} /> : <Long {...props} />;
}

const grow = (fit: boolean | undefined): Extension =>
  fit ? EditorView.theme({ '&': { height: 'auto' }, '.cm-scroller': { overflow: 'auto hidden' } }) : [];
/** Boxes sit on their own background and have no room to spare. */
const small = EditorView.theme({
  '&': { background: 'transparent', fontSize: 'var(--code-size, 12px)' },
  '.cm-content': { padding: '6px 0' },
  '.cm-gutters': { background: 'transparent' },
});
const smallSettings = (settings: ReturnType<typeof useSettings.getState>['editor']) =>
  settingsPart({ ...settings, fontSize: 12 });

// Showing and changing only some lines of a file

const setPart = StateEffect.define<{ from: number; to: number }>();
/** A range that ends at column 0 stops before that line. */
export const showPart = (doc: Text, range: Range) => {
  const { from, to } = spanOf(doc, range);
  return setPart.of({ from, to: range.end.column === 0 && to > from ? to - 1 : to });
};
const wholeLines = (doc: Text, from: number, to: number) => ({
  from: doc.lineAt(from).from,
  to: doc.lineAt(Math.max(from, to)).to,
});
export const partField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setPart)) return wholeLines(tr.newDoc, effect.value.from, effect.value.to);
    }
    if (!value || !tr.docChanged) return value;
    return wholeLines(tr.newDoc, tr.changes.mapPos(value.from, -1), tr.changes.mapPos(value.to, 1));
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state): DecorationSet => {
      const part = state.field(field);
      if (!part) return Decoration.none;
      const hidden = [];
      if (part.from > 0) hidden.push(Decoration.replace({ block: true }).range(0, part.from - 1));
      if (part.to < state.doc.length) {
        hidden.push(Decoration.replace({ block: true }).range(part.to + 1, state.doc.length));
      }
      return Decoration.set(hidden);
    }),
});
/** Keeps typing and the cursor inside the lines that show. */
export const onlyPart: Extension = [
  partField,
  EditorState.changeFilter.of((tr) => {
    const part = tr.startState.field(partField);
    if (!part) return true;
    let inside = true;
    tr.changes.iterChangedRanges((from, to) => {
      if (from < part.from || to > part.to) inside = false;
    });
    return inside;
  }),
  EditorState.transactionFilter.of((tr) => {
    const part = tr.state.field(partField);
    if (!part || !tr.selection) return tr;
    const clamp = (n: number) => Math.max(part.from, Math.min(part.to, n));
    const { ranges, mainIndex } = tr.selection;
    if (ranges.every((r) => r.from >= part.from && r.to <= part.to)) return tr;
    const kept = ranges.map((r) => EditorSelection.range(clamp(r.anchor), clamp(r.head)));
    return [tr, { selection: EditorSelection.create(kept, mainIndex), sequential: true }];
  }),
];

function Editable({ path, range, fit }: CodeBoxProps) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const info = useBufferInfo(path);
  useEffect(() => {
    const buffer = acquire(path);
    setSession(new Session(path, buffer, null));
    return () => release(path, buffer);
  }, [path]);
  const ready = session !== null && info.status === 'ready';
  return (
    <>
      <div ref={setHost} className={css.live} data-fit={fit ?? false} />
      {ready && host && <EditablePart host={host} session={session} range={range} fit={fit} />}
      {info.dirty && (
        <button type="button" className={css.unsaved} onClick={() => void saveFile(path)}>
          Save
        </button>
      )}
    </>
  );
}
function EditablePart({
  host,
  session,
  range,
  fit,
}: {
  host: HTMLElement;
  session: Session;
  range?: Range;
  fit?: boolean;
}) {
  const settings = useSettings((s) => s.editor);
  const { calm } = useMotion();
  const mounted = useStore(session.ui, (s) => s.mounted);
  const { path } = session;
  const buffer: Buffer = session.buffer;
  const made = useRef<EditorView>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once, then kept in step below
  useLayoutEffect(() => {
    let touched = false;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: buffer.startingDoc,
        extensions: [
          symbolsField,
          keymap.of([
            { key: 'Mod-s', run: () => Boolean(saveFile(path)), preventDefault: true, stopPropagation: true },
          ]),
          smallSettings(settings),
          basics(session),
          small,
          grow(fit),
          calmPart(calm),
          indentation(detectIndent(buffer.startingDoc, settings.tabSize)),
          onlyPart,
          completions,
          hoverCards,
          problems,
          symbolReader,
          EditorState.readOnly.of(buffer.info.readonly),
          EditorView.contentAttributes.of({ 'aria-label': `Editing ${baseName(path)}`, spellcheck: 'false' }),
          EditorView.updateListener.of((update: ViewUpdate) => {
            if (update.transactions.some((tr) => tr.isUserEvent('input') || tr.isUserEvent('delete')))
              touched = true;
            // A box is a quick place to change something, so leaving it keeps the change.
            if (update.focusChanged && !update.view.hasFocus && touched) {
              touched = false;
              void saveFile(path);
            }
          }),
        ],
      }),
      dispatchTransactions: (transactions, target) => buffer.dispatch(transactions, target),
    });
    const detach = buffer.attach(view);
    session.view = view;
    made.current = view;
    void loadLanguage(path).then((support) => {
      if (support && made.current === view) view.dispatch({ effects: StateEffect.appendConfig.of(support) });
    });
    return () => {
      detach();
      made.current = null;
      session.view = null;
      if (touched) void saveFile(path);
      view.destroy();
    };
  }, [host, session]);

  const key = range && `${range.start.line}:${range.end.line}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the same lines need no new look
  useEffect(() => {
    const view = made.current;
    // The place comes from the saved file. While there's unsaved text, the lines here are more current.
    if (!view || !range || (buffer.dirty && view.state.field(partField))) return;
    view.dispatch({ effects: showPart(view.state.doc, range) });
  }, [key]);
  return mounted.map(({ id, dom, node }) => createPortal(node, dom, String(id)));
}

// Reading something long

const setMarks = StateEffect.define<Array<{ from: number; to: number; tone: Tone }>>();
const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setMarks)) continue;
      const list = effect.value.flatMap(({ from, to, tone }) => {
        const lines = [];
        const last = Math.min(to, tr.newDoc.lines);
        for (let n = Math.max(1, from); n <= last; n++) {
          lines.push(Decoration.line({ class: css[tone] }).range(tr.newDoc.line(n).from));
        }
        return lines;
      });
      return Decoration.set(list, true);
    }
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

function Long({ path, range, text = '', marks, follow, fit }: CodeBoxProps) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const settings = useSettings((s) => s.editor);
  const made = useRef<EditorView>(null);
  const first = range?.start.line ?? 1;
  const shown = range
    ? text
        .split('\n')
        .slice(first - 1, range.end.line)
        .join('\n')
    : text;
  // biome-ignore lint/correctness/useExhaustiveDependencies: new text goes in below, without starting over
  useLayoutEffect(() => {
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: shown,
        extensions: [
          EditorState.lineSeparator.of('\n'),
          smallSettings({ ...settings, lineNumbers: false }),
          lineNumbers({ formatNumber: (n) => String(n + first - 1) }),
          look,
          small,
          grow(fit),
          marksField,
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ 'aria-label': `Code in ${baseName(path)}` }),
        ],
      }),
    });
    made.current = view;
    void loadLanguage(path).then((support) => {
      if (support && made.current === view) view.dispatch({ effects: StateEffect.appendConfig.of(support) });
    });
    return () => {
      made.current = null;
      view.destroy();
    };
  }, [host, path, first, settings, fit]);
  useEffect(() => {
    const view = made.current;
    if (!view) return;
    const before = view.state.doc.toString();
    const span = changedSpan(before, shown);
    if (!span) return;
    const changes: ChangeSpec = editsBetween(before, shown);
    view.dispatch({
      changes,
      effects: follow ? EditorView.scrollIntoView(span.toB, { y: 'end', yMargin: 60 }) : [],
    });
  }, [shown, follow]);
  useEffect(() => {
    const list = (marks ?? []).map((m) => ({
      from: m.range.start.line - first + 1,
      to: m.range.end.line - first + 1,
      tone: m.tone,
    }));
    if (host) made.current?.dispatch({ effects: setMarks.of(list) });
  }, [marks, first, host]);
  return <div ref={setHost} className={css.live} data-fit={fit ?? false} />;
}

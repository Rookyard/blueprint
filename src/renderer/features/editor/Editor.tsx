/** One file in a tab: the path on top, the code, and whatever the person needs to know about it. */
import { closeCompletion } from '@codemirror/autocomplete';
import type { StateEffect } from '@codemirror/state';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { baseName, extensionOf, type ProjectPath } from '../../../shared';
import { useMotion } from '../../app/motion';
import { useSettings } from '../../state/settings';
import { type MenuItem, RightClickMenu, toastError, Working } from '../../ui';
import type { ViewProps } from '../../workspace/registry';
import { noteCursor, patchTab, useWorkspace } from '../../workspace/store';
import { acquire, type Buffer, release, useBufferInfo } from './buffers';
import { loadLanguage } from './code/languages';
import { Compare } from './parts/Compare';
import css from './parts/Editor.module.css';
import { FindBar, LineBar } from './parts/FindBar';
import { Header } from './parts/Header';
import { menuFor, placeCursorForMenu } from './parts/menu';
import { Notices } from './parts/Notices';
import { NotText, Picture } from './parts/Other';
import { Peek } from './parts/Peek';
import { noteEditor, openEditors, pluggedIn, pluggedMenu } from './plug';
import { showEarlierChanges } from './view/changes';
import { keepSession, keysFor } from './view/commands';
import { detectIndent, indentation } from './view/indent';
import { forgetReveal, reveal, sinceSaved } from './view/jump';
import { margins } from './view/margins';
import { positionOf } from './view/position';
import { Session } from './view/session';
import { calmPart, fullEditor, Parts, settingsPart } from './view/setup';
import { symbolsIn } from './view/symbols';

const Page = lazy(() => import('./parts/Page'));

export interface EditorParams {
  path: ProjectPath;
}
export function Editor({ params, tabId, visible }: ViewProps<EditorParams>) {
  // A file that got another name starts fresh under it.
  return <FileEditor key={params.path} path={params.path} tabId={tabId} visible={visible} />;
}

function FileEditor({ path, tabId, visible }: { path: ProjectPath; tabId: string; visible: boolean }) {
  const [session, setSession] = useState<Session | null>(null);
  const info = useBufferInfo(path);
  useEffect(() => {
    const buffer = acquire(path);
    const next = new Session(path, buffer, tabId);
    const forget = keepSession(tabId, next);
    setSession(next);
    return () => {
      forget();
      release(path, buffer);
    };
  }, [path, tabId]);
  // The tab shows a dot while there's something to save, and stays once someone types in it.
  useEffect(
    () => patchTab(tabId, info.dirty ? { dirty: true, preview: false } : { dirty: false }),
    [tabId, info.dirty],
  );

  if (!session) return null;
  if (info.status === 'reading') return <Reading />;
  if (info.status === 'not-text' && info.picture) {
    return (
      <div className={css.editor}>
        <Header session={session} />
        <div className={css.body}>
          <Picture key={info.picture} path={path} source={info.picture} size={info.size} />
        </div>
      </div>
    );
  }
  if (info.status !== 'ready') return <NotText path={path} info={info} tabId={tabId} />;
  return <TextEditor session={session} visible={visible} />;
}

/** Most files are here before this would show. */
function Reading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 250);
    return () => clearTimeout(timer);
  }, []);
  return slow ? (
    <div className={css.center}>
      <Working kind="read" label="Reading the file" />
    </div>
  ) : null;
}

/** Where the person was in files they closed, for when they come back. */
const places = new Map<string, { selection: EditorSelection; scroll: StateEffect<unknown> }>();
const PLACES = 200;

function TextEditor({ session, visible }: { session: Session; visible: boolean }) {
  const { path, tabId } = session;
  const info = useBufferInfo(path);
  // Not the cursor: it moves with every key, and only the header's small number follows it.
  const { bar, comparing, reading, peek, mounted } = useStore(
    session.ui,
    useShallow(({ bar, comparing, reading, peek, mounted }) => ({ bar, comparing, reading, peek, mounted })),
  );
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const view = useCodeView(session, host, info.readonly);
  // Made at the moment of the click, for the place that was clicked.
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const extension = extensionOf(path);

  // Somewhere else in the app asked for a place in this file.
  const wanted = useWorkspace((s) => (tabId ? s.reveals[tabId] : undefined));
  const shown = useRef(0);
  useEffect(() => {
    if (!view || !visible || !wanted || wanted.count === shown.current) return;
    shown.current = wanted.count;
    session.set({ reading: false, comparing: false });
    // A tab that just came into view has no size until the next frame.
    const frame = requestAnimationFrame(() => {
      const { doc } = view.state;
      const now = wanted.symbolId && symbolsIn(view.state).find((p) => p.node.id === wanted.symbolId);
      const range = now
        ? { start: positionOf(doc, now.nameFrom), end: positionOf(doc, now.nameTo) }
        : wanted.saved
          ? sinceSaved(session.buffer, wanted.range)
          : wanted.range;
      reveal(view, range, wanted.select);
    });
    return () => cancelAnimationFrame(frame);
  }, [view, visible, wanted, session]);
  useEffect(() => {
    if (view && visible) view.requestMeasure();
  }, [view, visible]);

  useEffect(() => {
    if (view && comparing) closeCompletion(view);
  }, [view, comparing]);

  return (
    <div className={css.editor}>
      {view && (bar === 'find' || bar === 'replace') ? (
        <FindBar session={session} replacing={bar === 'replace'} />
      ) : view && bar === 'line' ? (
        <LineBar session={session} />
      ) : (
        <Header session={session} />
      )}
      {!(comparing && info.clash) && <Notices session={session} info={info} />}
      <div className={css.body}>
        <RightClickMenu items={menu}>
          <div
            ref={setHost}
            className={css.host}
            hidden={reading}
            onContextMenuCapture={(e) => {
              if (!view) return;
              const more = pluggedMenu(path, view, e);
              if (more.margin && more.items.length > 0) return setMenu(more.items);
              // The menu key has no place of its own: the cursor stays where it is.
              if (e.button === 2) placeCursorForMenu(view, e);
              setMenu([
                ...menuFor(session),
                ...(more.items.length > 0 ? ['divider' as const, ...more.items] : []),
              ]);
            }}
          />
        </RightClickMenu>
        {reading &&
          (extension === 'svg' ? (
            <Picture
              path={path}
              source={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(session.buffer.text)}`}
              size={info.size}
            />
          ) : (
            <Suspense fallback={null}>
              <Page path={path} buffer={session.buffer} />
            </Suspense>
          ))}
        {comparing && info.clash && <Compare key={info.clash.hash} session={session} clash={info.clash} />}
      </div>
      {view && peek && <Peek session={session} peek={peek} />}
      {mounted.map(({ id, dom, node }) => createPortal(node, dom, String(id)))}
    </div>
  );
}

function cursorOf(state: EditorState) {
  const { main, ranges } = state.selection;
  const line = state.doc.lineAt(main.head);
  return {
    line: line.number,
    column: main.head - line.from,
    selected: ranges.reduce((sum, r) => sum + r.to - r.from, 0),
    carets: ranges.length,
  };
}

/** Makes the editor once and changes its parts when settings change. */
function useCodeView(session: Session, host: HTMLElement | null, readonly: boolean): EditorView | null {
  const [view, setView] = useState<EditorView | null>(null);
  const parts = useRef<Parts>(null);
  const settings = useSettings();
  const { calm } = useMotion();
  const { path } = session;
  const buffer: Buffer = session.buffer;

  // biome-ignore lint/correctness/useExhaustiveDependencies: settings go in through the parts below
  useLayoutEffect(() => {
    if (!host) return;
    const own = new Parts();
    parts.current = own;
    const doc = buffer.startingDoc;
    // Two projects can have files with the same name.
    const key = `${buffer.projectId}\n${path}`;
    // Beside a view of the same file it starts at the same lines.
    const beside = openEditors().find((e) => e.path === path && e.view.scrollDOM.clientHeight > 0)?.view;
    const back = beside
      ? { selection: beside.state.selection, scroll: beside.scrollSnapshot() }
      : places.get(key);
    const fits = back?.selection.ranges.every((r) => r.to <= doc.length) ? back : null;
    const made = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: fits ? fits.selection : EditorSelection.cursor(0),
        extensions: [
          fullEditor(session, own, { settings, calm, readonly, label: `Editing ${baseName(path)}` }),
          pluggedIn(path),
          EditorView.updateListener.of((update) => {
            if (!update.selectionSet && !update.docChanged) return;
            const cursor = cursorOf(update.state);
            session.set({ cursor });
            // So "back" returns to this line.
            const place = { line: cursor.line, column: cursor.column };
            if (session.tabId) noteCursor(session.tabId, { start: place, end: place });
          }),
        ],
      }),
      scrollTo: fits?.scroll,
      dispatchTransactions: (transactions, target) => buffer.dispatch(transactions, target),
    });
    const detach = buffer.attach(made);
    noteEditor(made, path);
    session.view = made;
    session.set({ cursor: cursorOf(made.state) });
    setView(made);
    void showEarlierChanges(made);
    void loadLanguage(path).then((support) => {
      if (support && session.view === made) made.dispatch({ effects: own.language.reconfigure(support) });
    });
    return () => {
      detach();
      noteEditor(made, null);
      forgetReveal(made);
      places.delete(key);
      places.set(key, { selection: made.state.selection, scroll: made.scrollSnapshot() });
      const [oldest] = places.keys();
      if (places.size > PLACES && oldest) places.delete(oldest);
      if (session.view === made) session.view = null;
      setView(null);
      session.set({ mounted: [], peek: null });
      made.destroy();
    };
  }, [host, session]);

  const { editor, keys } = settings;
  useEffect(() => {
    if (!view || !parts.current) return;
    const { settings: look, margins: marks, indent } = parts.current;
    view.dispatch({
      effects: [
        look.reconfigure(settingsPart(editor)),
        marks.reconfigure(editor.margins ? margins : []),
        indent.reconfigure(indentation(detectIndent(view.state.doc, editor.tabSize))),
      ],
    });
  }, [view, editor]);
  useEffect(() => {
    if (view && parts.current) {
      view.dispatch({ effects: parts.current.keys.reconfigure(keymap.of(keysFor(session, keys))) });
    }
  }, [view, session, keys]);
  useEffect(() => {
    if (view && parts.current) {
      view.dispatch({
        effects: [
          parts.current.calm.reconfigure(calmPart(calm)),
          parts.current.readonly.reconfigure(EditorState.readOnly.of(readonly)),
        ],
      });
    }
  }, [view, calm, readonly]);
  useEffect(() => void buffer.opened.catch(toastError), [buffer]);
  return view;
}

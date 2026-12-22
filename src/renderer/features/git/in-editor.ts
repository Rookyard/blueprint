/** Git in the code editor: thin bars for lines that aren't in a commit yet, what was there, and who wrote a line. */
import { type EditorState, Prec, RangeSet, RangeValue, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { ProjectPath } from '../../../shared';
import { api } from '../../api';
import { useGit } from '../../state/git';
import { useSettings } from '../../state/settings';
import { sayWhen } from '../../ui';
import { addToEditor, openEditors } from '../editor/public';
import { type Hunk, hunksBetween, kindOf, putBack } from './hunks';
import { showCommit } from './store';
import { many } from './words';

/** A difference and where it is now. It moves along with the text until the next comparison. */
interface Mark extends Hunk {
  from: number;
  to: number;
}
interface Marks {
  /** The text of the last commit. Null when there's nothing to compare with. */
  base: string | null;
  list: Mark[];
  /** Where the open one starts. */
  open: number | null;
}
const setBase = StateEffect.define<string | null>();
const compared = StateEffect.define<Mark[]>();
const openAt = StateEffect.define<number | null>();

function compare(state: EditorState, base: string | null): Mark[] {
  if (base === null) return [];
  const { doc } = state;
  return (hunksBetween(base, doc.toString()) ?? []).map((hunk) => {
    const first = doc.line(Math.min(hunk.line, doc.lines));
    const last = doc.line(Math.min(Math.max(hunk.line, hunk.line + hunk.count - 1), doc.lines));
    return { ...hunk, from: first.from, to: last.from };
  });
}
export const marksField = StateField.define<Marks>({
  create: () => ({ base: null, list: [], open: null }),
  update(value, tr) {
    let { base, list, open } = value;
    if (tr.docChanged && list.length > 0) {
      list = list.map((m) => ({
        ...m,
        from: tr.changes.mapPos(m.from, -1),
        to: tr.changes.mapPos(m.to, -1),
      }));
      if (open !== null) open = tr.changes.mapPos(open, -1);
    }
    for (const effect of tr.effects) {
      if (effect.is(setBase)) {
        base = effect.value;
        list = compare(tr.state, base);
      }
      if (effect.is(compared)) list = effect.value;
      if (effect.is(openAt)) open = effect.value;
    }
    if (open !== null && !list.some((m) => m.from === open)) open = null;
    return base === value.base && list === value.list && open === value.open ? value : { base, list, open };
  },
  provide: (field) => EditorView.decorations.compute([field], (state) => peek(state, state.field(field))),
});

const SAYS = {
  added: 'New since the last commit',
  changed: 'Changed since the last commit',
  removed: 'Lines taken out since the last commit',
};
class Bar extends GutterMarker {
  constructor(readonly kind: 'added' | 'changed' | 'removed') {
    super();
  }
  override eq(other: Bar) {
    return other.kind === this.kind;
  }
  override toDOM() {
    const bar = document.createElement('div');
    bar.className = 'cm-gitBar';
    bar.dataset.kind = this.kind;
    bar.title = `${SAYS[this.kind]}. Click to see what was there`;
    return bar;
  }
}
const markAt = (state: EditorState, position: number) => {
  const { from } = state.doc.lineAt(position);
  return state.field(marksField).list.find((m) => m.from <= from && from <= m.to);
};
const bars = gutter({
  class: 'cm-gitGutter',
  markers: (view) => {
    const { doc } = view.state;
    const found = new Map<number, Bar>();
    for (const mark of view.state.field(marksField).list) {
      const kind = kindOf(mark);
      const last = doc.lineAt(mark.to).number;
      for (let n = doc.lineAt(mark.from).number; n <= last; n++) {
        const { from } = doc.line(n);
        if (!found.has(from)) found.set(from, new Bar(kind));
      }
    }
    return RangeSet.of(
      [...found].map(([at, bar]) => bar.range(at)),
      true,
    );
  },
  lineMarkerChange: (update) => update.startState.field(marksField) !== update.state.field(marksField),
  domEventHandlers: {
    mousedown(view, line, event) {
      const mark = markAt(view.state, line.from);
      if (!mark || (event as MouseEvent).button !== 0) return false;
      event.preventDefault();
      view.dispatch({
        effects: openAt.of(view.state.field(marksField).open === mark.from ? null : mark.from),
      });
      return true;
    },
  },
});

function put(view: EditorView, mark: Mark): void {
  if (view.state.readOnly) return;
  // What's there now decides, not what was there when the bars were drawn.
  const fresh = compare(view.state, view.state.field(marksField).base).find((m) => m.from === mark.from);
  if (!fresh) return;
  const changes = putBack(view.state.doc.toString(), fresh);
  view.dispatch({
    changes,
    selection: { anchor: changes.from },
    effects: openAt.of(null),
    userEvent: 'input',
  });
  view.focus();
}
class Peek extends WidgetType {
  constructor(readonly mark: Mark) {
    super();
  }
  override eq(other: Peek) {
    return (
      other.mark.from === this.mark.from &&
      other.mark.count === this.mark.count &&
      other.mark.old.join('\n') === this.mark.old.join('\n')
    );
  }
  override get estimatedHeight() {
    return 34 + Math.min(14, this.mark.old.length) * 20;
  }
  override toDOM(view: EditorView) {
    const { old, count } = this.mark;
    const kind = kindOf(this.mark);
    const box = document.createElement('section');
    box.className = 'cm-gitPeek';
    box.dataset.kind = kind;
    box.setAttribute('aria-label', SAYS[kind]);
    const head = document.createElement('header');
    const words = document.createElement('span');
    words.textContent =
      kind === 'added' ? `${many(count, 'new line')} since the last commit` : 'Was here in the last commit';
    head.append(words);
    const add = (label: string, act: () => void) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', act);
      head.append(button);
    };
    if (!view.state.readOnly) {
      add(kind === 'added' ? 'Take out again' : 'Put this back', () => put(view, this.mark));
    }
    if (view.state.field(marksField).list.length > 1) add('Next change', () => goToChange(view, 1));
    add('Close', () => {
      view.dispatch({ effects: openAt.of(null) });
      view.focus();
    });
    box.append(head);
    if (old.length > 0) {
      const code = document.createElement('pre');
      code.textContent = old.join('\n');
      box.append(code);
    }
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}
function peek(state: EditorState, { list, open }: Marks): DecorationSet {
  const mark = open === null ? undefined : list.find((m) => m.from === open);
  if (!mark) return Decoration.none;
  const above = mark.count === 0;
  const line = state.doc.lineAt(above ? mark.from : mark.to);
  return Decoration.set([
    Decoration.widget({ widget: new Peek(mark), block: true, side: above ? -1 : 1 }).range(
      above ? line.from : line.to,
    ),
  ]);
}
/** The next or the last difference from where the cursor is, opened. Around the end it starts over. */
export function goToChange(view: EditorView, step: 1 | -1): boolean {
  const { list, open } = view.state.field(marksField);
  if (list.length === 0) return false;
  const here = open ?? view.state.doc.lineAt(view.state.selection.main.head).from;
  const next =
    step === 1
      ? (list.find((m) => m.from > here) ?? list[0]!)
      : (list.findLast((m) => m.from < here) ?? list[list.length - 1]!);
  view.dispatch({
    selection: { anchor: next.from },
    effects: [openAt.of(next.from), EditorView.scrollIntoView(next.from, { y: 'center' })],
  });
  view.focus();
  return true;
}

// Who wrote a line

interface Written {
  id: string;
  title: string;
  author: string;
  at: string;
}
class By extends RangeValue {
  constructor(readonly who: Written) {
    super();
  }
  override eq(other: By) {
    return other.who.id === this.who.id;
  }
}
const setBlame = StateEffect.define<RangeSet<By>>();
const showBy = StateEffect.define<number | null>();
const blameField = StateField.define<{ lines: RangeSet<By>; at: number | null }>({
  create: () => ({ lines: RangeSet.empty, at: null }),
  update(value, tr) {
    let { lines, at } = value;
    if (tr.docChanged) lines = lines.map(tr.changes);
    if (tr.docChanged || tr.selection) at = null;
    for (const effect of tr.effects) {
      if (effect.is(setBlame)) lines = effect.value;
      if (effect.is(showBy)) at = effect.value;
    }
    return lines === value.lines && at === value.at ? value : { lines, at };
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => {
      const { lines, at } = state.field(field);
      if (at === null || at > state.doc.length || markAt(state, at)) return Decoration.none;
      const line = state.doc.lineAt(at);
      const cursor = lines.iter(line.from);
      if (!cursor.value || cursor.from !== line.from || line.length === 0) return Decoration.none;
      return Decoration.set([
        Decoration.widget({ widget: new Wrote(cursor.value.who), side: 3 }).range(line.to),
      ]);
    }),
});
class Wrote extends WidgetType {
  constructor(readonly who: Written) {
    super();
  }
  override eq(other: Wrote) {
    return other.who.id === this.who.id;
  }
  override toDOM() {
    const { id, title, author, at } = this.who;
    const words = document.createElement('button');
    words.type = 'button';
    words.tabIndex = -1;
    words.className = 'cm-gitBy';
    words.textContent = `${author}, ${sayWhen(at).replace(/^(Just|Today|Yesterday)/, (w) => w.toLowerCase())}: ${title}`;
    words.title = 'See this commit';
    words.addEventListener('mousedown', (e) => e.preventDefault());
    words.addEventListener('click', () => showCommit(id));
    return words;
  }
  override ignoreEvent() {
    return true;
  }
}

/** The text of a file in the last commit, or null when it isn't in there. */
async function lastCommitted(path: ProjectPath): Promise<string | null> {
  const { git } = useGit.getState();
  if (git.kind !== 'ready' || !git.head) return null;
  const file = git.files.find((f) => f.path === path);
  // In a clash the file holds both sides, and git's marks say enough.
  if (file?.clash || file?.chosen === 'added' || file?.open === 'new') return null;
  const { before } = await api.git.change(path, file?.chosen ? 'chosen' : 'open');
  return before?.replace(/\r\n?/g, '\n') ?? null;
}
/** Changes only when the text in the last commit can be another one. */
const keyFor = (path: ProjectPath) => {
  const { git } = useGit.getState();
  if (git.kind !== 'ready') return git.kind;
  const file = git.files.find((f) => f.path === path);
  return [git.head, file?.chosen ?? '', file?.open === 'new', Boolean(file?.clash)].join(' ');
};
const follow = (path: ProjectPath) =>
  ViewPlugin.fromClass(
    class {
      private key = '';
      private gone = false;
      private typing: ReturnType<typeof setTimeout> | undefined;
      private resting: ReturnType<typeof setTimeout> | undefined;
      private blamed = '';
      private stops: Array<() => void>;
      constructor(private view: EditorView) {
        this.stops = [
          useGit.subscribe(() => this.look()),
          useSettings.subscribe((now, before) => now.git.blame !== before.git.blame && this.rest()),
        ];
        // An editor that's still being made can't be written to.
        queueMicrotask(() => {
          this.look();
          this.rest();
        });
      }
      private look() {
        const key = keyFor(path);
        if (key === this.key || this.gone) return;
        this.key = key;
        lastCommitted(path)
          .catch(() => null)
          .then((base) => {
            if (this.gone || key !== this.key || base === this.view.state.field(marksField).base) return;
            this.view.dispatch({ effects: setBase.of(base) });
          });
      }
      private rest() {
        clearTimeout(this.resting);
        if (this.gone) return;
        if (!useSettings.getState().git.blame) {
          if (this.view.state.field(blameField).at !== null) this.view.dispatch({ effects: showBy.of(null) });
          return;
        }
        this.resting = setTimeout(() => void this.sayWho(), 350);
      }
      private async sayWho() {
        const { git } = useGit.getState();
        if (git.kind !== 'ready' || !git.head) return;
        if (this.blamed !== git.head) {
          const { head } = git;
          const [list, disk] = await Promise.all([
            api.git.blame(path).catch(() => []),
            api.files.read(path).catch(() => null),
          ]);
          const { doc } = this.view.state;
          // The answer is about the file on the disk. With other text here the lines would be wrong.
          if (this.gone || disk?.text !== doc.toString()) return;
          this.blamed = head;
          const ranges = list.flatMap(({ line, lines, ...who }) =>
            Array.from({ length: lines }, (_, i) => line + i)
              .filter((n) => n >= 1 && n <= doc.lines)
              .map((n) => new By(who).range(doc.line(n).from)),
          );
          this.view.dispatch({ effects: setBlame.of(RangeSet.of(ranges, true)) });
        }
        const { main } = this.view.state.selection;
        if (main.empty && this.view.hasFocus) this.view.dispatch({ effects: showBy.of(main.head) });
      }
      update(update: ViewUpdate) {
        if (update.docChanged) {
          clearTimeout(this.typing);
          this.typing = setTimeout(() => {
            if (this.gone) return;
            const { base } = this.view.state.field(marksField);
            if (base !== null) this.view.dispatch({ effects: compared.of(compare(this.view.state, base)) });
          }, 140);
        }
        if (update.docChanged || update.selectionSet || update.focusChanged) this.rest();
      }
      destroy() {
        this.gone = true;
        clearTimeout(this.typing);
        clearTimeout(this.resting);
        for (const stop of this.stops) stop();
      }
    },
  );

const look = EditorView.theme({
  '.cm-gitGutter': { width: '7px' },
  '.cm-gitGutter .cm-gutterElement': { width: '7px', padding: '0' },
  '.cm-gitBar': { width: '3px', height: '100%', cursor: 'pointer' },
  '.cm-gitBar[data-kind="added"]': { background: 'var(--added)' },
  // Not only another color: a changed line is a dashed bar, and lines that are gone leave a wedge.
  '.cm-gitBar[data-kind="changed"]': {
    width: '0',
    borderLeft: '3px dashed var(--changed)',
  },
  '.cm-gitBar[data-kind="removed"]': {
    width: '7px',
    height: '9px',
    marginTop: '-4px',
    background: 'var(--removed)',
    clipPath: 'polygon(0 0, 100% 50%, 0 100%)',
  },
  '.cm-gitPeek': {
    margin: '2px 0 4px',
    borderBlock: '1px solid var(--line-2)',
    background: 'var(--panel-2)',
    fontFamily: 'var(--font-ui, inherit)',
  },
  '.cm-gitPeek header': {
    '--mono': '0',
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    height: '32px',
    padding: '0 8px 0 14px',
    color: 'var(--ink-2)',
    fontSize: 'var(--text-s)',
  },
  '.cm-gitPeek header span': { flex: '1' },
  '.cm-gitPeek button': {
    height: '24px',
    padding: '0 8px',
    border: '0',
    borderRadius: 'var(--radius-s)',
    background: 'none',
    color: 'var(--ink-2)',
    fontSize: 'inherit',
  },
  '.cm-gitPeek button:first-of-type': { color: 'var(--accent-text)', fontWeight: '560' },
  '.cm-gitPeek button:hover': { background: 'var(--panel-3)', color: 'var(--ink)' },
  '.cm-gitPeek pre': {
    maxHeight: '280px',
    margin: '0',
    padding: '4px 14px 8px',
    overflow: 'auto',
    background: 'var(--removed-soft)',
    lineHeight: 'inherit',
  },
  '.cm-gitBy': {
    '--mono': '0',
    marginLeft: '3ch',
    padding: '0',
    border: '0',
    background: 'none',
    color: 'var(--ink-3)',
    fontSize: 'var(--text-s)',
    cursor: 'pointer',
  },
  '.cm-gitBy:hover': { color: 'var(--ink)', textDecoration: 'underline', textUnderlineOffset: '2px' },
});

addToEditor({
  id: 'git',
  make: ({ path }) => [
    marksField,
    blameField,
    // At the far edge, away from the bars between numbers and code that say what an agent did.
    Prec.highest(bars),
    follow(path),
    look,
    Prec.high(
      keymap.of([
        {
          key: 'Escape',
          run: (view) => {
            if (view.state.field(marksField).open === null) return false;
            view.dispatch({ effects: openAt.of(null) });
            return true;
          },
        },
      ]),
    ),
  ],
});

/** The editor a command from outside means: the one with the keyboard, or the one that's showing. */
export function editorInFront(): { view: EditorView; path: ProjectPath } | undefined {
  const all = openEditors().filter(({ view }) => view.state.field(marksField, false));
  return all.find(({ view }) => view.hasFocus) ?? all.find(({ view }) => view.dom.offsetParent !== null);
}

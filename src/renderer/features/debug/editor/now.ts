/** Where the program stands in this file, and what the names on the way there are worth. */
import { syntaxTree } from '@codemirror/language';
import { type EditorState, StateEffect, StateField, type Text } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { DebugValue, ProjectPath } from '../../../../shared';
import { useDebug } from '../../../state/debug';
import { useGraph } from '../../../state/graph';
import { useSettings } from '../../../state/settings';
import { currentSession } from '../actions';
import { askAboutStop } from '../ask';
import { frameNow, hasChanged, useLook, wayTo } from '../look';
import { cut, plainly } from '../words';

interface Shown {
  name: string;
  value: string;
  changed: boolean;
}
export interface Now {
  /** Where the line it stands on begins. */
  at: number | null;
  /** The line it came from, in a function further out that somebody picked. */
  caller: number | null;
  error: string | null;
  /** By where the line begins. */
  values: Map<number, Shown[]>;
}
const nowhere: Now = { at: null, caller: null, error: null, values: new Map() };
const setNow = StateEffect.define<Now>();

export const nowField = StateField.define<Now>({
  create: () => nowhere,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setNow)) return effect.value;
    if (!tr.docChanged || value === nowhere) return value;
    const move = (pos: number | null) =>
      pos === null ? null : tr.newDoc.lineAt(tr.changes.mapPos(pos, 1)).from;
    // The values are of the text as it ran. Once that changes they'd stand beside the wrong words.
    return { ...value, at: move(value.at), caller: move(value.caller), values: new Map() };
  },
});

class Values extends WidgetType {
  constructor(readonly list: Shown[]) {
    super();
  }
  override eq(other: Values) {
    return JSON.stringify(other.list) === JSON.stringify(this.list);
  }
  override toDOM() {
    const row = document.createElement('span');
    row.className = 'cm-values';
    row.setAttribute('aria-hidden', 'true');
    for (const { name, value, changed } of this.list) {
      const one = document.createElement('span');
      if (changed) one.dataset.changed = 'true';
      const label = document.createElement('i');
      label.textContent = name;
      one.append(label, value);
      row.append(one);
    }
    return row;
  }
  override ignoreEvent() {
    return false;
  }
}
class Trouble extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override eq(other: Trouble) {
    return other.text === this.text;
  }
  override toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'cm-trouble';
    // Long lines make the text wider than the window. This stays where it can be read.
    const room = view.scrollDOM.clientWidth - view.contentDOM.offsetLeft - 60;
    if (room > 0) box.style.maxWidth = `${Math.max(220, Math.min(760, room))}px`;
    const plain = plainly(this.text);
    const words = document.createElement('div');
    const first = document.createElement('p');
    first.textContent = plain ?? cut(this.text.split('\n')[0] ?? '', 300);
    words.append(first);
    if (plain) {
      const exact = document.createElement('code');
      exact.textContent = cut(this.text.split('\n')[0] ?? '', 300);
      words.append(exact);
    }
    const ask = document.createElement('button');
    ask.type = 'button';
    ask.textContent = 'Ask your agent about this';
    ask.addEventListener('mousedown', (e) => e.preventDefault());
    ask.addEventListener('click', () => askAboutStop());
    box.append(words, ask);
    const row = document.createElement('div');
    row.className = 'cm-troubleRow';
    row.append(box);
    return row;
  }
  override ignoreEvent() {
    return true;
  }
}

const nowLine = Decoration.line({ class: 'cm-nowLine' });
const errorLine = Decoration.line({ class: 'cm-nowLine cm-errorLine' });
const callerLine = Decoration.line({ class: 'cm-callerLine' });
const drawing = EditorView.decorations.compute([nowField], (state): DecorationSet => {
  const now = state.field(nowField);
  if (now === nowhere) return Decoration.none;
  const list = [];
  if (now.at !== null) {
    list.push((now.error ? errorLine : nowLine).range(now.at));
    if (now.error) {
      const end = state.doc.lineAt(now.at).to;
      list.push(Decoration.widget({ widget: new Trouble(now.error), block: true, side: 1 }).range(end));
    }
  }
  if (now.caller !== null && now.caller !== now.at) list.push(callerLine.range(now.caller));
  for (const [pos, values] of now.values) {
    list.push(Decoration.widget({ widget: new Values(values), side: 1 }).range(state.doc.lineAt(pos).to));
  }
  return Decoration.set(list, true);
});

const WORD = /[A-Za-z_$][\w$]*/g;
/** Names in words, comments and after a dot aren't the variable of that name. */
function isName(state: EditorState, from: number): boolean {
  const before = state.sliceDoc(Math.max(0, from - 1), from);
  if (before === '.') return false;
  const node = syntaxTree(state).resolveInner(from, 1);
  return !/String|Comment|Property|JSXText|JSXIdentifier|Type|Attribute/.test(node.name);
}
const LONGEST = 40;
const MOST = 110;
/** Each name once, where it first shows up, and again on the line where the program stands. */
export function valuesBeside(
  state: EditorState,
  names: ReadonlyMap<string, Shown>,
  from: number,
  to: number,
): Map<number, Shown[]> {
  const beside = new Map<number, Shown[]>();
  const said = new Set<string>();
  for (let number = Math.max(1, from); number <= Math.min(to, state.doc.lines); number++) {
    const line = state.doc.line(number);
    const list: Shown[] = [];
    let room = MOST;
    for (const match of line.text.matchAll(WORD)) {
      const [name] = match;
      const shown = names.get(name);
      if (!shown || list.includes(shown) || (said.has(name) && number !== to)) continue;
      if (!isName(state, line.from + match.index)) continue;
      said.add(name);
      room -= name.length + shown.value.length + 2;
      if (room < 0 && list.length > 0) break;
      list.push(shown);
    }
    if (list.length > 0) beside.set(line.from, list);
  }
  return beside;
}

const startOf = (doc: Text, line: number) => doc.line(Math.max(1, Math.min(doc.lines, line))).from;
/** Everything this file has to show about the program that's on the screen. */
function nowIn(state: EditorState, path: ProjectPath): Now {
  const session = currentSession();
  const paused = session?.state === 'paused' ? session.paused : undefined;
  const look = useLook.getState();
  const lingers = !paused && look.sessionId !== null && session?.state !== 'ended';
  const { doc } = state;
  const top = look.frames.find((f) => f.from === 'project');
  const frame = frameNow(look);
  // Right after it stopped, the way here isn't known yet, but the place is.
  const at = paused?.at ?? (lingers ? top : undefined);
  if (!at) return nowhere;
  const now: Now = { ...nowhere };
  if (at.path === path) {
    now.at = startOf(doc, at.line);
    if (paused?.why === 'exception') now.error = paused.text ?? 'It stopped at an error.';
  }
  const known =
    look.sessionId === session?.id && (lingers || (top?.line === at.line && top.path === at.path));
  if (!known || !frame || frame.path !== path) return now.at === null ? nowhere : now;
  if (frame !== top) now.caller = startOf(doc, frame.line);

  if (useSettings.getState().debug.values && !lingers) {
    const names = new Map<string, Shown>();
    for (const scope of look.scopes) {
      if (!scope.open) continue;
      for (const value of look.inside[scope.ref]?.values ?? []) {
        if (names.has(value.name) || !worthShowing(value)) continue;
        const way = wayTo(frame, scope.name, value.name);
        names.set(value.name, {
          name: value.name,
          value: cut(value.value, LONGEST),
          changed: hasChanged(look, way, value.value),
        });
      }
    }
    const range = frame.symbolId ? useGraph.getState().graph.symbols[frame.symbolId]?.range : undefined;
    const from = range && range.start.line <= frame.line ? range.start.line : frame.line - 30;
    now.values = valuesBeside(state, names, from, frame.line);
  }
  return now;
}
const worthShowing = (value: DebugValue) =>
  !value.lazy && value.value !== '' && !/^(function|class)$/i.test(value.type ?? '') && value.name !== 'this';

const watcher = (path: ProjectPath) =>
  ViewPlugin.fromClass(
    class {
      private readonly stops: Array<() => void>;
      private waiting = false;
      private over = false;
      constructor(private view: EditorView) {
        const again = () => this.soon();
        this.stops = [
          useDebug.subscribe((s, b) => (s.sessions !== b.sessions || s.current !== b.current) && again()),
          useLook.subscribe(again),
          useSettings.subscribe((s, b) => s.debug !== b.debug && again()),
        ];
        again();
      }
      private soon() {
        if (this.waiting) return;
        this.waiting = true;
        queueMicrotask(() => {
          this.waiting = false;
          if (this.over) return;
          const next = nowIn(this.view.state, path);
          const old = this.view.state.field(nowField, false);
          if (next === nowhere && old === nowhere) return;
          this.view.dispatch({ effects: setNow.of(next) });
        });
      }
      update(update: ViewUpdate) {
        // The language arrives a moment after the text. Then it's clear which words are names.
        const { state, startState } = update;
        const read = syntaxTree(state) !== syntaxTree(startState) && !update.docChanged;
        if (read && state.field(nowField, false)?.at != null) this.soon();
      }
      destroy() {
        this.over = true;
        for (const stop of this.stops) stop();
      }
    },
  );

export const now = (path: ProjectPath) => [nowField, drawing, watcher(path)];

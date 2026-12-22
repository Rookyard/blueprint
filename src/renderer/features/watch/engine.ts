/**
 * Watches every agent, whether or not the panel is open, and keeps one place to show.
 * Screens read `useWatch`. Nothing here draws anything.
 */
import { create } from 'zustand';
import type { AgentSession, ChatItem, Focus, ProjectPath, SymbolNode, ToolKind } from '../../../shared';
import { baseName } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { settingsNow } from '../../state/settings';
import { fits } from '../../workspace/room';
import { openView, togglePanel, useWorkspace } from '../../workspace/store';
import { Follower, type Spot } from './follower';
import { apart, boxAround, lineRange, locate, locateFinished, type Place } from './locate';
import type { Step } from './steps';

export interface Scene {
  sessionId: string;
  agentId: string;
  doing: ToolKind;
  title: string;
  /** Null while the agent is on something that isn't a file, such as a command. */
  place: Place | null;
  /** The command on screen, when there's no place. */
  command?: string;
  /** The file as the agent is writing it. Missing means: as it's saved. */
  text?: string;
  before?: string | null;
  /** Everything in that text, also what isn't saved yet. */
  boxes?: SymbolNode[];
  /** The edit is in, so nothing more gets typed here. */
  finished: boolean;
  /** It came in one go: this agent doesn't show its typing. */
  whole?: boolean;
}

interface WatchState {
  scene: Scene | null;
  /** Where every agent is, also the ones that aren't on screen. By conversation. */
  at: Record<string, Scene>;
  /** Where the view was before this place. */
  from: Scene | null;
  /** Goes up with every move, so screens know when to slide. */
  moves: number;
  /** Places the agent went through too quickly to show. */
  passing: number;
  /** A conversation's id, or `latest` for whoever moved last. */
  follow: string;
  /** The person is doing something else, so the view holds still. */
  held: boolean;
  /** An earlier step the person is looking at. */
  back: Step | null;
  /** The turn that's being played again. */
  replaying: string | null;
}
export const useWatch = create<WatchState>(() => ({
  scene: null,
  at: {},
  from: null,
  moves: 0,
  passing: 0,
  follow: 'latest',
  held: false,
  back: null,
  replaying: null,
}));

const follower = new Follower<Scene>({
  onMove: (spot, from) =>
    useWatch.setState((s) => ({ scene: spot.value, from: from?.value ?? null, moves: s.moves + 1 })),
  onUpdate: (spot) => useWatch.setState({ scene: spot.value }),
  onPassing: (passing) => useWatch.setState({ passing }),
});

interface Before {
  path: ProjectPath;
  text: string | null;
  boxes: SymbolNode[];
}
type Sight = Focus & { before?: string | null; finished?: boolean };

const parse = (path: ProjectPath, text: string): Promise<SymbolNode[]> =>
  api.graph.parseText(path, text).catch(() => []);
export const readText = (path: ProjectPath): Promise<string | null> =>
  api.files.read(path).then(
    (file) => file.text,
    () => null,
  );

/** Between two looks at a file that's being written: while it's on screen, and while it isn't. */
const REST = 60;
const REST_UNSEEN = 400;

/** One conversation's place. Reading a draft takes a moment, so only the newest one waits in line. */
class Eye {
  private before: Before | null = null;
  private waiting: Sight | null = null;
  private busy = false;
  private last: Spot<Scene> | null = null;
  /** The file this agent was seen typing in. */
  private typing: ProjectPath | null = null;
  private wake: (() => void) | null = null;

  constructor(private sessionId: string) {}

  look(sight: Sight) {
    this.waiting = sight;
    if (!this.busy) void this.work();
    else if (this.isNews(sight)) this.wake?.();
  }
  /** More of the same file can wait a little. Anything else is worth seeing right away. */
  private isNews = ({ finished, draft, path }: Sight) =>
    Boolean(finished) || draft === undefined || path !== this.typing;
  stop() {
    this.waiting = null;
    this.wake?.();
    this.last = null;
    this.before = null;
  }
  private async work() {
    this.busy = true;
    while (this.waiting) {
      const sight = this.waiting;
      this.waiting = null;
      const began = performance.now();
      const scene = await this.sceneFor(sight);
      if (eyes.get(this.sessionId) !== this) break;
      this.last = { sessionId: this.sessionId, key: this.keyFor(scene), value: scene };
      useWatch.setState((s) => ({ at: { ...s.at, [this.sessionId]: scene } }));
      follower.see(this.last);
      const isNext = this.waiting !== null && this.isNews(this.waiting);
      if (this.typing && !isNext) await this.rest(performance.now() - began);
    }
    this.busy = false;
  }
  /** Each look reads the whole file again, up to thirty times a second. In a long one that adds up. */
  private async rest(took: number) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.max(watchShowing() ? REST : REST_UNSEEN, took * 2));
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    this.wake = null;
  }

  private async sceneFor(sight: Sight): Promise<Scene> {
    const { sessionId, agentId, doing, title, path } = sight;
    const base: Scene = { sessionId, agentId, doing, title, place: null, finished: Boolean(sight.finished) };
    if (!path) {
      // Thinking or searching has nothing to show, so the code stays where it is.
      if (doing === 'run') return { ...base, command: title };
      if (!this.last) return base;
      return { ...this.last.value, doing, title };
    }
    if (sight.draft === undefined) {
      const known = this.last?.value;
      const same = known?.text !== undefined && known.place?.path === path;
      if (same && (!sight.symbolId || sight.symbolId === known.place?.symbolId)) {
        return { ...known, doing, title };
      }
      return { ...base, place: placeInProject(sight) };
    }
    let before = this.before;
    if (sight.before !== undefined) {
      if (before?.path !== path || before.text !== sight.before) {
        before = { path, text: sight.before, boxes: sight.before ? await parse(path, sight.before) : [] };
      }
    } else if (before?.path !== path) {
      const text = await readText(path);
      before = { path, text, boxes: text ? await parse(path, text) : [] };
    }
    const draft = sight.finished ? sight.draft : apart(before.text, sight.draft);
    const afterBoxes = await parse(path, draft);
    const input = {
      path,
      before: before.text,
      after: draft,
      beforeBoxes: before.boxes,
      afterBoxes,
      symbolId: sight.symbolId,
    };
    const place = sight.finished ? locateFinished(input) : locate(input);
    // The next edit in this file starts from here.
    this.before = sight.finished ? { path, text: draft, boxes: afterBoxes } : before;
    const whole = Boolean(sight.finished) && this.typing !== path;
    this.typing = sight.finished ? null : path;
    return { ...base, place, text: draft, before: before.text, boxes: afterBoxes, whole };
  }

  private keyFor(scene: Scene): string {
    const { place } = scene;
    if (!place) return `${this.sessionId}|${scene.doing}|${scene.title}`;
    const was = this.last?.value.place;
    if (this.last && was && was.path === place.path) {
      if (was.symbolId === place.symbolId) return this.last.key;
      // First only "somewhere in this file", now the function got its name. Same place, better known.
      const { start, end } = place.range;
      const inside = was.changed && was.changed.start.line <= end.line && was.changed.end.line >= start.line;
      if (!was.symbolId && place.symbolId && inside) return this.last.key;
    }
    return `${this.sessionId}|${place.symbolId ?? place.path}`;
  }
}
const eyes = new Map<string, Eye>();

/** A place in the saved project, from what the agent said about it. */
export function placeInProject(at: Pick<Focus, 'path' | 'symbolId' | 'range'>): Place | null {
  const { graph } = useGraph.getState();
  const path = at.path;
  if (!path) return null;
  const file = graph.files[path];
  const boxes = (file?.symbols ?? []).map((id) => graph.symbols[id]).filter((s) => s !== undefined);
  const box =
    (at.symbolId ? graph.symbols[at.symbolId] : undefined) ??
    (at.range ? boxAround(boxes, at.range.start.line) : null);
  if (box && box.kind !== 'file') {
    return {
      path,
      symbolId: box.id,
      name: box.name,
      kind: box.kind,
      range: lineRange(box.range.start.line, box.range.end.line),
      changed: null,
      isNew: false,
    };
  }
  const range = at.range ?? lineRange(1, file?.lines ?? 400);
  return { path, symbolId: null, name: baseName(path), kind: null, range, changed: null, isNew: false };
}

const isBusy = (session: AgentSession | undefined) =>
  session?.status === 'working' || session?.status === 'asking';
const isWorking = (sessionId: string) => isBusy(useAgents.getState().sessions[sessionId]);
const eyeFor = (sessionId: string) => {
  const eye = eyes.get(sessionId) ?? new Eye(sessionId);
  eyes.set(sessionId, eye);
  return eye;
};

/** The request each conversation opened the panel for, so closing it means closed until the next one. */
const openedFor = new Map<string, string>();
const watchShowing = () => {
  const { right, focusMode, panes, tabs } = useWorkspace.getState();
  if (right.open && !focusMode && right.panel === 'watch') return true;
  return panes.some((p) => p.active && tabs[p.active]?.type === 'watch');
};
/** The big stage and the panel would show the same thing twice, so the chat takes the panel's place. */
export function watchBig() {
  openView('watch', {});
  const now = useWorkspace.getState();
  if (!now.right.open || now.right.panel !== 'watch') return;
  // In a small window a panel would lie over the stage.
  if (fits(innerWidth, now).rightFloats) togglePanel('right', 'watch', false);
  else togglePanel('right', 'chat', true);
}
/** Someone is in the middle of a sentence in the panel that would be covered. */
const midSentence = () => {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  if (!(el instanceof HTMLElement) || el.closest('main, aside')) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value.trim() !== '';
  return el.isContentEditable && Boolean(el.textContent?.trim());
};
/** A panel would cover the code in a small window, and focus mode means no panels at all. */
const noRoom = () => {
  const now = useWorkspace.getState();
  return now.focusMode || (typeof innerWidth === 'number' && fits(innerWidth, now).rightFloats);
};
function openByItself(sessionId: string) {
  if (!settingsNow().watch.follow || useWatch.getState().held || !useProject.getState().current) return;
  if (noRoom()) return;
  const request = useAgents.getState().items[sessionId]?.findLast((i) => i.type === 'you')?.id ?? sessionId;
  if (openedFor.get(sessionId) === request || midSentence()) return;
  openedFor.set(sessionId, request);
  if (!watchShowing()) togglePanel('right', 'watch', true);
}

function sawItems(sessionId: string, items: ChatItem[], old: ChatItem[]) {
  const known = new Map(old.map((i) => [i.id, i]));
  for (const item of items.slice(-12)) {
    const was = known.get(item.id);
    if (was === item) continue;
    if (item.type === 'you' && !was) {
      // A new request: whatever was on screen from the last one makes room.
      if (useWatch.getState().held) followAgain();
      useWatch.setState({ back: null, replaying: null });
    }
    if (item.type !== 'tool' || item.edits.length === 0) continue;
    if (item.status !== 'done' && item.status !== 'running') continue;
    if (was?.type === 'tool' && was.edits.length === item.edits.length && was.status === item.status)
      continue;
    const agentId = useAgents.getState().sessions[sessionId]?.agentId ?? '';
    for (const edit of item.edits) {
      openByItself(sessionId);
      eyeFor(sessionId).look({
        sessionId,
        agentId,
        at: item.at,
        doing: 'edit',
        title: item.title,
        path: edit.path,
        symbolId: symbolIn(sessionId, edit.path),
        draft: edit.after,
        before: edit.before,
        finished: item.status === 'done',
      });
    }
  }
}
/** The function the agent named while it was writing this file. */
const symbolIn = (sessionId: string, path: ProjectPath) => {
  const focus = useAgents.getState().focus[sessionId];
  return focus?.path === path ? focus.symbolId : undefined;
};

export function followAgain() {
  useWatch.setState({ held: false, back: null });
  follower.release();
}
export function followWho(who: string) {
  useWatch.setState({ follow: who, back: null, held: false, replaying: null });
  follower.release();
  follower.choose(who);
}
export function holdStill() {
  if (useWatch.getState().held) return;
  follower.hold();
  useWatch.setState({ held: true });
}
export const lookBack = (back: Step | null) => useWatch.setState({ back, replaying: null });
export const replay = (turnId: string | null) => useWatch.setState({ replaying: turnId, back: null });

/** The person clicked, typed or scrolled in the code, the files or the tabs. */
function acted(event: Event) {
  const { scene, held } = useWatch.getState();
  if (held || !scene || !isWorking(scene.sessionId) || !settingsNow().watch.pauseWhenIAct) return;
  if (event instanceof KeyboardEvent && ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest('main, aside') || target.closest('[data-watch]') || !watchShowing()) return;
  holdStill();
}

/** Its turn is over. Held still for that one, the view would never find its way to those still at work. */
function finished(sessionId: string) {
  follower.idle(sessionId);
  const { held, scene } = useWatch.getState();
  if (!held || scene?.sessionId !== sessionId) return;
  useWatch.setState({ held: false });
  follower.release();
}

function clearAll() {
  for (const eye of eyes.values()) eye.stop();
  eyes.clear();
  openedFor.clear();
  follower.clear();
  follower.choose('latest');
  useWatch.setState(useWatch.getInitialState(), true);
}

/** Starts once, when the app loads. Gives back a way to stop, for tests. */
export function startWatching(): () => void {
  const stops = [
    useAgents.subscribe((now, old) => {
      if (now.focus !== old.focus) {
        for (const [id, focus] of Object.entries(now.focus)) {
          if (focus === old.focus[id]) continue;
          if (focus.doing === 'edit') openByItself(id);
          eyeFor(id).look(focus);
        }
        for (const id of Object.keys(old.focus)) if (!now.focus[id]) follower.idle(id);
      }
      if (now.items !== old.items) {
        for (const [id, items] of Object.entries(now.items)) {
          if (items !== old.items[id] && isWorking(id)) sawItems(id, items, old.items[id] ?? []);
        }
      }
      if (now.sessions !== old.sessions) {
        for (const id of Object.keys(old.sessions)) {
          const ended = isBusy(old.sessions[id]) && !isBusy(now.sessions[id]);
          // A last edit may still be on its way to the screen.
          if (ended) setTimeout(() => !isWorking(id) && finished(id), 600);
          if (now.sessions[id]) continue;
          eyes.delete(id);
          follower.idle(id);
          if (useWatch.getState().follow === id) followWho('latest');
        }
      }
    }),
    useProject.subscribe((now, old) => {
      if (now.current?.id !== old.current?.id) clearAll();
    }),
  ];
  const events = ['pointerdown', 'keydown', 'wheel'] as const;
  if (typeof document !== 'undefined') {
    for (const name of events) document.addEventListener(name, acted, { capture: true, passive: true });
    stops.push(() => {
      for (const name of events) document.removeEventListener(name, acted, { capture: true });
    });
  }
  return () => {
    for (const stop of stops) stop();
    clearAll();
  };
}

/** Where the walkthrough is, and what makes it go on. The screen part is in `Walkthrough.tsx`. */
import { create } from 'zustand';
import type { SymbolId } from '../../../shared';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { changeSettings, settingsNow } from '../../state/settings';
import { toast } from '../../ui';
import { activeTab, useWorkspace } from '../../workspace/store';
import { isAside, pickExample } from './examples';
import { filesInSight, wayTo } from './places';
import {
  codeNow,
  functionsInFront,
  goesOn,
  hasBegun,
  planFor,
  STOP_IDS,
  STOPS,
  type StopId,
  type Story,
} from './stops';

interface Tour {
  /** Null while nobody is being shown around. */
  at: StopId | null;
  /** The stops that make sense for this project. */
  stops: StopId[];
  story: Story;
  /**
   * The note is put away and only a small tag is left. `gone`: what it's about isn't on the screen
   * anymore. `busy`: the person is writing something. `waits`: something is better to look at.
   */
  folded: 'gone' | 'busy' | 'waits' | null;
  /** Goes up with every stop, so the same one twice starts fresh. */
  count: number;
}
const blank: Story = { example: null, since: 0, begun: false };
export const useTour = create<Tour>(() => ({ at: null, stops: [], story: blank, folded: null, count: 0 }));
const { getState: get, setState: set } = useTour;

/** `onNote` is set while the person walks through with the keyboard on the note. */
export const keyboard = { onNote: false };

/** It was done already when they came back to it, so it waits for the next time. */
let doneBefore = false;
/** When what the stop is about was last on the screen. */
let lastSeen: number | null = null;
let letters = 0;
/** Long enough for a view to change places. */
const GONE_AFTER = 1500;
const LETTERS = 4;

const save = (state: 'going' | 'done', step: string) => {
  const now = settingsNow().walkthrough;
  if (now.state === state && now.step === step) return;
  // Not worth a message: at worst it starts at an earlier stop next time.
  void changeSettings({ walkthrough: { state, step } }).catch(() => {});
};

/** The best one that can be pointed at. A big project doesn't fit on the sheet all at once. */
function firstExample(): SymbolId | null {
  const code = codeNow();
  const best = pickExample(code);
  const sight = best && !wayTo(best, true) ? filesInSight() : null;
  return (sight && pickExample(code, (p) => sight.has(p) && !isAside(p))) ?? best;
}
/** What the person went to is a better example than the one picked at the start. */
function exampleNow(old: SymbolId | null): SymbolId | null {
  const code = codeNow();
  const front = functionsInFront();
  if (front.length > 0) {
    const s = useWorkspace.getState();
    const asked = s.reveals[activeTab(s)?.id ?? '']?.symbolId;
    if (asked && front.includes(asked)) return asked;
    if (old && front.includes(old)) return old;
    const path = code.symbols[front[0] ?? '']?.path;
    return pickExample(code, (p) => p === path) ?? old;
  }
  const params = Object.values(useWorkspace.getState().tabs).find((t) => t.type === 'blueprint')?.params as
    | { focus?: string | null }
    | undefined;
  const focus = params?.focus;
  if (focus) {
    const files = focus.startsWith('area:')
      ? useGraph.getState().graph.areas.find((a) => a.id === focus)?.files
      : [focus.split('#')[0] ?? focus];
    const inside = new Set(files);
    if (old && inside.has(old.split('#')[0] ?? '')) return old;
    return pickExample(code, (p) => inside.has(p)) ?? old;
  }
  return old && code.symbols[old] ? old : pickExample(code);
}

function enter(id: StopId, jumped: boolean) {
  const s = get();
  const story: Story = { example: exampleNow(s.story.example), since: Date.now(), begun: false };
  const stops = planFor(story);
  const at = stops.includes(id) ? id : after(id, stops);
  if (!at) return finish();
  if (jumped) STOPS[at].show?.(story);
  doneBefore = jumped && STOPS[at].done(story);
  lastSeen = null;
  letters = 0;
  set({ at, stops, story, folded: null, count: s.count + 1 });
  save('going', at);
}
const after = (id: StopId, stops: StopId[]): StopId | undefined =>
  stops.find((other) => STOP_IDS.indexOf(other) > STOP_IDS.indexOf(id));

/** Starts, or goes on where it was. Somebody who asks for it is taken to what it's about. */
export function begin(step = '', asked = false): void {
  if (!useProject.getState().current) return;
  const id = STOP_IDS.find((known) => known === step) ?? STOP_IDS[0];
  if (asked) keyboard.onNote = true;
  set({ story: { ...blank, example: firstExample() } });
  enter(id, asked);
}
/** The project closed. The place is kept for the next time. */
export const leave = (): void => set({ at: null, folded: null, story: blank });

export function finish(skipped = false): void {
  if (!get().at) return;
  leave();
  save('done', '');
  if (skipped) {
    toast('You can see the rest whenever you like.', {
      hint: 'It\'s called "Show me around": in Settings, under You, or after a > in the box at the top.',
      stays: false,
    });
  }
}
/** The next stop, passing over what was done along the way. */
export function next(): void {
  const { at, story } = get();
  if (!at) return;
  const fresh: Story = { example: exampleNow(story.example), since: Date.now(), begun: false };
  const stops = planFor(fresh);
  let id = after(at, stops);
  while (id && STOPS[id].done(fresh)) id = after(id, stops);
  if (id) enter(id, false);
  else finish();
}
/** Straight to a stop, for someone who presses its place in the row or an arrow key. */
export function jump(id: StopId): void {
  enter(id, true);
}
export function step(by: 1 | -1): void {
  const { at, stops } = get();
  if (!at) return;
  const to = stops[stops.indexOf(at) + by];
  if (to) jump(to);
  else if (by === 1) finish();
}
/** The button on the note. */
export function act(): void {
  const { at, story } = get();
  if (!at) return;
  if (goesOn(at)) next();
  else STOPS[at].words(story).act?.run();
}
export function unfold(): void {
  const { at, story, folded } = get();
  if (!at || !folded) return;
  if (STOPS[at].waits?.(story)) {
    next();
    return;
  }
  if (!STOPS[at].find(story)) STOPS[at].show?.(story);
  lastSeen = null;
  letters = 0;
  set({ folded: null });
}
/** Someone is writing. A note about something else would only be in the way. */
export function noteTyping(): void {
  const { at, folded } = get();
  if (!at || at === 'agent' || folded) return;
  letters += 1;
  if (letters >= LETTERS) set({ folded: 'busy' });
}

/** A few times a second: has it been done, and is what it's about still there? */
export function look(sees: boolean, now = Date.now()): void {
  const { at, story, folded } = get();
  if (!at) return;
  const stop = STOPS[at];
  if (!story.begun && hasBegun(at)) {
    set({ story: { ...story, begun: true } });
    return;
  }
  const done = stop.done(story);
  if (!done) doneBefore = false;
  else if (!doneBefore) {
    // Whoever put the note away by writing isn't following it, so it stays put away.
    next();
    if (folded === 'busy' && get().at) set({ folded });
    return;
  }
  if (stop.waits?.(story)) {
    if (!folded) set({ folded: 'waits' });
    return;
  }
  if (folded === 'waits') set({ folded: null });
  if (sees) {
    lastSeen = now;
    if (folded === 'gone') set({ folded: null });
  } else if (!folded && lastSeen !== null && now - lastSeen > GONE_AFTER) set({ folded: 'gone' });
}

/** The part of the screen that a stop is about changed, so it isn't missed right away. */
export const turned = (): void => {
  lastSeen = null;
};

/**
 * Decides when the card about a function or file is open, and for what. There is one card in the
 * whole app. Anchors cost a few event handlers each and nothing else until one of them opens.
 */
import { create } from 'zustand';
import type { ProjectPath, SymbolId } from '../../../../shared';
import { startLayer } from '../layer-start';
import { type Box, onTheWay, type Point, type Side } from './place';

export type AboutTarget = { symbolId: SymbolId } | { path: ProjectPath };
export interface Anchor {
  element: Element;
  target: AboutTarget;
  side?: Side;
  /** False where the notes are already on the screen. */
  notes?: boolean;
  /** For things that say the main points themselves: a card comes only to someone who really stays. */
  patient?: boolean;
}
interface OpenCard {
  anchor: Anchor;
  by: 'pointer' | 'keyboard';
  /** Came straight from another card, so it doesn't need to arrive. */
  swift: boolean;
  /** Goes up with every open, so the same place opened twice starts fresh. */
  count: number;
}
export const useOpenCard = create<{ open: OpenCard | null }>(() => ({ open: null }));
const now = () => useOpenCard.getState().open;

export const DELAY = 350;
export const PATIENT = 750;
/** Long enough that sweeping the pointer down a list doesn't draw a card for every row. */
const SWIFT = 50;
const LEAVE = 180;
/** A card that closed this recently still counts as "moving from one to the next". */
const RECENT = 300;
const HEADING = 110;

/** Innermost last. */
let hovered: Anchor[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let closedAt = Number.NEGATIVE_INFINITY;
let count = 0;
let overCard = false;
/** Closed on purpose while the pointer was on it: stays closed until the pointer leaves. */
let dismissed: Element | null = null;
let focused: Anchor | null = null;
let focusEvent: Event | null = null;
let returnTo: HTMLElement | null = null;

let point: Point & { at: number } = { x: 0, y: 0, at: 0 };
let exit: Point | null = null;
/** Where the pointer last really moved to. */
let moved: Point | null = null;
/**
 * The thing came to the pointer and not the other way round: the blueprint went into a box, a list
 * scrolled. Nobody asked about it, so its card waits until the pointer moves.
 */
let still = false;
let cardBox: () => Box | null = () => null;
/** The host says where its card is and how to start it. */
export function connectHost(host: { box: () => Box | null }) {
  cardBox = host.box;
}

function later(ms: number, run: () => void) {
  clearTimeout(timer);
  timer = setTimeout(run, ms);
}
function show(anchor: Anchor, by: OpenCard['by'], swift: boolean) {
  if (!anchor.element.isConnected) return;
  clearTimeout(timer);
  startLayer();
  exit = null;
  if (!now()) listen(true);
  if (by === 'keyboard') returnTo = document.activeElement as HTMLElement | null;
  count += 1;
  useOpenCard.setState({ open: { anchor, by, swift, count } });
}
export function closeCard(options: { returnFocus?: boolean } = {}): void {
  clearTimeout(timer);
  const open = now();
  if (!open) return;
  listen(false);
  closedAt = performance.now();
  overCard = false;
  exit = null;
  useOpenCard.setState({ open: null });
  if (options.returnFocus && open.by === 'keyboard' && returnTo?.isConnected) returnTo.focus();
  returnTo = null;
}
/** Closes and stays closed until the pointer has left this place. */
function dismiss(returnFocus = false) {
  dismissed = hovered.at(-1)?.element ?? null;
  closeCard({ returnFocus });
  closedAt = Number.NEGATIVE_INFINITY;
}

/** Looks at where the pointer is and moves toward the right card, or none. */
function settle() {
  const open = now();
  if (open?.by === 'keyboard') return;
  const want = hovered.at(-1);
  if (want && want.element === dismissed) return clearTimeout(timer);
  if (want && still && !open) return clearTimeout(timer);
  if (overCard || (want && open?.anchor.element === want.element)) return clearTimeout(timer);
  if (open && isHeading()) return later(HEADING, settle);
  if (want) {
    const swift = Boolean(open) || performance.now() - closedAt < RECENT;
    return later(swift ? SWIFT : want.patient ? PATIENT : DELAY, () => show(want, 'pointer', swift));
  }
  if (open) later(LEAVE, () => (isHeading() ? settle() : closeCard()));
  else clearTimeout(timer);
}
function isHeading() {
  const box = cardBox();
  return Boolean(box && exit && performance.now() - point.at < HEADING && onTheWay(exit, point, box));
}

type PointerLike = { clientX: number; clientY: number; buttons: number; pointerType: string };
export function pointerEnter(anchor: Anchor, event: PointerLike): void {
  if (event.pointerType === 'touch' || event.buttons !== 0) return;
  hovered = [...hovered.filter((a) => a.element !== anchor.element && a.element.isConnected), anchor];
  // When the pointer moves in, this comes before the move itself, so the places differ.
  still = moved?.x === event.clientX && moved.y === event.clientY;
  point = { x: event.clientX, y: event.clientY, at: performance.now() };
  settle();
}
export function pointerLeave(element: Element, event: PointerLike): void {
  hovered = hovered.filter((a) => a.element !== element);
  if (dismissed === element) dismissed = null;
  if (now()?.anchor.element === element) {
    exit = { x: event.clientX, y: event.clientY };
    point = { ...exit, at: performance.now() };
  }
  settle();
}
/** Pressing the thing means "take me there", so the card gets out of the way. */
export function pointerPress(): void {
  clearTimeout(timer);
  dismissed = hovered.at(-1)?.element ?? null;
  if (now()?.by === 'pointer') dismiss();
}
/** The thing went away, or became about something else. */
export function forget(element: Element): void {
  hovered = hovered.filter((a) => a.element !== element);
  if (focused?.element === element) focused = null;
  if (now()?.anchor.element === element) closeCard();
}
/** Everything on the screen that has a card, by its element. */
const anchors = new WeakMap<Element, () => Anchor>();
export function registerAnchor(element: Element, read: () => Anchor): void {
  anchors.set(element, read);
}
/** Focus bubbles: with one anchor inside another, the inner one hears it first and keeps it. */
export function noteFocus(anchor: Anchor, event: Event): void {
  if (event === focusEvent) return;
  focusEvent = event;
  focused = anchor;
}
/**
 * What the keyboard is on: the anchor itself, the one around it, or the one inside it, as with a
 * row or box that takes the focus for its contents. Otherwise the last one that had the focus.
 */
function underKeyboard(): Anchor | null {
  const active = document.activeElement;
  const element = active?.closest('[data-about]') ?? active?.querySelector('[data-about]');
  const read = element && active !== document.body ? anchors.get(element) : undefined;
  return read?.() ?? (focused?.element.isConnected ? focused : null);
}
export const canOpenByKeyboard = (): boolean => underKeyboard() !== null;
export function openByKeyboard(anchor: Anchor | null = underKeyboard()): boolean {
  if (inCard(document.activeElement)) return true;
  if (!anchor?.element.isConnected) return false;
  show(anchor, 'keyboard', Boolean(now()));
  return true;
}
export function cardEnter(): void {
  overCard = true;
  exit = null;
  settle();
}
export function cardLeave(event: PointerLike): void {
  overCard = false;
  point = { x: event.clientX, y: event.clientY, at: performance.now() };
  settle();
}

/** Only while a card is open. */
const inCard = (target: EventTarget | null) =>
  target instanceof Element && Boolean(target.closest('[data-about-card]'));
const onMove = (event: PointerEvent) => {
  if (inCard(event.target)) return;
  point = { x: event.clientX, y: event.clientY, at: performance.now() };
};
const onDown = (event: Event) => {
  if (!inCard(event.target)) dismiss();
};
const onKey = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    dismiss(true);
  } else if (
    now()?.by === 'pointer' &&
    !inCard(event.target) &&
    !['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)
  ) {
    // Typing somewhere else: the card would only be in the way.
    dismiss();
  }
};
const onBlur = () => dismiss();
function listen(on: boolean) {
  const change = on ? window.addEventListener : window.removeEventListener;
  change.call(window, 'pointermove', onMove as EventListener, true);
  change.call(window, 'pointerdown', onDown, true);
  change.call(window, 'wheel', onDown, { capture: true, passive: true });
  change.call(window, 'keydown', onKey as EventListener, true);
  change.call(window, 'blur', onBlur);
}

window.addEventListener(
  'pointermove',
  (event) => {
    moved = { x: event.clientX, y: event.clientY };
    if (!still) return;
    still = false;
    settle();
  },
  { capture: true, passive: true },
);

/** For tests. */
export function resetHover(): void {
  moved = null;
  still = false;
  closeCard();
  clearTimeout(timer);
  hovered = [];
  dismissed = null;
  focused = null;
  closedAt = Number.NEGATIVE_INFINITY;
}

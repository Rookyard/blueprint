/**
 * Where something that opens came from, so a wire can run from there. It's the thing that was pressed
 * a moment ago, or nothing at all when it was opened with a shortcut or by the app itself.
 */
interface Pressed {
  element: Element;
  /** Under the right mouse button there's no button, only a place. */
  point: { x: number; y: number } | null;
  at: number;
  /** What the dialog around it was opened from. That's next when the dialog goes and another comes. */
  before: From | null;
}
export type From = Pick<Pressed, 'element' | 'point'>;

/** Longer ago than this, it's about something else. Saving and asking first may take a moment. */
const LATELY = 3000;
const PRESSABLE =
  'button, a, summary, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="option"], [role="treeitem"], [role="tab"], [role="link"], [data-box]';
let pressed: Pressed | null = null;
/** What the topmost dialog came from. */
let latest: From | null = null;

const inDialog = (element: Element) => element.closest('[role="dialog"]') !== null;
function press(target: EventTarget | null, point: Pressed['point'] = null) {
  const from = target instanceof Element ? target : null;
  // What's in a menu leaves with it, so the wire starts where the menu did.
  if (from?.closest('[role="menu"]')) {
    if (pressed) pressed = { ...pressed, at: performance.now() };
    return;
  }
  const element = point ? from : from?.closest(PRESSABLE);
  pressed = element
    ? { element, point, at: performance.now(), before: inDialog(element) ? latest : null }
    : null;
}
if (typeof document !== 'undefined') {
  const options = { capture: true, passive: true };
  document.addEventListener('pointerdown', (e) => e.button === 0 && press(e.target), options);
  document.addEventListener(
    'contextmenu',
    (e) => press(e.target, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null),
    options,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      // What comes after something was closed has nothing to do with the button that opened it.
      if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Escape') pressed = null;
      else press(document.activeElement);
    },
    options,
  );
}

const there = ({ element }: From) =>
  element.isConnected && element.getClientRects().length > 0 && element.checkVisibility?.() !== false;

/** Asked once, when it opens. */
export function openedFrom(now = performance.now()): From | null {
  const last = pressed && now - pressed.at < LATELY ? pressed : null;
  const from = [last, last?.before].find((one) => one && there(one)) ?? null;
  latest = from;
  return from;
}
export function rectOf({ element, point }: From): DOMRect {
  return point ? new DOMRect(point.x, point.y, 0, 0) : element.getBoundingClientRect();
}

export interface Run {
  /** Where the wire starts and where it arrives. */
  start: { x: number; y: number };
  end: { x: number; y: number };
  /** The side of the box it goes into. */
  side: 'left' | 'right' | 'top' | 'bottom';
  path: string;
}
/** Less room than this and a wire is only a blot. From the side it also has to go up or down in it. */
const ROOM = 18;
const ROOM_BESIDE = 40;
/**
 * The way from a button to a box, like the wires in the blueprint: level out of the one, level into
 * the head of the other. Nothing when the button is under the box or right beside it.
 */
export function wireBetween(from: DOMRect, box: DOMRect, head: number): Run | null {
  const middle = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const port = box.y + head / 2;
  const level = (start: Run['start'], end: Run['end'], side: 'left' | 'right'): Run => {
    const pull = Math.max(24, Math.abs(end.x - start.x) * 0.5);
    const way = side === 'left' ? 1 : -1;
    return {
      start,
      end,
      side,
      path: `M${start.x} ${start.y}C${start.x + pull * way} ${start.y} ${end.x - pull * way} ${end.y} ${end.x} ${end.y}`,
    };
  };
  const upright = (start: Run['start'], end: Run['end'], side: 'top' | 'bottom'): Run => {
    const pull = Math.max(12, Math.abs(end.y - start.y) * 0.5);
    const way = side === 'top' ? 1 : -1;
    return {
      start,
      end,
      side,
      path: `M${start.x} ${start.y}C${start.x} ${start.y + pull * way} ${end.x} ${end.y - pull * way} ${end.x} ${end.y}`,
    };
  };
  if (box.left - from.right >= ROOM_BESIDE) {
    return level({ x: from.right, y: middle.y }, { x: box.left, y: port }, 'left');
  }
  if (from.left - box.right >= ROOM_BESIDE) {
    return level({ x: from.left, y: middle.y }, { x: box.right, y: port }, 'right');
  }
  const x = Math.max(box.left + ROOM, Math.min(box.right - ROOM, middle.x));
  if (box.top - from.bottom >= ROOM) {
    return upright({ x: middle.x, y: from.bottom }, { x, y: box.top }, 'top');
  }
  if (from.top - box.bottom >= ROOM) {
    return upright({ x: middle.x, y: from.top }, { x, y: box.bottom }, 'bottom');
  }
  return null;
}

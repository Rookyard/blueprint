/** Where the window goes when the app starts. No Electron in here, so it can be tested. */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface WindowPlace {
  /** Size and position when not maximized. */
  box: Box | null;
  maximized: boolean;
}
export const SMALLEST = { width: 860, height: 560 };
const PREFERRED = { width: 1440, height: 900 };
const TITLE_BAR = 40;
/** This much of the title bar must be on a screen, or nobody could grab the window. */
const GRAB = 120;

export function parsePlace(raw: unknown): WindowPlace {
  const value = (raw ?? {}) as { box?: Partial<Box> | null; maximized?: unknown };
  const box = value.box;
  const fine =
    box && [box.x, box.y, box.width, box.height].every((n) => typeof n === 'number' && Number.isFinite(n));
  return { box: fine ? (box as Box) : null, maximized: value.maximized === true };
}

const overlap = (a: Box, b: Box) => ({
  width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
});
const clamp = (n: number, low: number, high: number) =>
  Math.round(Math.max(low, Math.min(Math.max(low, high), n)));

/**
 * The box to open in, given the free area of each screen connected now, main screen first.
 * A window on a screen that was unplugged comes back to one that's there.
 */
export function placeWindow(saved: WindowPlace, screens: Box[]): Box {
  const main = screens[0] ?? { x: 0, y: 0, ...PREFERRED };
  const box = saved.box;
  const fitted = (size: { width: number; height: number }, screen: Box) => ({
    width: clamp(size.width, SMALLEST.width, screen.width),
    height: clamp(size.height, SMALLEST.height, screen.height),
  });
  const centered = (size: { width: number; height: number }): Box => {
    const { width, height } = fitted(size, main);
    return {
      x: Math.round(main.x + Math.max(0, main.width - width) / 2),
      y: Math.round(main.y + Math.max(0, main.height - height) / 2),
      width,
      height,
    };
  };
  if (!box) {
    // First start: roomy, with a bit of desktop around it.
    return centered({
      width: Math.min(PREFERRED.width, main.width * 0.9),
      height: Math.min(PREFERRED.height, main.height * 0.92),
    });
  }
  const bar: Box = { x: box.x, y: box.y, width: box.width, height: TITLE_BAR };
  const screen = screens.find((s) => {
    const seen = overlap(bar, s);
    return seen.width >= GRAB && seen.height >= TITLE_BAR / 2;
  });
  if (!screen) return centered(box);
  const { width, height } = fitted(box, screen);
  return {
    // A window may hang over an edge or span two screens, as long as it can be grabbed.
    x: clamp(box.x, screen.x - width + GRAB, screen.x + screen.width - GRAB),
    y: clamp(box.y, screen.y, screen.y + screen.height - TITLE_BAR),
    width,
    height,
  };
}

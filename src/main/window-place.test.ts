import { describe, expect, it } from 'vitest';
import { parsePlace, placeWindow, SMALLEST } from './window-place';

const main = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 2560, height: 1400 };
const at = (x: number, y: number, width = 1200, height = 800) => ({
  box: { x, y, width, height },
  maximized: false,
});

describe('where the window opens', () => {
  it('starts in the middle, with some desktop around it', () => {
    expect(placeWindow(parsePlace(null), [main])).toEqual({ x: 240, y: 70, width: 1440, height: 900 });
    const small = placeWindow(parsePlace(null), [{ x: 0, y: 0, width: 1366, height: 728 }]);
    expect(small.width).toBeLessThan(1366);
    expect(small.height).toBeLessThan(728);
  });
  it('returns to where it was, on either screen', () => {
    expect(placeWindow(at(100, 60), [main])).toEqual(at(100, 60).box);
    expect(placeWindow(at(2400, 200), [main, second])).toEqual(at(2400, 200).box);
  });
  it('comes back when its screen was unplugged', () => {
    const box = placeWindow(at(2400, 200), [main]);
    expect(box).toEqual({ x: 360, y: 120, width: 1200, height: 800 });
  });
  it('comes back when only a sliver could be grabbed', () => {
    expect(placeWindow(at(1900, 200), [main]).x).toBe(360);
    expect(placeWindow(at(300, -300), [main]).y).toBe(120);
    expect(placeWindow(at(300, 1039), [main]).y).toBe(120);
  });
  it('may hang over an edge as long as the title bar can be grabbed', () => {
    expect(placeWindow(at(1500, 200), [main])).toEqual(at(1500, 200).box);
    expect(placeWindow(at(-600, 200), [main])).toEqual(at(-600, 200).box);
  });
  it('fits a big window onto a smaller screen, never under the smallest size', () => {
    const laptop = { x: 0, y: 0, width: 1280, height: 680 };
    expect(placeWindow(at(0, 0, 3000, 1900), [laptop])).toEqual({ x: 0, y: 0, width: 1280, height: 680 });
    expect(placeWindow(at(10, 10, 100, 100), [main])).toMatchObject(SMALLEST);
  });
  it('works with no screens at all', () => {
    expect(placeWindow(at(0, 0), []).width).toBe(1200);
  });
});

it('reads only what makes sense', () => {
  expect(parsePlace({ box: { x: 1, y: 2, width: 900, height: 600 }, maximized: true })).toEqual({
    box: { x: 1, y: 2, width: 900, height: 600 },
    maximized: true,
  });
  for (const raw of [undefined, 'text', 4, { box: { x: 'a' } }, { box: { x: 1, y: 2, width: Number.NaN } }]) {
    expect(parsePlace(raw)).toEqual({ box: null, maximized: false });
  }
});

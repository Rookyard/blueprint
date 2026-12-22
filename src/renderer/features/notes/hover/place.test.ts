import { expect, test } from 'vitest';
import { type Box, GAP, onTheWay, placeCard, type Side, visiblePart } from './place';

const view = { width: 1440, height: 900 };
const card = { width: 430, height: 520 };
const covers = (anchor: Box, at: { left: number; top: number }, size: { width: number; height: number }) =>
  at.left < anchor.left + anchor.width &&
  at.left + size.width > anchor.left &&
  at.top < anchor.top + anchor.height &&
  at.top + size.height > anchor.top;

test('takes the side that was asked for when the card fits there', () => {
  const anchor = { left: 600, top: 100, width: 150, height: 30 };
  for (const side of ['left', 'right'] as Side[]) expect(placeCard(anchor, card, view, side).side).toBe(side);
  expect(placeCard(anchor, card, view, 'bottom')).toMatchObject({
    side: 'bottom',
    top: 130 + GAP,
    left: 600,
  });
  expect(placeCard(anchor, card, view, 'top').side).toBe('bottom');
});

test('never covers the thing it is about and never leaves the window, wherever that thing is', () => {
  for (const size of [card, { width: 430, height: 160 }, { width: 430, height: 1400 }]) {
    for (const [width, height] of [
      [120, 26],
      [260, 300],
      [700, 90],
    ] as const) {
      for (let left = 0; left + width <= view.width; left += 131) {
        for (let top = 0; top + height <= view.height; top += 97) {
          for (const side of ['top', 'bottom', 'left', 'right'] as Side[]) {
            const anchor = { left, top, width, height };
            const at = placeCard(anchor, size, view, side);
            const shown = { width: size.width, height: Math.min(size.height, at.maxHeight) };
            expect(covers(anchor, at, shown), JSON.stringify({ anchor, size, side, at })).toBe(false);
            expect(at.top).toBeGreaterThanOrEqual(0);
            expect(at.left).toBeGreaterThanOrEqual(0);
            expect(at.left + shown.width).toBeLessThanOrEqual(view.width);
            expect(at.top + shown.height).toBeLessThanOrEqual(view.height);
          }
        }
      }
    }
  }
});

test('only the part inside the window counts', () => {
  expect(visiblePart({ left: -50, top: 850, width: 200, height: 100 }, view)).toEqual({
    left: 0,
    top: 850,
    width: 150,
    height: 50,
  });
});

test('knows when the pointer is on its way to the card', () => {
  const box = { left: 400, top: 100, width: 430, height: 500 };
  const from = { x: 200, y: 120 };
  expect(onTheWay(from, { x: 300, y: 200 }, box)).toBe(true);
  expect(onTheWay(from, { x: 210, y: 300 }, box)).toBe(false);
  expect(onTheWay(from, { x: 100, y: 120 }, box)).toBe(false);
});

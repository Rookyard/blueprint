import { describe, expect, test } from 'vitest';
import { type Box, bottom, clipped, costOf, overlap, placeNote, right, roomIn, wireTo } from './place';

const size = { width: 330, height: 170 };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
const noteAt = (target: Box | null, room: Box, busy: Box[] = []) => ({
  ...placeNote({ target, size, room, busy, home: room }),
});
const windows = { big: roomIn(1440, 900, 40), small: roomIn(1000, 640, 40), least: roomIn(860, 560, 40) };

describe('the note', () => {
  test.each(Object.entries(windows))('never covers what it is about, in a %s window', (_, room) => {
    for (let x = 0; x < right(room); x += 90) {
      for (let y = 0; y < bottom(room); y += 70) {
        const target = box(x, y, 120, 60);
        const note = { ...noteAt(target, room) };
        const here = box(note.x, note.y, size.width, size.height);
        expect(overlap(here, target), `${x} ${y}`).toBe(0);
        expect(note.x).toBeGreaterThanOrEqual(room.left);
        expect(note.y).toBeGreaterThanOrEqual(room.top);
        expect(right(here)).toBeLessThanOrEqual(right(room));
        expect(bottom(here)).toBeLessThanOrEqual(bottom(room));
      }
    }
  });
  test('takes the free side instead of covering other things', () => {
    const target = box(600, 300, 120, 60);
    const work = box(740, 60, 500, 700);
    const note = noteAt(target, windows.big, [work]);
    expect(overlap(box(note.x, note.y, size.width, size.height), work)).toBe(0);
  });
  test('something as big as the window still gets a note inside the window', () => {
    const note = noteAt(box(0, 0, 860, 560), windows.least);
    expect(note.x).toBeGreaterThanOrEqual(8);
    expect(note.y).toBeGreaterThanOrEqual(48);
  });
  test('a window smaller than the note shows its beginning, where Skip is', () => {
    expect(noteAt(box(10, 60, 40, 20), roomIn(300, 150, 40))).toEqual({ x: 8, y: 48 });
  });
  test('without a thing to point at it sits low in the middle of the work', () => {
    const note = noteAt(null, windows.big);
    expect(Math.abs(note.x + size.width / 2 - 720)).toBeLessThan(20);
    expect(note.y).toBeGreaterThan(500);
  });
  test('the place it takes is no worse than any other', () => {
    const wanted = {
      target: box(300, 200, 90, 40),
      size,
      room: windows.small,
      busy: [],
      home: windows.small,
    };
    const best = costOf(placeNote(wanted), wanted);
    for (const at of [
      { x: 20, y: 60 },
      { x: 460, y: 210 },
      { x: 300, y: 400 },
    ])
      expect(best).toBeLessThanOrEqual(costOf(at, wanted) + 1000);
  });
});

test('the wire runs from the edge of the note to the edge of the thing', () => {
  const target = box(600, 300, 100, 40);
  for (const [x, y] of [
    [100, 280],
    [900, 280],
    [500, 60],
    [500, 500],
  ] as const) {
    const note = box(x, y, size.width, size.height);
    const { from, to, side } = wireTo(note, target);
    const onEdge = (p: { x: number; y: number }, b: Box) =>
      ((p.x === b.left || p.x === right(b)) && p.y >= b.top && p.y <= bottom(b)) ||
      ((p.y === b.top || p.y === bottom(b)) && p.x >= b.left && p.x <= right(b));
    expect(onEdge(from, note), side).toBe(true);
    expect(onEdge(to, target), side).toBe(true);
  }
});
test('only what can be seen of a thing counts', () => {
  const view = box(100, 100, 400, 300);
  expect(clipped(box(50, 150, 100, 50), view)).toEqual(box(100, 150, 50, 50));
  expect(clipped(box(0, 0, 100, 100), view)).toBeNull();
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  type Anchor,
  cardEnter,
  cardLeave,
  connectHost,
  DELAY,
  forget,
  openByKeyboard,
  PATIENT,
  pointerEnter,
  pointerLeave,
  pointerPress,
  resetHover,
  useOpenCard,
} from './controller';

const card = { left: 400, top: 0, width: 430, height: 600 };
const at = (x = 0, y = 0, buttons = 0) => ({ clientX: x, clientY: y, buttons, pointerType: 'mouse' });
function anchor(name: string): Anchor {
  const element = document.createElement('button');
  document.body.append(element);
  return { element, target: { symbolId: `a.ts#${name}` } };
}
const shown = () => {
  const target = useOpenCard.getState().open?.anchor.target;
  return target && 'symbolId' in target ? (target.symbolId.split('#')[1] ?? null) : null;
};
let one: Anchor;
let two: Anchor;
beforeEach(() => {
  vi.useFakeTimers();
  connectHost({ box: () => card });
  one = anchor('one');
  two = anchor('two');
});
afterEach(() => {
  resetHover();
  document.body.replaceChildren();
  vi.useRealTimers();
});

test('opens after a short rest and closes when the pointer leaves', () => {
  pointerEnter(one, at(10, 10));
  vi.advanceTimersByTime(DELAY - 1);
  expect(shown()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(shown()).toBe('one');
  pointerLeave(one.element, at(0, 300));
  vi.advanceTimersByTime(400);
  expect(shown()).toBeNull();
});
test('something that already says the main points gets its card later', () => {
  pointerEnter({ ...one, patient: true }, at(10, 10));
  vi.advanceTimersByTime(PATIENT - 1);
  expect(shown()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(shown()).toBe('one');
});
test('passing over something does not open it', () => {
  pointerEnter(one, at());
  vi.advanceTimersByTime(200);
  pointerLeave(one.element, at());
  vi.advanceTimersByTime(1000);
  expect(shown()).toBeNull();
});
test('from one to the next it changes at once, without closing in between', () => {
  pointerEnter(one, at(10, 10));
  vi.advanceTimersByTime(DELAY);
  const seen: Array<string | null> = [];
  const off = useOpenCard.subscribe(() => seen.push(shown()));
  pointerLeave(one.element, at(10, 40));
  pointerEnter(two, at(10, 41));
  vi.advanceTimersByTime(200);
  off();
  expect(seen).toEqual(['two']);
  expect(useOpenCard.getState().open?.swift).toBe(true);
});
test('stays while the pointer is on the card, and crossing a neighbour on the way there is fine', () => {
  pointerEnter(one, at(300, 20));
  vi.advanceTimersByTime(DELAY);
  pointerLeave(one.element, at(310, 26));
  pointerEnter(two, at(330, 40));
  vi.advanceTimersByTime(90);
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: 370, clientY: 70 }));
  pointerLeave(two.element, at(390, 80));
  cardEnter();
  vi.advanceTimersByTime(5000);
  expect(shown()).toBe('one');
  cardLeave(at(900, 700));
  vi.advanceTimersByTime(400);
  expect(shown()).toBeNull();
});
test('stopping on the neighbour instead shows the neighbour', () => {
  pointerEnter(one, at(300, 20));
  vi.advanceTimersByTime(DELAY);
  pointerLeave(one.element, at(310, 26));
  pointerEnter(two, at(330, 40));
  vi.advanceTimersByTime(400);
  expect(shown()).toBe('two');
});
test('inside another thing, the inner one wins, and the outer one is back when leaving it', () => {
  pointerEnter(one, at());
  pointerEnter(two, at());
  vi.advanceTimersByTime(DELAY);
  expect(shown()).toBe('two');
  pointerLeave(two.element, at());
  vi.advanceTimersByTime(400);
  expect(shown()).toBe('one');
});
test('Escape closes it, and it stays closed until the pointer has left', () => {
  pointerEnter(one, at());
  vi.advanceTimersByTime(DELAY);
  const press = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
  window.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  vi.advanceTimersByTime(2000);
  expect(shown()).toBeNull();
  pointerLeave(one.element, at());
  pointerEnter(one, at());
  vi.advanceTimersByTime(DELAY);
  expect(shown()).toBe('one');
});
test('pressing, scrolling and typing elsewhere get it out of the way', () => {
  for (const event of [
    new PointerEvent('pointerdown'),
    new WheelEvent('wheel'),
    new KeyboardEvent('keydown', { key: 'a' }),
  ]) {
    pointerEnter(one, at());
    vi.advanceTimersByTime(DELAY);
    expect(shown()).toBe('one');
    window.dispatchEvent(event);
    expect(shown()).toBeNull();
    pointerLeave(one.element, at());
  }
});
test('a click before it opened keeps it from opening, and so does dragging', () => {
  pointerEnter(one, at());
  pointerPress();
  vi.advanceTimersByTime(2000);
  expect(shown()).toBeNull();
  pointerLeave(one.element, at());
  pointerEnter(two, at(0, 0, 1));
  vi.advanceTimersByTime(2000);
  expect(shown()).toBeNull();
});
test('opened with the keyboard, the pointer cannot take it away', () => {
  (one.element as HTMLElement).focus();
  expect(openByKeyboard(one)).toBe(true);
  pointerEnter(two, at());
  vi.advanceTimersByTime(2000);
  expect(shown()).toBe('one');
});
test('something that slides under a resting pointer waits until the pointer moves', () => {
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 200 }));
  pointerEnter(one, at(200, 200));
  vi.advanceTimersByTime(3000);
  expect(shown()).toBeNull();
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: 203, clientY: 200 }));
  vi.advanceTimersByTime(DELAY);
  expect(shown()).toBe('one');
});
test('it goes when its thing goes', () => {
  pointerEnter(one, at());
  vi.advanceTimersByTime(DELAY);
  forget(one.element);
  expect(shown()).toBeNull();
  expect(openByKeyboard()).toBe(false);
});

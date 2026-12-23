// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeScreen } from '../../../field/fake-screen';
import { themes } from '../../../styles/themes';
import { FirstOpening } from './FirstOpening';

let fake: ReturnType<typeof fakeScreen>;
beforeEach(() => {
  vi.useFakeTimers();
  fake = fakeScreen();
  HTMLCanvasElement.prototype.getContext = (() => ({
    putImageData: () => {},
  })) as unknown as HTMLCanvasElement['getContext'];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function show(calm: boolean) {
  const calls: string[] = [];
  render(
    <FirstOpening
      theme={themes.day}
      calm={calm}
      place={() => ({ x: 60, y: 40, width: 400, height: 300, corner: 8 })}
      ready={() => true}
      onCovered={() => calls.push('covered')}
      onLanding={() => calls.push('landing')}
      onGone={() => calls.push('gone')}
    />,
  );
  act(() => fake.resize(600, 420));
  return calls;
}
const press = (type: 'keydown' | 'keyup', key: string, more: KeyboardEventInit = {}) =>
  act(() => void window.dispatchEvent(new KeyboardEvent(type, { key, cancelable: true, ...more })));
/** Lets the picture move on, frame by frame. */
const run = (ms: number) => {
  const now = performance.now();
  for (let t = 0; t <= ms; t += 16) {
    const next = fake.frames.at(-1);
    fake.frames.push(() => {});
    act(() => next?.(now + t));
  }
};

it('is one sentence with the way to skip it, and has the keyboard', () => {
  show(false);
  const film = screen.getByRole('dialog', { name: /short film without sound\. Press any key to skip it\.$/ });
  expect(document.activeElement).toBe(film);
  expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
  // The picture says nothing to a screen reader.
  expect(film.querySelector('canvas')?.closest('[aria-hidden="true"]')).toBeTruthy();
});
it('is skipped by a key, but not by one that belongs to the system', () => {
  const calls = show(true);
  press('keydown', 'Meta');
  press('keydown', 'Tab', { altKey: true });
  expect(calls).toEqual([]);
  press('keydown', 'Enter');
  expect(calls).toEqual(['covered', 'landing']);
  act(() => vi.advanceTimersByTime(500));
  // The key is still down. It would press something in the window.
  expect(calls).not.toContain('gone');
  press('keyup', 'Enter');
  expect(calls).toEqual(['covered', 'landing', 'gone']);
});
it("goes by itself without movement, and doesn't wait forever for a key to come up", () => {
  const calls = show(true);
  act(() => vi.advanceTimersByTime(6000));
  expect(calls.at(-1)).toBe('gone');
  cleanup();
  const again = show(true);
  press('keydown', 'x');
  act(() => vi.advanceTimersByTime(1500));
  expect(again.at(-1)).toBe('gone');
});
it('shows the whole film otherwise', () => {
  const calls = show(false);
  run(1200);
  expect(calls).toEqual([]);
});

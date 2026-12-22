// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Toasts, takeToastAway, toast } from './Toasts';
import { UiProvider } from './UiProvider';

beforeEach(() => {
  vi.useFakeTimers();
  render(
    <UiProvider>
      <button type="button">Page</button>
      <Toasts />
    </UiProvider>,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it('a message waits for whoever is on it, and gives the keyboard back', () => {
  const page = screen.getByRole('button', { name: 'Page' });
  act(() => page.focus());
  const undo = vi.fn();
  act(() => toast('Moved to the Recycle Bin', { action: { label: 'Undo', run: undo } }));
  act(() => screen.getByRole('button', { name: 'Undo' }).focus());
  pass(60_000);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(undo).toHaveBeenCalledOnce();
  pass(10);
  expect(document.activeElement).toBe(page);
});
it('a message waits under the pointer, and goes by itself after that', () => {
  act(() => toast('Saved'));
  const text = screen.getByText('Saved');
  fireEvent.pointerEnter(text.closest('div') as Element);
  pass(60_000);
  expect(screen.queryByText('Saved')).toBeTruthy();
  fireEvent.pointerLeave(text.closest('div') as Element);
  pass(4100);
  expect(screen.queryByText('Saved')).toBeNull();
});

it('a message with a key keeps its place while it counts', () => {
  const say = (progress: number) =>
    act(() => toast('Putting files back', { key: 'going', stays: true, progress }));
  say(0.2);
  const card = screen.getByText('Putting files back');
  say(0.6);
  expect(screen.getByText('Putting files back')).toBe(card);
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('0.6');
  pass(60_000);
  act(() => takeToastAway('going'));
  expect(screen.queryByText('Putting files back')).toBeNull();
});

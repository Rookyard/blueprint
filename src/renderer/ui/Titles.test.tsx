// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Titles } from './Titles';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const over = (element: Element) => fireEvent.pointerOver(element, { pointerType: 'mouse', buttons: 0 });

function Page({ title = 'src/lib/steep.ts' }) {
  return (
    <>
      <span title={title}>
        <b>steep.ts</b>
      </span>
      <i>elsewhere</i>
      <Titles />
    </>
  );
}

it('shows the words of a title itself, and gives the title back', () => {
  render(<Page />);
  const name = screen.getByTitle('src/lib/steep.ts');
  over(screen.getByText('steep.ts'));
  // The browser would show its own box for it otherwise.
  expect(name.hasAttribute('title')).toBe(false);
  expect(screen.queryByText('src/lib/steep.ts')).toBeNull();
  pass(500);
  expect(screen.getByText('src/lib/steep.ts')).toBeTruthy();
  over(screen.getByText('elsewhere'));
  expect(name.getAttribute('title')).toBe('src/lib/steep.ts');
  pass(500);
  expect(screen.queryByText('src/lib/steep.ts')).toBeNull();
});
it('says the new words when they change under the pointer', async () => {
  const { rerender } = render(<Page />);
  over(screen.getByText('steep.ts'));
  pass(500);
  rerender(<Page title="src/lib/pour.ts" />);
  await act(async () => {
    await Promise.resolve();
  });
  pass(1);
  expect(screen.getByText('src/lib/pour.ts')).toBeTruthy();
  fireEvent.keyDown(document.body, { key: 'a' });
  expect(screen.getByTitle('src/lib/pour.ts')).toBeTruthy();
  expect(screen.queryByText('src/lib/pour.ts')).toBeNull();
});

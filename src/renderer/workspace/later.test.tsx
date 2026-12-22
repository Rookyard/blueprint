// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchTheRest, later } from './later';
import { Safe } from './Safe';

afterEach(cleanup);

function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {label} {count}
    </button>
  );
}
const inSafe = (Screen: typeof Counter, label: string) => (
  <Safe name="Test">
    <Screen label={label} />
  </Safe>
);

it('draws at once when its code was fetched ahead of time', async () => {
  const load = vi.fn(async () => Counter);
  const Screen = later(load);
  fetchTheRest();
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  render(inSafe(Screen as typeof Counter, 'Now'));
  expect(screen.getByRole('button').textContent).toBe('Now 0');
});

it('opened too early, it shows up by itself and never starts over', async () => {
  let arrive = () => {};
  const Screen = later<{ label: string }>(
    () =>
      new Promise((resolve) => {
        arrive = () => resolve(Counter);
      }),
  ) as typeof Counter;
  const { rerender } = render(inSafe(Screen, 'Soon'));
  expect(screen.queryByRole('button')).toBeNull();
  arrive();
  fireEvent.click(await screen.findByRole('button'));
  rerender(inSafe(Screen, 'Still'));
  expect(screen.getByRole('button').textContent).toBe('Still 1');
});

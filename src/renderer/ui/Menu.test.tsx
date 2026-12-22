// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Menu } from './Menu';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('asks what is in it each time it opens', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  let label = 'Pin to the top';
  render(
    <Menu items={() => [{ label, run: () => {} }]}>
      <button type="button">More</button>
    </Menu>,
  );
  // Nothing draws the menu again in between.
  label = 'Take the pin out';
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  expect((await screen.findByRole('menuitem')).textContent).toBe('Take the pin out');
});

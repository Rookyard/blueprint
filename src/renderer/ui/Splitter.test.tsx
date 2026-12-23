// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { useKeptSize } from './kept-size';
import { Splitter } from './Splitter';

function Panel() {
  const [size, setSize] = useKeptSize('test', 300);
  return (
    <Splitter
      axis="x"
      label="Width"
      size={size}
      min={200}
      max={500}
      grows="forward"
      usual={300}
      onResize={setSize}
    />
  );
}
const now = () => screen.getByRole('separator', { name: 'Width' }).getAttribute('aria-valuenow');
afterEach(cleanup);

it('keeps the size for the next time, and two clicks give the usual one', async () => {
  localStorage.clear();
  const { unmount } = render(<Panel />);
  screen.getByRole('separator').focus();
  await userEvent.keyboard('{ArrowRight}{ArrowRight}');
  expect(now()).toBe('332');
  unmount();
  render(<Panel />);
  expect(now()).toBe('332');
  await userEvent.dblClick(screen.getByRole('separator'));
  expect(now()).toBe('300');
});

// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePhase } from '../app/phase';
import { useCommandBox } from './box-state';
import { CommandBox } from './CommandBox';
import { registerCommands } from './registry';

/** On a busy computer the list runs behind the letters. Here it does that until it's told to catch up. */
let catchUp = () => {};
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useDeferredValue: <T,>(value: T): T => {
      const [shown, setShown] = react.useState(value);
      catchUp = () => setShown(value);
      return shown;
    },
  };
});
afterEach(cleanup);

it('waits for its own answer when Enter comes before it, and never runs the answer to fewer letters', async () => {
  const ran: string[] = [];
  const themes = ['Theme: Day', 'Theme: Night'];
  registerCommands(
    ...themes.map((title) => ({ id: title, title, group: 'Theme', run: () => void ran.push(title) })),
  );
  usePhase.setState({ phase: 'workspace' });
  render(<CommandBox />);
  act(() => useCommandBox.getState().show('>theme'));
  const field = screen.getByRole('combobox');
  expect(screen.getAllByRole('option')[0]?.textContent).toContain('Theme: Day');
  fireEvent.change(field, { target: { value: '>theme: night' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(ran).toEqual([]);
  act(() => catchUp());
  await waitFor(() => expect(ran).toEqual(['Theme: Night']));
});

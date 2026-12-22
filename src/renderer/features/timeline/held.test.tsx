// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { ApiClient, Project } from '../../../shared';
import { connectApi } from '../../api';
import { settleEverything } from '../../app/closing';
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import './held';

afterEach(cleanup);

test('a timeline that only lives in memory is said, and asked about before leaving', async () => {
  let works = false;
  connectApi({ history: { writeHeld: async () => works } } as unknown as ApiClient);
  useProject.setState({ current: { id: 'one' } as Project });
  render(
    <UiProvider>
      <Toasts />
    </UiProvider>,
  );
  act(() => useHistory.setState({ held: true }));
  expect(screen.getByText("The timeline can't be written down right now.")).toBeTruthy();
  const leaving = settleEverything();
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Stay' }));
  expect(await leaving).toBe(false);
  const again = settleEverything();
  await screen.findByRole('dialog');
  works = true;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await again).toBe(true);
});

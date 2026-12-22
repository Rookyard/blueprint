// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { ApiClient, Moment, Project } from '../../../shared';
import { connectApi } from '../../api';
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { useWorkspace } from '../../workspace/store';
import './index';

afterEach(cleanup);

test('going back that was cut off is said once the project is there, and not in the next one', () => {
  connectApi({} as ApiClient);
  render(
    <UiProvider>
      <Toasts />
    </UiProvider>,
  );
  const words = 'Going back was cut off last time, so only some files went back.';
  const moments = [{ id: 'm1', kind: 'went-back', halfway: true, files: [] } as unknown as Moment];
  act(() => useHistory.setState({ moments }));
  expect(screen.queryByText(words)).toBeNull();
  act(() => {
    useProject.setState({ current: { id: 'one' } as Project });
    useHistory.setState({ moments: [...moments] });
  });
  expect(screen.getByText(words)).toBeTruthy();
  const tabs = Object.values(useWorkspace.getState().tabs);
  expect(tabs.map((tab) => [tab.type, tab.params])).toEqual([['timeline', { momentId: 'm1' }]]);
  act(() => useProject.setState({ current: { id: 'two' } as Project }));
  expect(screen.queryByText(words)).toBeNull();
});

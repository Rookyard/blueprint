// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ApiClient } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { useSettings } from '../../state/settings';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { goBackTo } from './actions';

/** What the editor holds, by path, and whether it can be saved. */
const typed = new Map<string, string>();
let canSave = true;
let client: ApiClient;
async function put(path: string, text: string) {
  const { hash } = await client.files.read(path);
  return (await client.files.save({ path, text, baseHash: hash })).ok;
}
vi.mock('../editor/public', () => ({
  unsavedFiles: () => [...typed.keys()],
  saveFile: async (path: string) => {
    if (!canSave) return false;
    const ok = await put(path, typed.get(path) ?? '');
    typed.delete(path);
    return ok;
  },
}));

const steep = 'src/lib/steep.ts';
const read = async (path: string) => (await client.files.read(path)).text;
beforeEach(async () => {
  client = createMemoryApi();
  connectApi(client);
  useSettings.setState({ name: 'Sam' });
  await client.projects.openSample();
  typed.clear();
  canSave = true;
  render(
    <UiProvider>
      <Toasts />
    </UiProvider>,
  );
});
afterEach(cleanup);

async function goToStart() {
  const start = (await client.history.list({})).moments.at(-1);
  let result: ReturnType<typeof goBackTo> = Promise.resolve(null);
  act(() => {
    result = goBackTo({ momentId: start?.id ?? '', side: 'after', scope: { kind: 'project' } });
  });
  const dialog = await screen.findByRole('dialog');
  return { result, dialog };
}

test('what was only typed is on the timeline before anything goes back', async () => {
  const before = await read(steep);
  await put('src/App.tsx', 'changed');
  typed.set(steep, 'only typed');
  const { result, dialog } = await goToStart();
  expect(dialog.textContent).toMatch(/What you haven't saved in steep\.ts is saved on the timeline first/);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Go back to here' }));
  const went = await result;
  expect(went?.kind).toBe('went-back');
  expect(await read(steep)).toBe(before);
  expect(await read('src/App.tsx')).not.toBe('changed');
  expect((await client.history.fileAt(went?.id ?? '', steep, 'before')).text).toBe('only typed');
});

test('staying here saves nothing, and nothing goes back when saving fails', async () => {
  typed.set(steep, 'only typed');
  const first = await goToStart();
  await userEvent.click(within(first.dialog).getByRole('button', { name: 'Stay here' }));
  expect(await first.result).toBe(null);
  expect(typed.get(steep)).toBe('only typed');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBe(null));

  canSave = false;
  const second = await goToStart();
  await userEvent.click(within(second.dialog).getByRole('button', { name: 'Go back to here' }));
  expect(await second.result).toBe(null);
  expect((await client.history.list({})).moments).toHaveLength(1);
});

test('asks again when more than the unsaved file is different', async () => {
  await put('src/App.tsx', 'changed');
  typed.set(steep, 'only typed');
  const { result, dialog } = await goToStart();
  await put('README.md', 'changed meanwhile');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Go back to here' }));
  await screen.findByText(/The project changed while you were looking/);
  await userEvent.click(screen.getByRole('button', { name: 'Stay here' }));
  expect(await result).toBe(null);
  expect(await read('README.md')).toBe('changed meanwhile');
});

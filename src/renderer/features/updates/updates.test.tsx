// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings, PRODUCT, type UpdateState } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { api, connectApi } from '../../api';
import { settingsNow, startSettings, useSettings } from '../../state/settings';
import { startUpdates, useUpdates } from '../../state/updates';
import { ThemeProvider } from '../../styles/ThemeProvider';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { allCommands } from '../../workspace/registry';
import './index';
import { UpdateMark, UpdateRows } from './public';

const page = `${PRODUCT.repository}/releases/tag/v1.1.0`;
async function start(update: UpdateState, news: Parameters<typeof createMemoryApi>[0] = {}) {
  connectApi(createMemoryApi({ settings: { setupDone: true }, update, ...news }));
  await startSettings();
  startUpdates();
  render(
    <ThemeProvider>
      <UiProvider>
        <UpdateMark />
        <main>
          <UpdateRows />
        </main>
        <Toasts />
      </UiProvider>
    </ThemeProvider>,
  );
  await waitFor(() => expect(useUpdates.getState().update).toEqual(update));
}
const mark = (name: string | RegExp) => screen.queryByRole('button', { name });
const shown = (id: string) =>
  allCommands()
    .find((c) => c.id === id)
    ?.when?.();

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  useSettings.setState(defaultSettings(), true);
  useUpdates.setState({ update: { kind: 'not-here' }, news: null, newsRead: false, wanted: false });
});

it('restarts with one press when a new version is here', async () => {
  await start({ kind: 'ready', version: '1.1.0' });
  const restart = vi.spyOn(api.updates, 'restart').mockResolvedValue();
  expect(shown('updates.restart')).toBe(true);
  await userEvent.click(await screen.findByRole('button', { name: 'Restart to update' }));
  expect(restart).toHaveBeenCalledOnce();
});

it('says nothing at the top while it looks, finds nothing, fails or gets one by itself', async () => {
  const at = new Date().toISOString();
  await start({ kind: 'looking' });
  const quiet: UpdateState[] = [
    { kind: 'not-here' },
    { kind: 'off' },
    { kind: 'newest', at },
    { kind: 'getting', version: '1.1.0', part: 0.5 },
    { kind: 'failed', why: 'The disk is full.', at, quiet: false },
  ];
  for (const update of quiet) {
    useUpdates.setState({ update });
    await waitFor(() => expect(mark(/update|get|new in/i)).toBeNull());
    expect(screen.getByRole('status').textContent).toBe('');
  }
});

it('shows how far it is only to someone who asked for it, and tells them when it fails', async () => {
  await start({ kind: 'found', version: '1.1.0', page, size: 128_000_000 });
  await userEvent.click(await screen.findByRole('button', { name: 'Get 1.1.0' }));
  expect(await screen.findByRole('button', { name: 'Getting 1.1.0, 34%' })).toBeTruthy();
  const failed: UpdateState = {
    kind: 'failed',
    why: 'The disk is full.',
    at: new Date().toISOString(),
    quiet: false,
  };
  useUpdates.setState({ update: failed });
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('The disk is full.'));
  expect(mark(/getting/i)).toBeNull();
});

it("opens the page of a version it can't install, and doesn't promise to install one", async () => {
  await start({ kind: 'by-hand', byHand: true, version: '1.1.0', page });
  const open = vi.spyOn(api.app, 'openExternal').mockResolvedValue();
  await userEvent.click(await screen.findByRole('button', { name: 'Get 1.1.0' }));
  expect(open).toHaveBeenCalledWith(page);
  expect(screen.queryByText('Install it')).toBeNull();
  expect(screen.getByRole('radio', { name: 'Tell me' }).getAttribute('aria-checked')).toBe('true');
});

it('has the setting, and leaves it out where nothing can look', async () => {
  await start({ kind: 'newest', at: new Date().toISOString() });
  await userEvent.click(screen.getByRole('radio', { name: "Don't look" }));
  await waitFor(() => expect(settingsNow().updates.mode).toBe('off'));
  useUpdates.setState({ update: { kind: 'not-here' } });
  await waitFor(() => expect(screen.queryByRole('radio')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Look now' })).toBeNull();
});

it("shows what's new once, as words and not as a web page", async () => {
  const notes =
    '## Doors\n- **Boxes** have doors\n\n<img src=x onerror="alert(1)">\n\n![spy](https://example.com/p.png)\n\n[bad](javascript:alert(1)) [more](https://example.com/)';
  await start(
    { kind: 'newest', at: new Date().toISOString() },
    { news: { version: '1.1.0', from: '1.0.0', notes } },
  );
  const open = vi.spyOn(api.app, 'openExternal').mockResolvedValue();
  await userEvent.click(await screen.findByRole('button', { name: 'New in 1.1.0' }));
  const dialog = await screen.findByRole('dialog', { name: 'New in 1.1.0' });
  expect(within(dialog).getByRole('heading', { name: 'Doors' })).toBeTruthy();
  expect(dialog.querySelector('img, script, iframe')).toBeNull();
  expect([...dialog.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
    'https://example.com/',
  ]);
  await userEvent.click(within(dialog).getByRole('link', { name: 'more' }));
  expect(open).toHaveBeenCalledWith('https://example.com/');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(mark('New in 1.1.0')).toBeNull());
  // Still there for who wants to read it again.
  expect(screen.getByText('Updated from 1.0.0')).toBeTruthy();
});

// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import type { MenuBarInput } from '../../shared';

const sent: MenuBarInput[] = [];
const heard = new Map<string, (payload: never) => void>();
vi.mock('../../shared/system', async (load) => {
  const real = await load<typeof import('../../shared/system')>();
  return { ...real, isMac: true, system: real.wordsFor('mac') };
});
vi.mock('../api', () => ({
  api: {
    app: { menuBar: async (input: MenuBarInput) => void sent.push(input) },
    on: (name: string, listener: (payload: never) => void) => {
      heard.set(name, listener);
      return () => heard.delete(name);
    },
  },
}));

const { startMenuBar } = await import('./menu-bar');
const { registerCommands } = await import('../workspace/registry');

const save = vi.fn();
const settings = vi.fn();
const pick = (id: string) => heard.get('app:command')?.({ id } as never);

beforeEach(() => {
  sent.length = 0;
  save.mockClear();
  settings.mockClear();
  document.body.innerHTML = '<input>';
  registerCommands(
    { id: 'editor.save', title: 'Save', group: 'File', keys: 'Ctrl+S', run: save },
    { id: 'settings.open', title: 'Settings', group: 'App', keys: 'Ctrl+,', run: settings },
    { id: 'go.forward', title: 'Forward', group: 'Go', keys: 'Alt+Right', run: () => {}, when: () => false },
  );
});

test('tells the menu every command with its keys as they are on a Mac, and again when more arrive', async () => {
  vi.useFakeTimers();
  const stop = startMenuBar(() => true);
  expect(sent[0]?.keys).toMatchObject({ 'editor.save': 'Ctrl+S', 'go.forward': 'Ctrl+Control+Right' });
  registerCommands({ id: 'late.one', title: 'Late', group: 'File', run: () => {} });
  vi.advanceTimersByTime(200);
  expect(sent).toHaveLength(2);
  expect(sent[1]?.keys).toHaveProperty(['late.one'], null);
  stop();
  vi.useRealTimers();
});

test('runs what is picked, by the same rules as a key', () => {
  const stop = startMenuBar(({ id }) => id !== 'editor.save');
  pick('editor.save');
  expect(save).not.toHaveBeenCalled();
  pick('settings.open');
  expect(settings).toHaveBeenCalledTimes(1);
  pick('nothing.like.it');

  // A question is open. macOS hands the menu every key that the window left alone.
  document.body.innerHTML = '<div role="alertdialog"><button>Cancel</button></div>';
  document.querySelector('button')?.focus();
  pick('settings.open');
  expect(settings).toHaveBeenCalledTimes(1);
  stop();
});

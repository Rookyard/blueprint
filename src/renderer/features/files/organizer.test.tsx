// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, FileEntry } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { startHistory } from '../../state/history';
import { startProject } from '../../state/project';
import { startSettings } from '../../state/settings';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { openView, patchTab, resetWorkspace, useWorkspace } from '../../workspace/store';
import '../editor';
import '../parts';
import './index';
import { commandById, viewType } from '../../workspace/registry';
import { Organizer } from './Organizer';
import { dropTree, useTree } from './tree';

let api: ApiClient;

beforeAll(() => {
  // There's no layout here, so everything says it's 800 pixels tall.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(260);
});
afterAll(() => vi.restoreAllMocks());
beforeEach(async () => {
  localStorage.clear();
  resetWorkspace();
  api = createMemoryApi({ settings: { name: 'Sam', setupDone: true, appearance: { motion: 'calm' } } });
  connectApi(api);
  await api.projects.openSample();
  await Promise.all([startSettings(), startProject()]);
  startHistory();
  render(
    <UiProvider>
      <Organizer />
      <Toasts />
    </UiProvider>,
  );
  await screen.findByRole('treeitem', { name: 'App.tsx' });
});
afterEach(() => {
  cleanup();
  dropTree();
});

const items = () => screen.getAllByRole('treeitem').map((item) => item.textContent);
const item = (name: string) => screen.getByRole('treeitem', { name });
const openPath = () => {
  const { tabs, panes } = useWorkspace.getState();
  const tab = tabs[panes[0]?.active ?? ''];
  return tab && { path: (tab.params as { path: string }).path, preview: tab.preview };
};
const names = async (folder: string) => (await api.files.list(folder)).map((e: FileEntry) => e.name);

describe('the organizer', () => {
  it('opens the main folder the first time, folders first', () => {
    expect(items().slice(0, 8)).toEqual([
      ...['src', 'components', 'data', 'hooks', 'lib', 'App.tsx', 'main.tsx', 'styles.css'],
    ]);
  });
  it('comes out of focus mode when a command needs it', async () => {
    for (const id of ['files.new-file', 'files.find', 'files.focus']) {
      useWorkspace.setState({ focusMode: true });
      await commandById(id)?.run();
      expect(useWorkspace.getState(), id).toMatchObject({ focusMode: false, sidebar: { open: true } });
    }
  });
  it('works with the keyboard alone', async () => {
    const user = userEvent.setup();
    await user.tab();
    while (document.activeElement?.getAttribute('role') !== 'treeitem') await user.tab();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}');
    expect(document.activeElement).toBe(item('components'));
    await user.keyboard('{ArrowRight}');
    await screen.findByRole('treeitem', { name: 'BrewLog.tsx' });
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(item('BrewLog.tsx'));
    await user.keyboard(' ');
    expect(openPath()).toEqual({ path: 'src/components/BrewLog.tsx', preview: true });
    expect(document.activeElement).toBe(item('BrewLog.tsx'));
    await user.keyboard('{Enter}');
    expect(openPath()?.preview).toBe(false);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.queryByRole('treeitem', { name: 'BrewLog.tsx' })).toBeNull();
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(item('tsconfig.json'));
    await user.keyboard('{Shift>}{ArrowUp}{ArrowUp}{/Shift}');
    expect(screen.getAllByRole('treeitem', { selected: true })).toHaveLength(3);
  });
  it('finds a file as soon as someone types, and goes back on Escape', async () => {
    const user = userEvent.setup();
    await user.click(item('main.tsx'));
    await user.keyboard('steep');
    await waitFor(() => expect(items()[0]).toBe('steep.tssrc/lib'));
    await user.keyboard('{Enter}');
    expect(openPath()?.path).toBe('src/lib/steep.ts');
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(item('main.tsx'));
    expect(items()[0]).toBe('src');
  });
  it('renames in place and checks the name while typing', async () => {
    const user = userEvent.setup();
    act(() => openView('parts', { symbolId: 'src/main.tsx#start' }));
    await user.click(item('main.tsx'));
    await user.keyboard('{F2}');
    const field = await screen.findByRole('textbox', { name: 'New name for main.tsx' });
    await user.keyboard('app');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      "There's already something called App.tsx here.",
    );
    await user.keyboard('{Enter}');
    expect(field.isConnected).toBe(true);
    await user.clear(field);
    await user.type(field, 'start.tsx{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(item('start.tsx')));
    expect(await names('src')).toContain('start.tsx');
    expect(openPath()?.path).toBe('src/start.tsx');
    // The same goes for something in it that's taken apart.
    const apart = Object.values(useWorkspace.getState().tabs).find((tab) => tab.type === 'parts');
    expect(apart).toMatchObject({
      params: { symbolId: 'src/start.tsx#start' },
      key: 'parts:src/start.tsx#start',
    });
  });
  it('makes a file next to the one in focus, folders included', async () => {
    const user = userEvent.setup();
    await user.click(item('App.tsx'));
    await user.click(screen.getByRole('button', { name: 'New file' }));
    await user.type(await screen.findByRole('textbox', { name: 'File name' }), 'deep/new.ts{Enter}');
    await waitFor(() => expect(openPath()?.path).toBe('src/deep/new.ts'));
    expect(await names('src/deep')).toEqual(['new.ts']);
  });
  it('leaves everything as it was when naming is given up', async () => {
    const user = userEvent.setup();
    const before = items();
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    await user.keyboard('half a name{Escape}');
    expect(items()).toEqual(before);
    expect(await names('')).not.toContain('half a name');
  });
  it('asks before the Recycle Bin, and brings things back', async () => {
    const user = userEvent.setup();
    const text = (await api.files.read('README.md')).text;
    await user.click(item('README.md'));
    await user.keyboard('{Delete}');
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await names('')).toContain('README.md');
    await user.click(item('README.md'));
    await user.keyboard('{Delete}');
    await user.click(await screen.findByRole('button', { name: 'Move to Recycle Bin' }));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: 'README.md' })).toBeNull());
    expect(await names('')).not.toContain('README.md');
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await names('')).toContain('README.md'));
    expect((await api.files.read('README.md')).text).toBe(text);
  });
  it('cuts and pastes, and can take a move back', async () => {
    const user = userEvent.setup();
    await user.click(item('main.tsx'));
    await user.keyboard('{Control>}{Shift>}');
    await user.keyboard('{/Shift}{/Control}');
    await user.keyboard('{Control>}x{/Control}');
    await user.click(item('lib'));
    await user.keyboard('{Control>}v{/Control}');
    await waitFor(async () => expect(await names('src/lib')).toContain('main.tsx'));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await names('src')).toContain('main.tsx'));
  });
  it('opens the file of the first click when the list moves between two quick ones', () => {
    // The tab that opens makes the list above taller, and the pointer is over another row by then.
    fireEvent.click(item('main.tsx'), { detail: 1 });
    fireEvent.click(item('App.tsx'), { detail: 2 });
    fireEvent.doubleClick(item('App.tsx'), { detail: 2 });
    expect(openPath()).toEqual({ path: 'src/main.tsx', preview: false });
    expect(Object.keys(useWorkspace.getState().tabs)).toHaveLength(1);
  });
  it('will not move a file whose edits are not saved', async () => {
    const user = userEvent.setup();
    await user.click(item('main.tsx'));
    useWorkspace.setState((s) => ({
      tabs: Object.fromEntries(Object.entries(s.tabs).map(([id, tab]) => [id, { ...tab, dirty: true }])),
    }));
    await user.keyboard('{F2}start{Enter}');
    expect(await screen.findByText('Save main.tsx first.')).toBeTruthy();
    expect(await names('src')).toContain('main.tsx');
    // The new name isn't lost: saving goes on with it.
    await user.click(screen.getByRole('button', { name: 'Save and go on' }));
    expect(screen.queryByText('Save main.tsx first.')).toBeNull();
    useWorkspace.setState((s) => ({
      tabs: Object.fromEntries(Object.entries(s.tabs).map(([id, tab]) => [id, { ...tab, dirty: false }])),
    }));
    await waitFor(async () => expect(await names('src')).toContain('start.tsx'));
  });
  it('follows changes made by others', async () => {
    await api.files.createFile('src/lib2/x.ts');
    await screen.findByRole('treeitem', { name: 'lib2' });
    await api.files.move('src/lib2', 'src/lib3');
    await screen.findByRole('treeitem', { name: 'lib3' });
    expect(screen.queryByRole('treeitem', { name: 'lib2' })).toBeNull();
  });
  it('takes tabs along when others move a file or its folder, saved or not', async () => {
    const [a, b] = [
      openView('editor', { path: 'src/lib/clock.ts' }, { preview: false }) ?? '',
      openView('editor', { path: 'src/main.tsx' }, { preview: false }) ?? '',
    ];
    patchTab(a, { dirty: true });
    await api.files.move('src/lib', 'src/tools');
    await api.files.move('src/main.tsx', 'src/start.tsx');
    const { tabs } = useWorkspace.getState();
    expect([tabs[a]?.params, tabs[b]?.params]).toEqual([
      { path: 'src/tools/clock.ts' },
      { path: 'src/start.tsx' },
    ]);
  });
  it('shows who changed what, and arranges by it', async () => {
    const user = userEvent.setup();
    const { hash } = await api.files.read('src/lib/clock.ts');
    await api.files.save({ path: 'src/lib/clock.ts', text: 'x', baseHash: hash });
    await screen.findByText('Changed inside by Sam, just now');
    await user.click(screen.getByRole('button', { name: /arranged/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /Recently changed/ }));
    await waitFor(() => expect(items()).toEqual(['In the last hour1', 'clock.tssrc/lib']));
    const project = (await api.projects.current())?.id;
    expect(JSON.parse(localStorage.getItem(`files:${project}`) ?? '{}')).toMatchObject({ arrange: 'recent' });
  });
  it('shows a file someone asks for, even an ignored one', async () => {
    await api.files.createFile('.env.local', 'A=1');
    const { revealInTree } = await import('./tree');
    await revealInTree('src/components/DialRing.tsx');
    expect(
      (await screen.findByRole('treeitem', { name: 'DialRing.tsx' })).getAttribute('aria-selected'),
    ).toBe('true');
    expect(useTree.getState().open.has('src/components')).toBe(true);
  });
});

describe('searching in files', () => {
  it('finds while typing, narrows down and goes there', async () => {
    const user = userEvent.setup();
    await commandById('files.search')?.run();
    const view = viewType('search');
    if (!view) throw new Error('no search view');
    render(
      <UiProvider>
        <view.component params={{}} tabId="t" visible />
      </UiProvider>,
    );
    const section = within(screen.getByRole('region', { name: 'Search in files' }));
    await user.type(section.getByRole('textbox', { name: 'Search for' }), 'steepSeconds');
    const matches = await section.findByRole('tree', { name: 'Matches' });
    expect(within(matches).getByText('steep.ts')).toBeTruthy();
    await user.type(section.getByRole('textbox', { name: 'Look in' }), '*.tsx');
    await waitFor(() => expect(within(matches).queryByText('steep.ts')).toBeNull());
    await user.click(section.getByRole('textbox', { name: 'Search for' }));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(openPath()?.path).toMatch(/\.tsx$/);
    const reveal = Object.values(useWorkspace.getState().reveals)[0];
    expect(reveal?.range.start.line).toBeGreaterThan(0);
    await user.click(section.getByRole('button', { name: /pattern/ }));
    await user.clear(section.getByRole('textbox', { name: 'Search for' }));
    await user.type(section.getByRole('textbox', { name: 'Search for' }), '(oops');
    expect(await section.findByText("That pattern isn't complete yet.")).toBeTruthy();
  });
});

describe('taking something back in the list', () => {
  const top = () => names('');
  it('deletes with two keys, goes on to the next file, and Ctrl+Z brings it back', async () => {
    const user = userEvent.setup();
    await user.click(item('index.html'));
    await user.keyboard('{Delete}');
    await screen.findByRole('dialog');
    await user.keyboard('{Enter}');
    await waitFor(async () => expect(await top()).not.toContain('index.html'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('package.json'));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect(await top()).toContain('index.html'));
    // Once. What was done before that isn't on the list.
    await user.keyboard('{Control>}z{/Control}');
    expect(await top()).toContain('index.html');
  });
  it('brings back everything in a folder, also what the timeline never heard of', async () => {
    const user = userEvent.setup();
    const before = await names('src/lib');
    const forgetful = new Proxy(api.history, {
      get: (history, name) => (name === 'list' ? async () => ({ moments: [] }) : Reflect.get(history, name)),
    });
    connectApi(
      new Proxy(api, { get: (all, name) => (name === 'history' ? forgetful : Reflect.get(all, name)) }),
    );
    await user.click(item('lib'));
    await user.keyboard('{Delete}');
    await screen.findByRole('dialog');
    await user.keyboard('{Enter}');
    await waitFor(async () => expect(await names('src')).not.toContain('lib'));
    const said = await screen.findByText(/^lib is in the/);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect(await names('src/lib')).toEqual(before));
    // The offer to undo it goes with it.
    expect(said.isConnected).toBe(false);
  });
  it('gives a renamed file its old name', async () => {
    const user = userEvent.setup();
    await user.click(item('README.md'));
    await user.keyboard('{F2}');
    await user.keyboard('GUIDE{Enter}');
    await waitFor(async () => expect(await top()).toContain('GUIDE.md'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('GUIDE.md'));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect(await top()).toContain('README.md'));
  });
});

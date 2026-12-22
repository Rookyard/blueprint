// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, FileEntry, Project } from '../../shared';
import { connectApi } from '../api';
import { useProject } from '../state/project';
import { folderHints } from './names';
import { registerView } from './registry';
import { pack, startRemembering, unpack } from './remember';
import { fits } from './room';
import { closeTab, initialWorkspace, openView, patchTab, togglePanel, useWorkspace } from './store';

const icon = (() => null) as never;
const component = () => null;
registerView<{ path: string }>({ type: 'editor', icon, title: (p) => p.path, key: (p) => p.path, component });
registerView<unknown>({
  type: 'timeline',
  icon,
  title: () => 'Timeline',
  key: () => 't',
  component,
  comesBackWith: {},
});
registerView<unknown>({ type: 'blueprint', icon, title: () => 'Blueprint', key: () => 'b', component });

let onDisk: string[] = [];
connectApi({
  files: {
    list: async (folder: string) =>
      onDisk
        .filter((p) => p.slice(0, Math.max(0, p.lastIndexOf('/'))) === folder)
        .map((p) => ({ name: p.slice(p.lastIndexOf('/') + 1) }) as FileEntry),
  },
} as unknown as ApiClient);

const project = (id: string): Project => ({ id, name: id, root: id }) as Project;
const go = (id: string | null) => useProject.setState({ current: id ? project(id) : null });
const open = () => {
  const { tabs, panes } = useWorkspace.getState();
  return panes.map((p) =>
    p.tabs.map((id) => (tabs[id]?.params as { path?: string })?.path ?? tabs[id]?.type).join(' '),
  );
};

describe('remembering each project', () => {
  let stop = () => {};
  beforeEach(() => {
    localStorage.clear();
    onDisk = ['src/a.ts', 'src/b.ts', 'c.ts'];
    go(null);
    stop = startRemembering();
  });
  afterEach(() => stop());

  it('shows the blueprint the first time', () => {
    go('one');
    expect(open()).toEqual(['blueprint']);
  });
  it('brings the timeline back without the moment it was on, which may be gone', () => {
    go('one');
    openView('timeline', { momentId: 'm1' });
    go(null);
    go('one');
    const { tabs } = useWorkspace.getState();
    expect(Object.values(tabs).find((tab) => tab.type === 'timeline')?.params).toEqual({});
  });
  it('brings tabs, sides and panels back, project by project', () => {
    go('one');
    openView('editor', { path: 'src/a.ts' });
    openView('editor', { path: 'src/b.ts' }, { beside: true });
    togglePanel('bottom', 'terminal', true);
    go('two');
    expect(open()).toEqual(['blueprint']);
    expect(useWorkspace.getState().bottom.open).toBe(false);
    go('one');
    expect(open()).toEqual(['blueprint src/a.ts', 'src/b.ts']);
    expect(useWorkspace.getState().bottom.open).toBe(true);
  });
  it('drops tabs whose files are gone, also from the root folder', async () => {
    go('one');
    for (const path of ['src/a.ts', 'src/b.ts', 'c.ts']) openView('editor', { path });
    go(null);
    onDisk = ['src/a.ts'];
    go('one');
    await vi.waitFor(() => expect(open()).toEqual(['blueprint src/a.ts']));
    expect(useWorkspace.getState().recentFiles).toEqual(['src/a.ts']);
  });
  it('does not bring back "unsaved": the editor decides that', () => {
    go('one');
    patchTab(openView('editor', { path: 'src/a.ts' }) ?? '', { dirty: true });
    go(null);
    go('one');
    expect(Object.values(useWorkspace.getState().tabs).some((t) => t.dirty)).toBe(false);
  });
  it('gives a new project the sizes used last', () => {
    go('one');
    useWorkspace.setState((s) => ({ sidebar: { ...s.sidebar, width: 333 } }));
    go('two');
    expect(useWorkspace.getState().sidebar.width).toBe(333);
  });
  it('starts fresh when what was saved is damaged', () => {
    localStorage.setItem('workspace:one', '{"version":1,"tabs":"no"');
    go('one');
    expect(open()).toEqual(['blueprint']);
  });
  it('keeps going when a project comes back with every tab closed', () => {
    go('one');
    closeTab(Object.keys(useWorkspace.getState().tabs)[0] ?? '');
    go(null);
    go('one');
    expect(open()).toEqual(['']);
  });
});

describe('reading saved layouts', () => {
  it('repairs what does not add up', () => {
    const good = pack(initialWorkspace());
    const state = unpack({
      ...good,
      tabs: [
        { id: 't1', type: 'editor', params: { path: 'a' }, preview: false },
        { id: 't2', type: 'gone', params: {}, preview: false },
        { id: 't3', type: 'editor', params: null, preview: false },
        { id: 't4', type: 'editor', params: { path: 'lost' }, preview: false },
      ],
      panes: [
        { id: 'p1', tabs: ['t1', 't2', 't3'], active: 't2' },
        { id: 'p2', tabs: ['t1', 'nope'], active: 'nope' },
      ],
      activePane: 'p2',
      recent: ['t2', 't1'],
    });
    expect(state?.panes).toEqual([{ id: 'p1', tabs: ['t1'], active: 't1' }]);
    expect(Object.keys(state?.tabs ?? {})).toEqual(['t1']);
    expect(state?.activePane).toBe('p1');
    expect(state?.recent).toEqual(['t1']);
  });
  it('refuses nonsense', () => {
    for (const raw of [null, 4, {}, { ...pack(initialWorkspace()), split: 7 }])
      expect(unpack(raw)).toBeNull();
  });
});

describe('telling files apart', () => {
  const hints = (...paths: string[]) => paths.map((p) => folderHints(paths).get(p));
  it('says nothing when names differ', () => {
    expect(hints('a/x.ts', 'a/y.ts')).toEqual([undefined, undefined]);
  });
  it('uses the shortest part of the folder that helps', () => {
    expect(hints('web/app/page.tsx', 'web/shop/page.tsx')).toEqual(['app', 'shop']);
    expect(hints('index.ts', 'src/index.ts')).toEqual(['top folder', 'src']);
    expect(hints('web/app/page.tsx', 'api/app/page.tsx')).toEqual(['web/…', 'api/…']);
  });
});

describe('making room', () => {
  const { panes, sidebar, right } = initialWorkspace();
  const two = [...panes, ...panes];
  it('docks everything in a normal window', () => {
    expect(fits(1440, { panes, sidebar, right })).toMatchObject({
      sidebarFloats: false,
      rightFloats: false,
      tight: false,
      sidebarWidth: 264,
      rightWidth: 380,
    });
    expect(fits(1440, { panes: two, sidebar, right }).rightFloats).toBe(false);
  });
  it('makes the sides narrower before anything lies over the work', () => {
    // Beside the work, which keeps enough room for a small project's blueprint in one piece.
    const laptop = fits(1152, { panes, sidebar, right });
    expect(laptop).toMatchObject({ rightFloats: false, tight: false, sidebarWidth: 264 });
    expect(1152 - 2 * 8 - (264 + 8) - (8 + laptop.rightWidth)).toBeGreaterThanOrEqual(520);
    // Someone who asks for the panel here gets it next to the work and not on top of it.
    const small = fits(1000, { panes, sidebar, right });
    expect(small).toMatchObject({ rightFloats: false, tight: true, sidebarWidth: 208, rightWidth: 320 });
    expect(fits(1000, { panes, sidebar, right: { ...right, open: false } }).sidebarWidth).toBe(264);
  });
  it('leaves a panel that was pulled wider as wide as it can be', () => {
    const wide = { ...right, width: 420 };
    expect(fits(1152, { panes, sidebar, right: wide }).rightWidth).toBe(416);
    expect(fits(1440, { panes, sidebar, right: wide }).rightWidth).toBe(420);
  });
  it('lets the right panel float first', () => {
    expect(fits(860, { panes, sidebar, right })).toMatchObject({ sidebarFloats: false, rightFloats: true });
  });
  it('docks the right panel once the sidebar is away', () => {
    expect(fits(900, { panes, sidebar: { ...sidebar, open: false }, right }).rightFloats).toBe(false);
  });
  it('lets both float when it is really tight', () => {
    expect(fits(640, { panes, sidebar, right })).toMatchObject({ sidebarFloats: true, rightFloats: true });
  });
});

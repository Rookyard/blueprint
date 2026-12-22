// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, Project } from '../../shared';
import { connectApi } from '../api';
import { useProject } from '../state/project';
import { UiProvider } from '../ui/UiProvider';
import { registerView } from '../workspace/registry';
import { openView, patchTab, resetWorkspace, useWorkspace } from '../workspace/store';
import {
  beforeClosing,
  closeSafely,
  closeTabsSafely,
  goHome,
  settleEverything,
  type Unsaved,
  type WorkKeeper,
} from './closing';
import { usePhase } from './phase';

const icon = (() => null) as never;
registerView<{ path: string }>({
  type: 'editor',
  icon,
  title: (p) => p.path,
  key: (p) => p.path,
  component: () => null,
});
const confirmClose = vi.fn(async () => {});
const close = vi.fn(async () => {});
connectApi({ app: { confirmClose }, projects: { close } } as unknown as ApiClient);

let work: Unsaved[] = [];
const keeper: WorkKeeper = {
  unsaved: () => work,
  save: vi.fn(async (ids: string[]) => {
    work = work.filter((w) => !ids.includes(w.id));
    return true;
  }),
  discard: vi.fn((ids: string[]) => {
    work = work.filter((w) => !ids.includes(w.id));
  }),
};
const open = (path: string, options = {}) => openView('editor', { path }, options) ?? '';
const unsaved = (path: string, ...tabs: string[]): Unsaved => ({ id: path, name: path, tabs });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const stops: Array<() => void> = [];

beforeEach(() => {
  resetWorkspace();
  work = [];
  vi.clearAllMocks();
  render(<UiProvider>{null}</UiProvider>);
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  cleanup();
});

describe('closing the window', () => {
  it('just closes when everything is saved', async () => {
    stops.push(beforeClosing(keeper));
    await closeSafely();
    expect(confirmClose).toHaveBeenCalledOnce();
  });
  it('asks once, lists every file, and saves them all', async () => {
    stops.push(beforeClosing(keeper));
    work = [unsaved('a.ts'), unsaved('b.ts')];
    const done = closeSafely();
    // Pressing the close button again doesn't ask again.
    const again = closeSafely();
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByText('a.ts')).toBeTruthy();
    expect(screen.getByText('b.ts')).toBeTruthy();
    expect(confirmClose).not.toHaveBeenCalled();
    await press('Save all');
    await Promise.all([done, again]);
    expect(keeper.save).toHaveBeenCalledWith(['a.ts', 'b.ts']);
    expect(confirmClose).toHaveBeenCalled();
  });
  it('stays open on Cancel, and when a file could not be saved', async () => {
    stops.push(beforeClosing({ ...keeper, save: async () => false }));
    work = [unsaved('a.ts')];
    const cancelled = settleEverything();
    await screen.findByRole('dialog');
    await press('Cancel');
    expect(await cancelled).toBe(false);
    const failed = settleEverything();
    await screen.findByRole('dialog');
    await press('Save');
    expect(await failed).toBe(false);
    expect(work).toHaveLength(1);
  });
  it('lets go without saving only when told to', async () => {
    stops.push(beforeClosing(keeper));
    work = [unsaved('a.ts')];
    const done = settleEverything();
    await screen.findByRole('dialog');
    await press("Don't save");
    expect(await done).toBe(true);
    expect(keeper.save).not.toHaveBeenCalled();
    expect(keeper.discard).toHaveBeenCalledWith(['a.ts']);
  });
  it('still listens to plain guards', async () => {
    let answer = false;
    stops.push(beforeClosing(async () => answer));
    expect(await settleEverything()).toBe(false);
    answer = true;
    expect(await settleEverything()).toBe(true);
  });
  it('never drops a tab marked unsaved that nobody can save', async () => {
    patchTab(open('a.ts'), { dirty: true });
    const done = settleEverything();
    await screen.findByText('Close without saving?');
    await press('Keep open');
    expect(await done).toBe(false);
  });
});

describe('closing tabs', () => {
  it('asks only about the tab being closed', async () => {
    stops.push(beforeClosing(keeper));
    const [a, b] = [open('a.ts'), open('b.ts')];
    work = [unsaved('a.ts', a), unsaved('b.ts', b)];
    const done = closeTabsSafely([a]);
    await screen.findByText('Save your changes to a.ts?');
    await press('Save');
    expect(await done).toBe(true);
    expect(keeper.save).toHaveBeenCalledWith(['a.ts']);
    expect(Object.keys(useWorkspace.getState().tabs)).toEqual([b]);
  });
  it('does not ask while the file stays open on the other side', async () => {
    stops.push(beforeClosing(keeper));
    const a = open('a.ts');
    const twin = open('a.ts', { beside: true });
    patchTab(a, { dirty: true });
    patchTab(twin, { dirty: true });
    work = [unsaved('a.ts', a, twin)];
    expect(await closeTabsSafely([twin])).toBe(true);
    expect(Object.keys(useWorkspace.getState().tabs)).toEqual([a]);
  });
  it('keeps the tab on Cancel', async () => {
    stops.push(beforeClosing(keeper));
    const a = open('a.ts');
    work = [unsaved('a.ts', a)];
    const done = closeTabsSafely([a]);
    await screen.findByRole('dialog');
    await press('Cancel');
    expect(await done).toBe(false);
    expect(useWorkspace.getState().tabs[a]).toBeDefined();
  });
});

describe('going home', () => {
  beforeEach(() => {
    useProject.setState({ current: { id: 'one', name: 'One', root: '/one' } as Project });
    usePhase.setState({ phase: 'workspace', from: 'home', leaving: null });
  });
  it('shows home first and closes the project once it is out of sight', async () => {
    const done = goHome();
    await waitFor(() => expect(usePhase.getState()).toMatchObject({ phase: 'home', leaving: 'one' }));
    expect(close).not.toHaveBeenCalled();
    await done;
    expect(close).toHaveBeenCalledOnce();
    expect(usePhase.getState().leaving).toBeNull();
  });
  it('leaves the next project alone when one was opened meanwhile', async () => {
    const done = goHome();
    await waitFor(() => expect(usePhase.getState().phase).toBe('home'));
    useProject.setState({ current: { id: 'two', name: 'Two', root: '/two' } as Project });
    await done;
    expect(close).not.toHaveBeenCalled();
  });
  it('stays when there is unsaved work and the answer is Cancel', async () => {
    stops.push(beforeClosing(keeper));
    work = [unsaved('a.ts')];
    const done = goHome();
    await screen.findByRole('dialog');
    await press('Cancel');
    await done;
    expect(usePhase.getState().phase).toBe('workspace');
  });
});

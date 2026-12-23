// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectApi } from '../../api';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { UiProvider } from '../../ui/UiProvider';
import { registerView } from '../../workspace/registry';
import { activeTab, openView, resetWorkspace, retrace, useWorkspace } from '../../workspace/store';
import { forgetArrangements } from './arrangements';
import { Blueprint } from './Blueprint';
import { makeGraph, OTHERS } from './model/testing';
import { MiniBlueprint } from './public';

const graph = () =>
  makeGraph(
    {
      'src/app/App.ts': 'App:component App.finish',
      'src/lib/brews.ts': 'addBrew loadBrews',
      'src/lib/store.ts': 'readStore writeStore',
      'src/hooks/timer.ts': 'useTimer:hook',
      ...OTHERS,
    },
    [
      'App>useTimer calls 5',
      'App>App.finish uses 5',
      'App.finish>addBrew calls 8',
      'addBrew>loadBrews calls 4',
      'addBrew>writeStore calls 6',
      'loadBrews>readStore calls 14',
    ],
  );
const put = (next: ReturnType<typeof makeGraph>) =>
  useGraph.setState({ graph: next, out: new Map(), into: new Map() });

beforeAll(() => {
  // happy-dom has no layout, so everything is told it's 1000 by 700.
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, value: 1000 },
    offsetHeight: { configurable: true, value: 700 },
    clientWidth: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 700 },
  });
  globalThis.ResizeObserver = class {
    constructor(private tell: ResizeObserverCallback) {}
    observe(target: Element) {
      const size = { inlineSize: 1000, blockSize: 700 };
      const entry = {
        target,
        contentRect: { width: 1000, height: 700 },
        borderBoxSize: [size],
        contentBoxSize: [size],
      };
      queueMicrotask(() => this.tell([entry as unknown as ResizeObserverEntry], this));
    }
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  forgetArrangements();
  localStorage.clear();
  resetWorkspace();
  connectApi({ graph: { parseText: async () => [] } } as unknown as Parameters<typeof connectApi>[0]);
  for (const type of ['editor', 'blueprint', 'parts']) {
    registerView({
      type,
      icon: () => null,
      title: () => type,
      key: (p: { path?: string }) => p.path ?? '',
      component: () => null,
    } as never);
  }
  useSettings.setState((s) => ({ ...s, appearance: { ...s.appearance, motion: 'calm' } }));
  useProject.setState({
    current: { id: 'p', name: 'Kettle', root: '', openedAt: '', fileCount: 4, isSample: true },
  });
  useAgents.setState({ focus: {}, connected: [] });
  useHistory.setState({ moments: [] });
  put(graph());
});
afterEach(cleanup);

const show = (focus: string | null = null) => {
  const view = (next: string | null) => (
    <UiProvider>
      <Blueprint params={{ focus: next }} tabId="t" visible />
    </UiProvider>
  );
  const result = render(view(focus));
  return { ...result, goTo: (next: string | null) => result.rerender(view(next)) };
};
/** As the workspace shows it: with the params of its own tab. */
function InTab() {
  const tab = useWorkspace((w) => Object.values(w.tabs).find((t) => t.type === 'blueprint'));
  return tab && <Blueprint params={tab.params as { focus: string | null }} tabId={tab.id} visible />;
}
const boxes = () => screen.queryAllByRole('group').map((b) => b.getAttribute('data-box'));
const box = (id: string) => {
  const found = document.querySelector<HTMLElement>(`[data-box="${id}"]`);
  if (!found) throw new Error(`No box ${id}, only ${boxes().join(' ')}`);
  return found;
};

describe('walking through the blueprint', () => {
  it('starts with areas, goes in with Enter and out with Escape', async () => {
    show();
    expect(boxes().sort()).toEqual(['area:src/app', 'area:src/hooks', 'area:src/lib', 'area:src/other']);
    fireEvent.keyDown(box('area:src/lib'), { key: 'Enter' });
    await waitFor(() => expect(boxes()).toContain('src/lib/brews.ts'));
    fireEvent.keyDown(box('src/lib/brews.ts'), { key: 'Enter' });
    await waitFor(() => expect(boxes()).toContain('src/lib/brews.ts#addBrew'));
    const crumbs = within(screen.getByRole('navigation', { name: /Where you are/ }));
    expect(crumbs.getAllByRole('listitem').map((c) => c.textContent)).toEqual(['Kettle', 'lib', 'brews.ts']);
    fireEvent.keyDown(box('src/lib/brews.ts#addBrew'), { key: 'Escape' });
    await waitFor(() => expect(boxes()).toContain('src/lib/store.ts'));
  });
  it('goes where another area points, also a second time', async () => {
    const view = show('src/lib/brews.ts#addBrew');
    expect(boxes()).toContain('src/app/App.ts#App.finish');
    view.goTo('area:src/hooks');
    await waitFor(() => expect(boxes()).toContain('src/hooks/timer.ts'));
    view.goTo(null);
    await waitFor(() => expect(boxes()).toContain('area:src/lib'));
  });
  it('works nothing out while its tab is hidden, and catches up when it shows', async () => {
    const view = (visible: boolean) => (
      <UiProvider>
        <Blueprint params={{ focus: null }} tabId="t" visible={visible} />
      </UiProvider>
    );
    const { rerender } = render(view(false));
    expect(boxes()).toEqual([]);
    rerender(view(true));
    expect(boxes()).toHaveLength(4);
    rerender(view(false));
    act(() => put(makeGraph({ 'src/new/a.ts': 'one', 'src/other/b.ts': 'two' })));
    expect(boxes()).toContain('area:src/hooks');
    rerender(view(true));
    await waitFor(() => expect(boxes().sort()).toEqual(['src/new/a.ts', 'src/other/b.ts']));
  });
  it("goes back and forward with the app's own arrows, through boxes and code", async () => {
    openView('blueprint', { focus: null });
    render(
      <UiProvider>
        <InTab />
      </UiProvider>,
    );
    fireEvent.keyDown(box('area:src/lib'), { key: 'Enter' });
    await waitFor(() => expect(boxes()).toContain('src/lib/brews.ts'));
    fireEvent.keyDown(box('src/lib/brews.ts'), { key: 'Enter' });
    await waitFor(() => expect(boxes()).toContain('src/lib/brews.ts#addBrew'));
    fireEvent.keyDown(box('src/lib/brews.ts#addBrew'), { key: 'Enter' });
    expect(activeTab()?.type).toBe('editor');
    act(() => retrace(-1));
    expect(activeTab()?.type).toBe('blueprint');
    expect(boxes()).toContain('src/lib/brews.ts#addBrew');
    act(() => retrace(-1));
    await waitFor(() => expect(boxes()).toContain('src/lib/store.ts'));
    act(() => retrace(-1));
    await waitFor(() => expect(boxes()).toContain('area:src/lib'));
    act(() => retrace(1));
    await waitFor(() => expect(boxes()).toContain('src/lib/store.ts'));
  });
  it('moves between connected boxes with the arrow keys and opens the code with Enter', async () => {
    show('src/lib/brews.ts#addBrew');
    fireEvent.keyDown(box('src/lib/brews.ts#addBrew'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(box('src/app/App.ts#App.finish'));
    fireEvent.keyDown(box('src/app/App.ts#App.finish'), { key: 'ArrowRight' });
    fireEvent.keyDown(box('src/lib/brews.ts#addBrew'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(box('src/lib/brews.ts#loadBrews'));
    fireEvent.keyDown(box('src/lib/brews.ts#loadBrews'), { key: 'Enter' });
    expect(Object.values(useWorkspace.getState().tabs).map((t) => t.params)).toEqual([
      { path: 'src/lib/brews.ts' },
    ]);
  });
  it('says out loud what each box is and connects to', () => {
    show('src/hooks/timer.ts');
    expect(box('src/hooks/timer.ts#useTimer').getAttribute('aria-label')).toBe(
      'useTimer, hook, used by App, uses 0',
    );
    expect(document.querySelectorAll('[data-box][tabindex="0"]')).toHaveLength(1);
  });
});

describe('with the mouse', () => {
  it('picks a box with one click and opens its code with two', async () => {
    show('src/lib/brews.ts');
    fireEvent.click(box('src/lib/brews.ts#addBrew'));
    expect(box('src/lib/brews.ts#addBrew').hasAttribute('data-selected')).toBe(true);
    expect(await screen.findByRole('button', { name: 'Focus on this' })).toBeTruthy();
    fireEvent.doubleClick(box('src/lib/brews.ts#addBrew'));
    expect(Object.values(useWorkspace.getState().tabs).map((t) => t.type)).toEqual(['editor']);
  });
  it('goes to the exact line from a wire', async () => {
    show('src/lib/brews.ts#addBrew');
    const wires = document.querySelectorAll('[data-wires] g');
    expect(wires.length).toBe(3);
    const target = [...document.querySelectorAll('[data-wires] path')].filter((p) => !p.nextElementSibling);
    fireEvent.click(target[0] as Element);
    const [tab] = Object.values(useWorkspace.getState().tabs);
    const line = useWorkspace.getState().reveals[tab?.id ?? '']?.range.start.line;
    expect([4, 6, 8]).toContain(line);
  });
  it('has everything else under the right mouse button', async () => {
    show('src/lib/brews.ts#addBrew');
    fireEvent.contextMenu(box('src/lib/store.ts#writeStore'));
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
    for (const label of ['Go to the code', 'Focus on this', 'Write a note', 'Ask an agent about this']) {
      expect(items.some((i) => i?.startsWith(label))).toBe(true);
    }
    expect(items).not.toContain('Take it apart');
    fireEvent.click(screen.getByRole('menuitem', { name: /Focus on this/ }));
    await waitFor(() => expect(boxes()).not.toContain('src/app/App.ts#App.finish'));
  });
  it('offers to take a box apart when there is something to take apart', async () => {
    const next = graph();
    const long = next.symbols['src/lib/store.ts#writeStore'];
    if (long) long.lines = 60;
    put(next);
    show('src/lib/brews.ts#addBrew');
    fireEvent.contextMenu(box('src/lib/store.ts#writeStore'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Take it apart' }));
    expect(activeTab()).toMatchObject({ type: 'parts', params: { symbolId: 'src/lib/store.ts#writeStore' } });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
  it('puts a named frame around picked boxes and remembers it', async () => {
    const view = show('src/lib/brews.ts');
    fireEvent.click(box('src/lib/brews.ts#addBrew'));
    fireEvent.click(box('src/lib/brews.ts#loadBrews'), { shiftKey: true });
    fireEvent.keyDown(box('src/lib/brews.ts#addBrew'), { key: 'c' });
    const title = await screen.findByRole('textbox', { name: 'Title of the frame' });
    fireEvent.change(title, { target: { value: 'Saving brews' } });
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Saving brews' })).toBeTruthy();
    view.unmount();
    expect(localStorage.getItem('blueprint.frames')).toContain('Saving brews');
  });
});

describe('tools', () => {
  it('finds a box by name', async () => {
    show();
    const user = userEvent.setup();
    await user.type(screen.getByRole('combobox', { name: 'Find a box' }), 'wristore');
    expect(screen.getAllByRole('option')[0]?.textContent).toContain('writeStore');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(boxes()).toContain('src/lib/store.ts#writeStore'));
  });
  it('shows the same connections as a list', async () => {
    show('src/lib/brews.ts');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show as a list' }));
    const tree = screen.getByRole('tree');
    const first = await within(tree).findByRole('treeitem', {
      name: /^addBrew, function, used by finish, uses 2/,
    });
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(await within(tree).findByRole('treeitem', { name: /calls writeStore/ })).toBeTruthy();
  });
  it('explains an empty "what changed"', async () => {
    show();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /What changed/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Changed today' }));
    expect(await screen.findByText('No boxes changed today')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show as a list' }));
    expect(screen.getByText('No boxes changed today')).toBeTruthy();
  });
});

describe('while an agent works', () => {
  it('marks its box, its file or its area, whichever is showing', async () => {
    const agent = { id: 'a', name: 'Codex', color: 2 } as never;
    act(() => {
      useAgents.setState({
        connected: [agent],
        focus: {
          s: {
            sessionId: 's',
            agentId: 'a',
            at: '',
            doing: 'edit',
            title: '',
            path: 'src/lib/brews.ts',
            symbolId: 'src/lib/brews.ts#addBrew',
          },
        },
      });
    });
    const view = show();
    expect(box('area:src/lib').hasAttribute('data-live')).toBe(true);
    view.goTo('src/lib/brews.ts');
    await waitFor(() => expect(box('src/lib/brews.ts#addBrew').hasAttribute('data-live')).toBe(true));
    view.goTo('src/hooks/timer.ts');
    await waitFor(() => expect(screen.getByText('Codex is in brews.ts')).toBeTruthy());
  });
  it('marks the area a brand new file goes into', async () => {
    act(() => {
      useAgents.setState({
        connected: [{ id: 'a', name: 'Codex', color: 2 } as never],
        focus: {
          s: { sessionId: 's', agentId: 'a', at: '', doing: 'edit', title: '', path: 'src/lib/new.ts' },
        },
      });
    });
    show();
    expect(box('area:src/lib').hasAttribute('data-live')).toBe(true);
    expect(screen.queryByText('Codex is in new.ts')).toBeNull();
  });
  it('marks the files that changed lately', async () => {
    const moment = {
      id: 'm',
      seq: 2,
      kind: 'agent',
      at: new Date().toISOString(),
      title: 'Add a brew',
      actor: { kind: 'agent', agentId: 'a', sessionId: 's' },
      files: [{ path: 'src/lib/brews.ts', symbols: [] }],
    };
    act(() => {
      useAgents.setState({ connected: [{ id: 'a', name: 'Codex', color: 2 } as never] });
      useHistory.setState({ moments: [moment as never] });
    });
    show();
    expect(screen.getAllByTitle('Changed by Codex, just now')).toHaveLength(1);
  });
  it('keeps every box in place when a new one arrives', async () => {
    show('src/lib/store.ts');
    const at = (id: string) => box(id).closest<HTMLElement>('.react-flow__node')?.style.transform;
    const before = at('src/lib/store.ts#readStore');
    expect(before).toBeTruthy();
    const next = graph();
    const model = next.symbols['src/lib/store.ts#readStore'];
    if (!model) throw new Error('missing');
    const id = 'src/lib/store.ts#clearStore';
    next.symbols[id] = { ...model, id, name: 'clearStore' };
    next.wires.w = {
      id: 'w',
      from: id,
      to: model.id,
      kind: 'calls',
      sites: [model.range],
      certainty: 'sure',
    };
    act(() => put({ ...next, version: 2 }));
    await waitFor(() => expect(boxes()).toContain(id));
    expect(box(id).hasAttribute('data-fresh')).toBe(true);
    expect(at('src/lib/store.ts#readStore')).toBe(before);
  });
  it('steps back to the file when the box in the middle is deleted', async () => {
    show('src/lib/brews.ts#loadBrews');
    const next = makeGraph({ 'src/lib/brews.ts': 'addBrew', 'src/app/App.ts': 'App' }, ['App>addBrew']);
    act(() => put({ ...next, version: 3 }));
    await waitFor(() => expect(boxes()).toEqual(['src/lib/brews.ts#addBrew', 'src/app/App.ts#App']));
  });
});

describe('hovering a name shows what it connects to', () => {
  const canHover = (names: string[]) =>
    Object.fromEntries(
      names.map((name) => [name, screen.getAllByText(name).some((e) => e.closest('[data-about]'))]),
    );
  const all = { addBrew: true, loadBrews: true, writeStore: true };
  it('in the small blueprint', () => {
    render(<MiniBlueprint center="src/lib/brews.ts#addBrew" onPick={() => {}} />);
    expect(canHover(Object.keys(all))).toEqual(all);
  });
  it('in the list', async () => {
    show('src/lib/brews.ts');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show as a list' }));
    await within(screen.getByRole('tree')).findAllByRole('treeitem');
    expect(canHover(['addBrew', 'loadBrews'])).toEqual({ addBrew: true, loadBrews: true });
  });
  it('for the files inside an area and the connections beside the picture', () => {
    show();
    expect(canHover(['store.ts', 'App.ts'])).toEqual({ 'store.ts': true, 'App.ts': true });
    cleanup();
    show('src/lib/brews.ts#addBrew');
    fireEvent.keyDown(box('src/lib/brews.ts#addBrew'), { key: ' ' });
    const beside = within(screen.getByRole('complementary'));
    expect(beside.getByRole('button', { name: /writeStore/ }).closest('[data-about]')).toBeTruthy();
  });
});
describe('the small blueprint', () => {
  it('shows what is around a box and says which one was picked', async () => {
    const picked: string[] = [];
    render(<MiniBlueprint center="src/lib/brews.ts#addBrew" onPick={(id) => picked.push(id)} />);
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names.sort()).toEqual(['addBrew', 'finish', 'loadBrews', 'writeStore']);
    await userEvent.click(screen.getByRole('button', { name: /^finish/ }));
    expect(picked).toEqual(['src/app/App.ts#App.finish']);
  });
  it('shows a box that has no code yet', () => {
    render(<MiniBlueprint center="src/lib/brews.ts#brandNew" />);
    expect(screen.getByRole('button', { name: 'brandNew, new' })).toBeTruthy();
  });
});

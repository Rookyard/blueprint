// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, GraphFile, Project, SymbolId, SymbolNode } from '../../shared';
import { connectApi } from '../api';
import { usePhase } from '../app/phase';
import { useAgents } from '../state/agents';
import { useGraph } from '../state/graph';
import { useProject } from '../state/project';
import { Toasts, toast } from '../ui/Toasts';
import { UiProvider } from '../ui/UiProvider';
import { useCommandBox } from './box-state';
import { CommandBox } from './CommandBox';
import { registerFrameCommands } from './commands';
import { useFileList } from './file-list';
import { startKeys } from './keys';
import { commandById, registerPanel, registerView } from './registry';
import { openFiles } from './Stage';
import { closeTabs, openView, patchTab, pathOfTab, resetWorkspace, togglePanel, useWorkspace } from './store';
import { Workspace } from './Workspace';

vi.mock('../features/files', () => ({ FileOrganizer: () => <p>files</p> }));

// Without this, the test page pretends to animate and complains when a test ends mid-way.
Reflect.deleteProperty(Element.prototype, 'animate');
// Wide enough for everything to be docked.
Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });

const icon = () => <svg />;
let broken = false;
const lives = vi.fn();
registerView<{ path: string }>({
  type: 'editor',
  icon: icon as never,
  title: (p) => p.path.split('/').at(-1) ?? '',
  key: (p) => p.path,
  component: ({ params, visible }) => {
    if (broken) throw new Error('The pen ran dry');
    lives(params.path, visible);
    return <input aria-label={`text of ${params.path}`} />;
  },
});
registerView<unknown>({
  type: 'blueprint',
  icon: icon as never,
  title: () => 'Blueprint',
  key: () => 'blueprint',
  component: () => <p>all boxes</p>,
  tile: { order: 1, params: { focus: null }, label: 'Blueprint' },
});
registerPanel({
  id: 'chat',
  side: 'right',
  title: 'Chat with your agents',
  icon: icon as never,
  order: 1,
  component: () => <input aria-label="Message" />,
  useBadge: () => 2,
});
connectApi({ app: { info: async () => ({}) }, projects: {} } as unknown as ApiClient);

const s = () => useWorkspace.getState();
const open = (path: string, options = {}) => openView('editor', { path }, options) ?? '';
const list = () => screen.getByRole('region', { name: 'Open tabs' });
const names = () =>
  within(list())
    .getAllByRole('listitem')
    .map((row) => row.querySelector('[data-main]')?.textContent);
let stop = () => {};

beforeEach(() => {
  broken = false;
  lives.mockClear();
  resetWorkspace();
  useProject.setState({ current: { id: 'one', name: 'Kettle', root: 'C:/Kettle' } as Project });
  usePhase.setState({ phase: 'workspace' });
  useAgents.setState({ connected: [], focus: {} });
  useFileList.setState({ paths: ['src/steep.ts', 'src/App.tsx', 'lib/App.tsx'], ready: true });
  const symbol = {
    id: 'src/steep.ts#steepSeconds',
    name: 'steepSeconds',
    kind: 'function',
    path: 'src/steep.ts',
    range: { start: { line: 4, column: 0 }, end: { line: 9, column: 1 } },
    nameRange: { start: { line: 4, column: 9 }, end: { line: 4, column: 21 } },
  } as SymbolNode;
  useGraph.setState((g) => ({
    graph: {
      ...g.graph,
      status: 'ready',
      symbols: { [symbol.id]: symbol },
      files: { 'src/steep.ts': { path: 'src/steep.ts', lines: 40, symbols: [symbol.id] } as GraphFile },
    },
  }));
  registerFrameCommands();
  stop = startKeys();
  render(
    <UiProvider>
      <Workspace />
      <CommandBox />
      <Toasts />
    </UiProvider>,
  );
});
afterEach(() => {
  stop();
  useCommandBox.setState({ open: false });
  cleanup();
});

describe('the tab list', () => {
  it('shows names, with a folder only where two are the same', () => {
    act(() => {
      open('src/App.tsx');
      open('src/steep.ts');
      open('lib/App.tsx');
    });
    expect(names()).toEqual(['App.tsxsrc', 'steep.ts', 'App.tsxlib']);
  });
  it('goes to a tab on click, closes with the button and with the middle button', async () => {
    act(() => {
      open('a.ts');
      open('b.ts');
      open('c.ts');
    });
    await userEvent.click(within(list()).getByRole('button', { name: 'a.ts' }));
    expect(screen.getByRole('textbox', { name: 'text of a.ts' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Close b.ts' }));
    await waitFor(() => expect(names()).toEqual(['a.ts', 'c.ts']));
    const row = within(list()).getByText('c.ts').closest('li') as HTMLElement;
    fireEvent(row, new MouseEvent('auxclick', { button: 1, bubbles: true }));
    await waitFor(() => expect(names()).toEqual(['a.ts']));
  });
  it('works with the arrow keys and Delete', async () => {
    act(() => {
      open('a.ts');
      open('b.ts');
      open('c.ts');
    });
    within(list()).getByRole('button', { name: 'c.ts' }).focus();
    await userEvent.keyboard('{ArrowUp}{Delete}');
    await waitFor(() => expect(names()).toEqual(['a.ts', 'c.ts']));
  });
  it('says which tab is not saved and who is editing a file', () => {
    act(() => {
      patchTab(open('a.ts'), { dirty: true });
      useAgents.setState({
        connected: [{ id: 'ag', name: 'Claude Code', color: 3 } as never],
        focus: { x: { sessionId: 'x', agentId: 'ag', path: 'a.ts', doing: 'edit' } as never },
      });
    });
    expect(within(list()).getByRole('button', { name: /not saved/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Claude Code is editing this' })).toBeTruthy();
  });
});

describe('views', () => {
  it('stay alive behind other tabs and when they move across', async () => {
    let a = '';
    act(() => {
      a = open('a.ts');
    });
    await userEvent.type(screen.getByRole('textbox', { name: 'text of a.ts' }), 'half a thought');
    act(() => void open('b.ts'));
    act(() => void openView('editor', { path: 'c.ts' }, { beside: true }));
    const { moveTab } = await import('./store');
    act(() => moveTab(a, s().panes[1]?.id ?? ''));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'text of a.ts' }).value).toBe(
      'half a thought',
    );
  });
  it('leaves the keyboard with someone who starts typing while a view is still appearing', async () => {
    act(() => togglePanel('right', 'chat', true));
    // One frame at a time, so the click lands right between "the view takes it" and taking it.
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => frames.push(f));
    const next = () => act(() => frames.splice(0).forEach((f) => void f(0)));
    act(() => void openView('blueprint', { focus: null }));
    next();
    const message = screen.getByRole('textbox', { name: 'Message' });
    message.focus();
    next();
    next();
    expect(document.activeElement).toBe(message);
    vi.mocked(window.requestAnimationFrame).mockRestore();
  });
  it('take the keyboard along when it was in a view, and leave it in the chat', async () => {
    act(() => void open('a.ts'));
    screen.getByRole('textbox', { name: 'text of a.ts' }).focus();
    fireEvent.keyDown(document.activeElement as Element, { key: '\\', code: 'Backslash', ctrlKey: true });
    const right = () => document.querySelector(`[data-view="${s().panes[1]?.active}"]`);
    await waitFor(() => expect(right()?.contains(document.activeElement)).toBe(true));
    const message = screen.getByRole('textbox', { name: 'Message' });
    message.focus();
    act(() => void open('b.ts'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(document.activeElement).toBe(message);
  });
  it('come up in turn with F6, and so does a message that has just come', async () => {
    act(() => void open('a.ts'));
    const code = screen.getByRole('textbox', { name: 'text of a.ts' });
    code.focus();
    const press = () => fireEvent.keyDown(document.activeElement as Element, { key: 'F6', code: 'F6' });
    press();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }));
    act(() => toast('Gone', { action: { label: 'Put it back', run: () => {} } }));
    press();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Put it back' }));
    press();
    expect(document.activeElement?.closest('header')).toBeTruthy();
  });
  it('take the keyboard when a shortcut asks for them, from wherever it was', async () => {
    act(() => void open('a.ts'));
    const message = screen.getByRole('textbox', { name: 'Message' });
    message.focus();
    // Not by its keys: the test page takes every Alt for AltGr.
    act(() => void commandById('frame.blueprint')?.run());
    const view = () => document.activeElement?.closest<HTMLElement>('[data-view]')?.textContent;
    await waitFor(() => expect(view()).toBe('all boxes'));
    act(() => togglePanel('right', 'chat', false));
    fireEvent.keyDown(document.activeElement as Element, {
      key: 'J',
      code: 'KeyJ',
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(document.activeElement).toBe(message));
  });
  it('leave the keyboard alone when someone goes back to their message while the view still loads', async () => {
    act(() => void open('a.ts'));
    const message = screen.getByRole('textbox', { name: 'Message' });
    message.focus();
    act(() => void commandById('frame.blueprint')?.run());
    await waitFor(() => expect(document.activeElement?.closest('[data-view]')).toBeTruthy());
    // Right before the view asks for the keyboard once more.
    const frame = requestAnimationFrame;
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) =>
      frame((at) => {
        message.focus();
        draw(at);
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    vi.unstubAllGlobals();
    expect(document.activeElement).toBe(message);
  });
  it('get the keyboard back from a panel that was put away', async () => {
    act(() => void open('a.ts'));
    screen.getByRole('textbox', { name: 'Message' }).focus();
    act(() => togglePanel('right', 'chat', false));
    const code = screen.getByRole('textbox', { name: 'text of a.ts' });
    await waitFor(() => expect(code.closest('[data-view]')?.contains(document.activeElement)).toBe(true));
  });
  it('are built only once someone looks at them', () => {
    act(() => {
      open('a.ts');
      useWorkspace.setState((st) => ({
        tabs: {
          ...st.tabs,
          late: {
            id: 'late',
            type: 'editor',
            params: { path: 'late.ts' },
            key: 'editor:late.ts',
            preview: false,
            dirty: false,
          },
        },
        panes: st.panes.map((p) => ({ ...p, tabs: [...p.tabs, 'late'] })),
      }));
    });
    expect(lives.mock.calls.some(([path]) => path === 'late.ts')).toBe(false);
  });
  it('that break say so, leave the rest alone, and can be tried again', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    broken = true;
    act(() => void open('a.ts'));
    expect(screen.getByRole('alert').textContent).toContain('a.ts stopped working');
    expect(screen.getByText('The pen ran dry')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy details' })).toBeTruthy();
    expect(list()).toBeTruthy();
    broken = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('textbox', { name: 'text of a.ts' })).toBeTruthy();
    quiet.mockRestore();
  });
});

describe('files dragged from the sidebar', () => {
  const paths = () => s().panes.map((p) => p.tabs.map((id) => pathOfTab(s().tabs[id])).join(' '));
  it('open here, or beside what is open, on either side', () => {
    act(() => openFiles(['src/steep.ts'], 'all'));
    act(() => openFiles(['src/App.tsx', 'lib/App.tsx'], 'left'));
    expect(paths()).toEqual(['src/App.tsx lib/App.tsx', 'src/steep.ts']);
    act(() => openFiles(['src/App.tsx'], 'right'));
    expect(paths()).toEqual(['src/App.tsx lib/App.tsx', 'src/steep.ts src/App.tsx']);
  });
});

describe('panels', () => {
  it('keep what someone typed while they are closed', async () => {
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hello');
    act(() => togglePanel('right'));
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Chat with your agents (2)' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Message' }).value).toBe('hello');
  });
});

describe('the command box', () => {
  const box = () => screen.getByRole('combobox');
  const rows = () => screen.queryAllByRole('option').map((r) => r.textContent ?? '');
  it('finds files and functions together and goes there', async () => {
    await userEvent.keyboard('{Control>}p{/Control}');
    await userEvent.type(box(), 'steep');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain('steep.ts');
    expect(rows()[1]).toContain('steepSeconds');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'text of src/steep.ts' })).toBeTruthy());
    const [reveal] = Object.values(s().reveals);
    expect(reveal?.range.start.line).toBe(4);
  });
  it('runs commands after >', async () => {
    act(() => void open('a.ts'));
    await userEvent.keyboard('{Control>}{Shift>}P{/Shift}{/Control}');
    await userEvent.type(box(), 'close tab');
    await waitFor(() => expect(rows()[0]).toContain('Close tab'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(Object.keys(s().tabs)).toHaveLength(0));
  });
  it('knows this file with @ and its lines with :', async () => {
    act(() => void open('src/steep.ts'));
    act(() => useCommandBox.getState().show('@'));
    expect(rows()).toHaveLength(1);
    await userEvent.clear(box());
    await userEvent.type(box(), ':99');
    await waitFor(() => expect(rows()[0]).toContain('Go to line 40'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(Object.values(s().reveals)[0]?.range.start.line).toBe(40));
  });
  it('keeps up with someone who asks for the next file right away', async () => {
    for (const path of ['src/steep.ts', 'lib/App.tsx']) {
      await userEvent.keyboard('{Control>}p{/Control}');
      await userEvent.type(box(), path);
      await waitFor(() => expect(rows().length).toBeGreaterThan(0));
      await userEvent.keyboard('{Enter}');
    }
    await waitFor(() => expect(names()).toEqual(['steep.ts', 'App.tsx']));
    expect(screen.queryByRole('combobox')).toBeNull();
  });
  it('finds a function that turns up while someone is already looking for it', async () => {
    act(() => useCommandBox.getState().show(''));
    await userEvent.type(box(), 'pourOver');
    await waitFor(() => expect(screen.getByText(/Nothing here is called/)).toBeTruthy());
    act(() =>
      useGraph.setState(({ graph }) => {
        const like = graph.symbols['src/steep.ts#steepSeconds'] as SymbolNode;
        const id = 'src/steep.ts#pourOver' as SymbolId;
        return {
          graph: { ...graph, symbols: { ...graph.symbols, [id]: { ...like, id, name: 'pourOver' } } },
        };
      }),
    );
    await waitFor(() => expect(rows()[0]).toContain('pourOver'));
  });
  it('says so when nothing matches, and Escape closes it', async () => {
    act(() => useCommandBox.getState().show(''));
    await userEvent.type(box(), 'zzqq');
    await waitFor(() => expect(screen.getByText(/Nothing here is called/)).toBeTruthy());
    // Enter has nothing to do, so nothing says it does.
    expect(screen.queryByText('run')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('the panel on the right, in a window about 1000px wide', () => {
  beforeEach(() => {
    cleanup();
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
    act(() => useWorkspace.setState((s) => ({ right: { ...s.right, open: true } })));
    render(
      <UiProvider>
        <Workspace />
      </UiProvider>,
    );
  });
  afterEach(() => Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true }));

  it('starts put away, and sits beside the work for whoever asks for it', () => {
    const side = () => document.querySelector<HTMLElement>('[data-part="right"]');
    expect(side()?.hidden).toBe(true);
    act(() => togglePanel('right', 'chat', true));
    expect(side()?.dataset.floats).toBe('false');
    expect(side()?.style.width).toBe('320px');
    // The width someone had chosen is still there for a wider window.
    expect(useWorkspace.getState().right.width).toBe(380);
  });
  it('goes away when two files side by side need its room, and comes back after', () => {
    act(() => togglePanel('right', 'chat', true));
    act(() => void open('a.ts'));
    act(() => void open('b.ts', { beside: true }));
    expect(useWorkspace.getState().panes).toHaveLength(2);
    expect(useWorkspace.getState().right.open).toBe(false);
    const other = useWorkspace.getState().panes[1];
    act(() => closeTabs(other?.tabs ?? []));
    expect(useWorkspace.getState().right.open).toBe(true);
  });
  it('keeps messages off the field to write in', () => {
    const kept = () => document.documentElement.style.getPropertyValue('--panel-on-right');
    expect(kept()).toBe('0px');
    act(() => togglePanel('right', 'chat', true));
    expect(kept()).toBe('328px');
    cleanup();
    expect(kept()).toBe('');
  });
});

describe('a panel that lies over the work, in a small window', () => {
  const message = () => screen.queryByRole('textbox', { name: 'Message' });
  const later = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  beforeEach(async () => {
    cleanup();
    Object.defineProperty(window, 'innerWidth', { value: 700, configurable: true });
    render(
      <UiProvider>
        <Workspace />
      </UiProvider>,
    );
    act(() => void open('a.ts'));
    screen.getByRole('textbox', { name: 'text of a.ts' }).focus();
    act(() => togglePanel('right', 'chat', true));
    await later(450);
  });
  afterEach(() => Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true }));

  it('takes the keyboard, instead of leaving it underneath', () => {
    expect(document.activeElement).toBe(message());
  });
  it('makes way when the keyboard goes back to the work, and not when something else puts it there', () => {
    act(() => screen.getByRole('textbox', { name: 'text of a.ts' }).focus());
    expect(message()).toBeTruthy();
    act(() => message()?.focus());
    fireEvent.keyDown(message() as Element, { key: 'Tab', code: 'Tab' });
    act(() => screen.getByRole('textbox', { name: 'text of a.ts' }).focus());
    expect(message()).toBeNull();
  });
  it('makes way for what a shortcut opened, and stays for what an agent opened', () => {
    act(() => void open('b.ts'));
    expect(message()).toBeTruthy();
    fireEvent.keyDown(document.activeElement as Element, { key: '1', code: 'Digit1', altKey: true });
    act(() => void open('c.ts'));
    expect(message()).toBeNull();
  });
});

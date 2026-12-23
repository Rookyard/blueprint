// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ApiClient, ProjectGraph, SymbolNode } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { useAgents } from '../../state/agents';
import { useDebug } from '../../state/debug';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { settingsNow, startSettings } from '../../state/settings';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { commandById, registerCommands } from '../../workspace/registry';
import { goTo, openView, resetWorkspace, useWorkspace } from '../../workspace/store';
import '../../app/features';
import { STOPS } from './stops';
import { begin, finish, jump, leave, look, next, noteTyping, step, unfold, useTour } from './tour';
import { Walkthrough } from './Walkthrough';

Reflect.deleteProperty(Element.prototype, 'animate');

let api: ApiClient;
beforeEach(async () => {
  api = createMemoryApi({ settings: { name: 'Sam' } });
  connectApi(api);
  await startSettings();
});
afterEach(() => {
  act(() => {
    leave();
    resetWorkspace();
    useGraph.setState({ graph: graphOf([]), into: new Map(), out: new Map() });
    useProject.setState({ current: null });
    useAgents.setState({ connected: [], sessions: {} });
    useDebug.setState({ breakpoints: [] });
  });
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const point = (line: number, column = 0) => ({ line, column });
/** A project with one file for each path, and a function in it for each name. */
function graphOf(files: Array<[path: string, language: string, names: string[]]>): ProjectGraph {
  const graph = { version: 1, status: 'ready', files: {}, symbols: {}, wires: {}, areas: [] } as ProjectGraph;
  for (const [path, language, names] of files) {
    const ids = names.map((name) => `${path}#${name}`);
    graph.files[path] = { path, language, symbols: ids } as never;
    names.forEach((name, index) => {
      const range = { start: point(index * 10 + 1), end: point(index * 10 + 8) };
      graph.symbols[ids[index] as string] = {
        ...{ id: ids[index], name, path, kind: 'function', range, nameRange: range, lines: 8 },
        ...{ params: [], signature: '', exported: true, async: false, bodyHash: '' },
      } as SymbolNode;
    });
  }
  return graph;
}
function open(files: Parameters<typeof graphOf>[0], isSample = false) {
  useGraph.setState({ graph: graphOf(files), into: new Map(), out: new Map() });
  const place = { root: '/shop', openedAt: '2026-01-01T00:00:00Z', fileCount: files.length };
  useProject.setState({ current: { id: 'shop', name: 'shop', isSample, ...place } });
}
const shop: Parameters<typeof graphOf>[0] = [
  ['src/cart.ts', 'typescript', ['total', 'tax']],
  ['src/shop.ts', 'typescript', ['openShop']],
];
const at = () => useTour.getState().at;

describe('the stops fit the project', () => {
  const always = ['agent', 'timeline', 'rest'];
  test.each([
    ['an empty one', []],
    ['only words and settings', [['README.md', 'markdown', []] as [string, string, string[]]]],
  ])('%s: nothing is said about functions that are not there', (_, files) => {
    open(files);
    begin();
    expect(useTour.getState().stops).toEqual(always);
    expect(at()).toBe('agent');
  });
  test('one file with one function has everything', () => {
    open([['hello.py', 'python', ['greet']]]);
    begin();
    expect(useTour.getState().stops).toEqual(['drawing', 'code', 'ties', 'halt', ...always]);
    expect(STOPS.code.words(useTour.getState().story).title).toBe('This is `greet`');
    expect(STOPS.code.words(useTour.getState().story).text).toContain('Nothing else uses it yet.');
  });
  test('the debugger comes in where it can stop, and only when there is one', () => {
    open(shop);
    begin();
    expect(useTour.getState().stops.includes('halt')).toBe(commandById('debug.breakpoint') !== undefined);
    registerCommands({ id: 'debug.breakpoint', title: 'Stop here', group: 'Go', run: () => {} });
    begin();
    expect(useTour.getState().stops).toContain('halt');
    open([['src/Cart.java', 'java', ['total']]]);
    begin();
    expect(useTour.getState().stops).not.toContain('halt');
  });
  test('no project, no walkthrough', () => {
    begin('', true);
    expect(at()).toBeNull();
  });
});

describe('going on', () => {
  test('doing it moves on by itself, and what was done along the way is passed over', () => {
    open(shop);
    begin();
    expect(at()).toBe('drawing');
    look(true);
    expect(at()).toBe('drawing');
    // Straight into the code from the file list: two stops at once.
    goTo({ symbolId: 'src/shop.ts#openShop' });
    look(true);
    expect(at()).toBe('ties');
    // What the person went to is what it goes on about.
    expect(useTour.getState().story.example).toBe('src/shop.ts#openShop');
  });
  test('coming back to something done waits for it to be done again', () => {
    open(shop);
    begin();
    goTo({ symbolId: 'src/cart.ts#total' });
    look(true);
    jump('code');
    // Still in front for a moment, until the drawing is there.
    look(true);
    expect(at()).toBe('code');
  });
  test('it can be walked to the end and is over then', async () => {
    open(shop);
    begin();
    for (let i = 0; at() && i < 20; i++) step(1);
    expect(at()).toBeNull();
    await waitFor(() => expect(settingsNow().walkthrough).toEqual({ state: 'done', step: '' }));
  });
  test('it goes on where it was, also when that stop is gone', async () => {
    open(shop);
    begin();
    jump('timeline');
    await waitFor(() => expect(settingsNow().walkthrough).toEqual({ state: 'going', step: 'timeline' }));
    leave();
    begin(settingsNow().walkthrough.step);
    expect(at()).toBe('timeline');
    // Its place was in the code, and the next project has none.
    open([]);
    begin('ties');
    expect(at()).toBe('agent');
    begin('something from a newer version');
    expect(at()).toBe('agent');
  });
  test('it never starts an agent, sends anything or changes a file by itself', () => {
    const calls: string[] = [];
    for (const [name, part] of Object.entries(api)) {
      if (!part || typeof part !== 'object' || name === 'settings') continue;
      for (const method of Object.keys(part)) {
        const real = (part as Record<string, unknown>)[method];
        if (typeof real !== 'function') continue;
        vi.spyOn(part as Record<string, () => unknown>, method).mockImplementation(((...args: unknown[]) => {
          calls.push(`${name}.${method}`);
          return (real as (...a: unknown[]) => unknown).apply(part, args);
        }) as never);
      }
    }
    open(shop, true);
    begin();
    for (let i = 0; at() && i < 20; i++) {
      for (let j = 0; j < 5; j++) look(j % 2 === 0);
      step(1);
    }
    expect(calls.filter((c) => /start|send|connect|write|save|move|create|remove|set|go/i.test(c))).toEqual(
      [],
    );
  });
});

describe('staying out of the way', () => {
  test('writing puts it away, and it comes back when asked', () => {
    open(shop);
    begin();
    for (let i = 0; i < 4; i++) noteTyping();
    expect(useTour.getState().folded).toBe('busy');
    for (let i = 0; i < 5; i++) look(false);
    expect(useTour.getState().folded).toBe('busy');
    unfold();
    expect(useTour.getState()).toMatchObject({ folded: null, at: 'drawing' });
  });
  test('writing to an agent is what that stop is about', () => {
    open(shop);
    begin('agent');
    for (let i = 0; i < 9; i++) noteTyping();
    expect(useTour.getState().folded).toBeNull();
  });
  test('it steps back when its thing leaves the screen, and returns with it', () => {
    open(shop);
    begin();
    look(true, 1000);
    look(false, 1500);
    expect(useTour.getState().folded).toBeNull();
    look(false, 3000);
    expect(useTour.getState().folded).toBe('gone');
    look(true, 3200);
    expect(useTour.getState().folded).toBeNull();
  });
  test('while an agent works, it waits for the end', () => {
    open(shop, true);
    useAgents.setState({ connected: [{ id: 'a', name: 'Practice agent', kind: 'practice' } as never] });
    begin('agent');
    const session = { id: 's', agentId: 'a', status: 'working' };
    useAgents.setState({ sessions: { s: session as never } });
    look(true);
    expect(at()).toBe('agent');
    openView('watch' as never, {});
    look(false);
    expect(useTour.getState().folded).toBe('waits');
    useAgents.setState({ sessions: { s: { ...session, status: 'idle' } as never } });
    look(false);
    expect(useTour.getState()).toMatchObject({ at: 'timeline', folded: null });
  });
});

describe('on the screen', () => {
  const show = () =>
    render(
      <UiProvider>
        <Walkthrough />
        <Toasts />
      </UiProvider>,
    );
  const note = () => screen.findByRole('region', { name: /^Show me around, 1 of/ }, { timeout: 6000 });

  test('starts once a first project stands, says where it is found again, and never comes by itself again', async () => {
    open(shop);
    show();
    expect(screen.queryByRole('region')).toBeNull();
    expect((await note()).textContent).toContain('This is shop');
    // Nobody had touched anything, so the keyboard is on it.
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Look inside'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: /^Show me around/ })).toBeNull();
    expect((await screen.findByText(/It's called "Show me around"/)).textContent).toContain('Settings');
    await waitFor(() => expect(settingsNow().walkthrough.state).toBe('done'));
    act(() => open([['other.ts', 'typescript', ['other']]]));
    act(() => useProject.setState((s) => ({ current: s.current && { ...s.current, id: 'other' } })));
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(at()).toBeNull();
  });
  test('waits until the code was read and no dialog is open', async () => {
    open(shop);
    act(() => useGraph.setState((s) => ({ graph: { ...s.graph, status: 'reading' } })));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    show();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(at()).toBeNull();
    act(() => useGraph.setState((s) => ({ graph: { ...s.graph, status: 'ready' } })));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(at()).toBeNull();
    dialog.remove();
    await note();
  });
  test('put away and taken out again, it has the keyboard', async () => {
    open(shop);
    act(() => begin());
    show();
    await note();
    act(() => useTour.setState({ folded: 'busy' }));
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    // Hidden to this test page, which has no sizes: the tag goes where the work is.
    fireEvent.click(screen.getByRole('button', { name: /^Show me around/, hidden: true }));
    await note();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Look inside'));
  });
  test('arrow keys go through it, and the last one ends it', async () => {
    open([]);
    show();
    await note();
    act(() => finish());
    act(() => begin('agent', true));
    const here = await note();
    fireEvent.keyDown(here, { key: 'ArrowRight' });
    expect(at()).toBe('timeline');
    fireEvent.keyDown(screen.getByRole('region', { name: /^Show me around, 2 of 3/ }), { key: 'ArrowLeft' });
    expect(at()).toBe('agent');
    act(() => next());
    act(() => next());
    act(() => next());
    expect(at()).toBeNull();
  });
});

describe('in a big project, only part of the sheet can be seen', () => {
  const box = (id: string, left: number, width: number) => {
    const element = document.createElement('div');
    element.dataset.box = id;
    const at = { left, top: 0, width, height: 100, right: left + width, bottom: 100 } as DOMRect;
    element.getBoundingClientRect = () => at;
    element.getClientRects = () => [at] as unknown as DOMRectList;
    return element;
  };
  const sheet = (...boxes: HTMLElement[]) => {
    act(() => void openView('blueprint', { focus: null }));
    const tab = Object.values(useWorkspace.getState().tabs).find((t) => t.type === 'blueprint');
    const view = box('', 0, 1000);
    delete view.dataset.box;
    view.dataset.view = tab?.id;
    view.append(...boxes);
    document.body.append(view);
  };
  const begun = () => {
    open([
      ['far/a.ts', 'typescript', ['best']],
      ['near/b.ts', 'typescript', ['shown']],
    ]);
    // The first one is the better example: it has a comment.
    const { graph } = useGraph.getState();
    (graph.symbols['far/a.ts#best'] as SymbolNode).doc = 'Does it.';
    const area = (id: string, files: string[]) => ({ id: `area:${id}`, name: id, files }) as never;
    graph.areas = [area('far', ['far/a.ts']), area('near', ['near/b.ts'])];
  };
  const example = () => useTour.getState().story.example;
  test('the example is in a box that can be pointed at', () => {
    begun();
    sheet(box('area:far', 1200, 100), box('area:near', 100, 100));
    begin();
    expect(example()).toBe('near/b.ts#shown');
  });
  test('the best one is taken when its box is there', () => {
    begun();
    sheet(box('area:far', 300, 100), box('area:near', 100, 100));
    begin();
    expect(example()).toBe('far/a.ts#best');
  });
});

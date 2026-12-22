// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tooltip } from 'radix-ui';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ApiClient, Part, SymbolNode } from '../../../shared';
import { connectApi } from '../../api';
import { useGraph } from '../../state/graph';
import { useSettings } from '../../state/settings';
import { useWorkspace } from '../../workspace/store';
import '../editor';
import { Apart } from './Apart';
import './index';
import { PartsList, takeApart } from './public';

const range = (from: number, to: number) => ({
  start: { line: from, column: 0 },
  end: { line: to, column: 1 },
});
const box = (id: string, from: number, to: number): SymbolNode => ({
  id,
  name: id.split('#')[1] ?? id,
  kind: 'function',
  path: id.split('#')[0] ?? '',
  range: range(from, to),
  nameRange: range(from, from),
  params: [],
  signature: `${id.split('#')[1]}()`,
  exported: true,
  async: false,
  lines: to - from + 1,
  bodyHash: 'h',
});
const step = (id: string, label: string, from: number, to: number, extra: Partial<Part> = {}): Part => ({
  id,
  kind: 'step',
  label,
  range: range(from, to),
  children: [],
  uses: [],
  ...extra,
});
const plan = 'a.ts#plan';
const save = 'b.ts#save';
const byId: Record<string, Part[]> = {
  [plan]: [
    step('c', 'Stop if the shelf is empty', 2, 2, { kind: 'check' }),
    step('l', 'For each tea', 3, 8, {
      kind: 'loop',
      children: [
        step('w', 'Work out the time', 4, 4),
        step('s', 'Save it', 5, 7, { uses: [save], children: [step('n', 'Name it', 6, 6)] }),
      ],
    }),
    step('o', 'Give back the plan', 9, 9, { kind: 'output' }),
  ],
  [save]: [step('k', 'Write the list', 2, 2, { uses: [plan] })],
};

beforeEach(() => {
  const text = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
  connectApi({
    on: () => () => {},
    graph: {
      parts: vi.fn(async (id: string) => byId[id] ?? []),
      parseText: async () => [],
      diagnostics: async () => [],
      setDraft: async () => {},
    },
    files: { read: async (path: string) => ({ path, text, hash: '', size: 1, eol: 'lf', readonly: false }) },
  } as unknown as ApiClient);
  const symbols = { [plan]: box(plan, 1, 10), [save]: box(save, 1, 3) };
  useGraph.setState({
    graph: { version: 1, status: 'ready', files: {}, symbols, wires: {}, areas: [] },
    out: new Map(),
    into: new Map(),
  });
  useSettings.setState((s) => ({ appearance: { ...s.appearance, motion: 'calm' } }));
});
afterEach(cleanup);

const show = async () => {
  render(
    <Tooltip.Provider>
      <Apart params={{ symbolId: plan }} tabId="t" visible />
    </Tooltip.Provider>,
  );
  await screen.findByRole('tree');
};
const item = (name: RegExp) => screen.getByRole('treeitem', { name });

test('is a proper tree: levels, places, and what is open', async () => {
  await show();
  expect(item(/Stop if the shelf/).getAttribute('aria-label')).toBe(
    'Can stop here: Stop if the shelf is empty, line 2',
  );
  expect(item(/For each tea/).getAttribute('aria-expanded')).toBe('true');
  expect(item(/For each tea/).getAttribute('aria-posinset')).toBe('2');
  expect(item(/Save it/).getAttribute('aria-level')).toBe('2');
  expect(item(/Save it/).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getAllByRole('treeitem').filter((i) => i.tabIndex === 0).length).toBe(1);
});

test('the arrow keys walk through it, open and close', async () => {
  await show();
  const user = userEvent.setup();
  item(/Stop if the shelf/).focus();
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(item(/For each tea/));
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(item(/Work out the time/));
  await user.keyboard('{ArrowDown}{ArrowRight}');
  expect(item(/Save it/).getAttribute('aria-expanded')).toBe('true');
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(item(/Name it/));
  await user.keyboard('{ArrowLeft}');
  expect(document.activeElement).toBe(item(/Save it/));
  await user.keyboard('{ArrowLeft}{ArrowLeft}');
  expect(document.activeElement).toBe(item(/For each tea/));
  await user.keyboard('{ArrowLeft}');
  expect(screen.queryByRole('treeitem', { name: /Save it/ })).toBeNull();
  await user.keyboard('{End}');
  expect(document.activeElement).toBe(item(/Give back/));
  expect(screen.getAllByRole('treeitem').filter((i) => i.tabIndex === 0).length).toBe(1);
});

test('a function it uses can be taken apart in place, but never in a circle', async () => {
  await show();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Take save apart here' }));
  const inside = await screen.findByRole('region', { name: 'save' });
  await within(inside).findByRole('treeitem', { name: /Write the list/ });
  expect(within(inside).getByRole('button', { name: /Go to plan/ })).toBeTruthy();
  expect(within(inside).queryByRole('button', { name: /Take plan apart/ })).toBeNull();
  await user.click(within(inside).getByRole('button', { name: 'Put it back' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'save' })).toBeNull());
});

test('a file opens the only function in it, and the button opens all of them', async () => {
  const whole = (name: string, from: number, to: number) => step(`a.ts#${name}`, name, from, to);
  const graph = useGraph.getState().graph;
  useGraph.setState({
    graph: {
      ...graph,
      files: {
        'a.ts': {
          path: 'a.ts',
          lines: 30,
          symbols: ['a.ts#plan', 'a.ts#pour'],
          imports: [],
          packages: [],
        } as never,
      },
      symbols: { ...graph.symbols, 'a.ts#pour': box('a.ts#pour', 12, 20) },
    },
  });
  byId['a.ts'] = [whole('plan', 1, 10), whole('pour', 12, 20)];
  render(
    <Tooltip.Provider>
      <Apart params={{ symbolId: 'a.ts' }} tabId="t" visible />
    </Tooltip.Provider>,
  );
  expect((await screen.findByRole('treeitem', { name: /: plan/ })).getAttribute('aria-expanded')).toBe(
    'false',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Open all parts' }));
  await waitFor(() => expect(item(/: plan/).getAttribute('aria-expanded')).toBe('true'));
  expect(item(/: pour/).getAttribute('aria-expanded')).toBe('true');
  cleanup();
  byId['a.ts'] = [whole('pour', 12, 20)];
  render(
    <Tooltip.Provider>
      <Apart params={{ symbolId: 'a.ts' }} tabId="t" visible />
    </Tooltip.Provider>,
  );
  expect((await screen.findByRole('treeitem', { name: /: pour/ })).getAttribute('aria-expanded')).toBe(
    'true',
  );
});

test('together shows the code whole, and apart brings the pieces back', async () => {
  await show();
  const user = userEvent.setup();
  await user.click(screen.getByRole('radio', { name: 'Together' }));
  expect(screen.queryByRole('tree')).toBeNull();
  await user.click(screen.getByRole('radio', { name: 'Apart' }));
  expect(await screen.findByRole('tree')).toBeTruthy();
});

test('the short list picks a part, and stays short inside a box', async () => {
  const picked: string[] = [];
  render(<PartsList symbolId={plan} onPick={(p) => picked.push(p.label)} compact />);
  const row = await screen.findByRole('button', { name: /For each tea/ });
  expect(screen.queryByRole('button', { name: /Work out the time/ })).toBeNull();
  await userEvent.click(row);
  expect(picked).toEqual(['For each tea']);
});

test('taking something apart twice opens one tab', () => {
  takeApart(plan);
  takeApart(plan);
  expect(Object.values(useWorkspace.getState().tabs).filter((t) => t.type === 'parts').length).toBe(1);
});

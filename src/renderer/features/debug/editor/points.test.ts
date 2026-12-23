// @vitest-environment happy-dom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { beforeEach, expect, test, vi } from 'vitest';
import type { ApiClient } from '../../../../shared';
import { createMemoryApi } from '../../../../web/memory-api';
import { connectApi } from '../../../api';
import { startDebug, useDebug } from '../../../state/debug';
import { points } from './points';

let client: ApiClient;
beforeEach(async () => {
  client = createMemoryApi({});
  connectApi(client);
  startDebug();
  await client.projects.openSample();
  await client.debug.removeAllBreakpoints();
});
const TEXT = 'one\ntwo\n  three\nfour';
async function edit() {
  await client.debug.setBreakpoint({ path: 'a.ts', line: 3 });
  const view = new EditorView({ state: EditorState.create({ doc: TEXT, extensions: points('a.ts') }) });
  await vi.waitFor(() => expect(useDebug.getState().breakpoints).toHaveLength(1));
  await Promise.resolve();
  return view;
}
const lines = async () => (await client.debug.breakpoints()).map((p) => p.line);

test('a breakpoint moves with its line, also when the new line begins right before it', async () => {
  const view = await edit();
  view.dispatch({ changes: { from: 0, insert: 'zero\n' } });
  await vi.waitFor(async () => expect(await lines()).toEqual([4]));
  // Enter at the start of its line, and then two more spaces in front of it.
  const at = view.state.doc.line(4).from;
  view.dispatch({ changes: { from: at, insert: '\n' } });
  view.dispatch({ changes: { from: at + 1, insert: '  ' } });
  await vi.waitFor(async () => expect(await lines()).toEqual([5]));
  view.destroy();
});
test('it goes away with its line, and stays when only the words change', async () => {
  const view = await edit();
  const line = view.state.doc.line(3);
  view.dispatch({ changes: { from: line.from, to: line.to, insert: 'other' } });
  await new Promise((r) => setTimeout(r, 20));
  expect(await lines()).toEqual([3]);
  const now = view.state.doc.line(3);
  view.dispatch({ changes: { from: now.from, to: now.to + 1 } });
  await vi.waitFor(async () => expect(await lines()).toEqual([]));
  view.destroy();
});

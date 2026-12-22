// @vitest-environment happy-dom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ApiClient, GitReady } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { startGit, useGit } from '../../state/git';
import { useSettings } from '../../state/settings';
import { pluggedIn } from '../editor/plug';
import { kindOf } from './hunks';
import { goToChange, marksField } from './in-editor';

let client: ApiClient;
const views: EditorView[] = [];
async function open(path: string) {
  const { text } = await client.files.read(path);
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: text ?? '', extensions: [pluggedIn(path)] }),
  });
  views.push(view);
  return view;
}
const marks = (view: EditorView) => view.state.field(marksField).list;

beforeEach(async () => {
  // A browser says this later. Here it would come in the middle of an update.
  Selection.prototype.collapse = () => {};
  Selection.prototype.extend = () => {};
  client = createMemoryApi({ git: 'ready' });
  connectApi(client);
  startGit();
  await client.projects.openSample();
  await waitFor(() => expect(useGit.getState().git.kind).toBe('ready'));
});
afterEach(async () => {
  for (const view of views.splice(0)) view.destroy();
  await client.projects.close();
});

test('marks what is not in a commit yet, chosen or not, and puts it back', async () => {
  // Part of its changes are chosen for the next commit, and the bars are about the last one.
  const path = 'src/lib/steep.ts';
  expect((useGit.getState().git as GitReady).files.find((f) => f.path === path)?.chosen).toBeTruthy();
  const { before } = await client.git.change(path, 'chosen');
  const view = await open(path);
  await waitFor(() => expect(marks(view).length).toBeGreaterThan(1));
  for (let round = 0; round < 10 && view.state.doc.toString() !== before; round++) {
    expect(goToChange(view, 1)).toBe(true);
    const button = view.dom.querySelector<HTMLButtonElement>('.cm-gitPeek button');
    expect(button?.textContent).toMatch(/Put this back|Take out again/);
    button?.click();
    await waitFor(() => expect(view.dom.querySelector('.cm-gitPeek')).toBeNull());
  }
  expect(view.state.doc.toString()).toBe(before);
});

test('typing in a file that is the same as in the last commit starts a bar, and undoing it ends it', async () => {
  const view = await open('src/lib/clock.ts');
  await waitFor(() => expect(view.state.field(marksField).base).not.toBeNull());
  expect(marks(view)).toEqual([]);
  view.dispatch({ changes: { from: 0, insert: '// new\n' } });
  await waitFor(() => expect(marks(view).map(kindOf)).toEqual(['added']));
  view.dispatch({ changes: { from: 0, to: 7 } });
  await waitFor(() => expect(marks(view)).toEqual([]));
});

test('a file git does not know yet has no bars', async () => {
  const view = await open('tools/import_teas.py');
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(view.state.field(marksField)).toMatchObject({ base: null, list: [] });
});

test('says who wrote the line the cursor is on, and nothing about a line that is not in a commit', async () => {
  const before = useSettings.getState();
  useSettings.setState({ git: { ...before.git, blame: true } });
  const view = await open('src/lib/steep.ts');
  await waitFor(() => expect(marks(view).length).toBeGreaterThan(0));
  view.focus();
  const by = () => view.dom.querySelector('.cm-gitBy')?.textContent;
  view.dispatch({ selection: { anchor: 0 } });
  await waitFor(() => expect(by()).toMatch(/^(Sam|Noor), .+: .+/), { timeout: 3000 });
  view.dispatch({ selection: { anchor: marks(view)[0]!.from } });
  expect(by()).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(by()).toBeUndefined();
  view.dispatch({ selection: { anchor: 0 } });
  await waitFor(() => expect(by()).toBeTruthy(), { timeout: 3000 });
  useSettings.setState({ git: { ...before.git, blame: false } });
  expect(by()).toBeUndefined();
});

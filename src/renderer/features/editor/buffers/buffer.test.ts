// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../../../../shared';
import { useProject } from '../../../state/project';
import { agent, fakeApi, settle } from '../testing/fake-api';
import { Buffer } from './buffer';
import { drafts, MemoryDrafts } from './drafts';

const path = 'src/tea.ts';
const start = 'one\ntwo\nthree\nfour\nfive\nsix\n';
let fake: ReturnType<typeof fakeApi>;
let store: MemoryDrafts;
const made: Buffer[] = [];

async function openBuffer(at = path) {
  const buffer = new Buffer(at, 'p1');
  made.push(buffer);
  await buffer.opened;
  fake.emitter.on('files:changed', (changes) => {
    for (const change of changes) if (change.path === at) void buffer.refresh(change.actor);
  });
  return buffer;
}
function viewOf(buffer: Buffer) {
  const view = new EditorView({
    doc: buffer.startingDoc,
    dispatchTransactions: (trs, v) => buffer.dispatch(trs, v),
  });
  buffer.attach(view);
  return view;
}
const typeAt = (view: EditorView, text: string, word: string) => {
  const from = view.state.doc.toString().indexOf(word);
  view.dispatch({
    changes: { from, to: from + word.length, insert: text },
    selection: { anchor: from + text.length },
    userEvent: 'input.type',
  });
};

beforeEach(() => {
  useProject.setState({ current: { id: 'p1' } as Project });
  fake = fakeApi({ [path]: start });
  store = new MemoryDrafts();
  drafts.store = store;
});
afterEach(async () => {
  for (const buffer of made.splice(0)) await buffer.close();
});

describe('saving', () => {
  it('writes the text and is clean again', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'TWO', 'two');
    expect(buffer.info.dirty).toBe(true);
    expect(await buffer.save()).toBe('saved');
    expect(fake.disk.get(path)).toBe(start.replace('two', 'TWO'));
    expect(buffer.info.dirty).toBe(false);
  });
  it('stays unsaved when typing went on during the save', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'TWO', 'two');
    const saving = buffer.save();
    await Promise.resolve();
    typeAt(view, 'THREE', 'three');
    await saving;
    expect(buffer.info.dirty).toBe(true);
    await buffer.save();
    expect(fake.disk.get(path)).toBe(start.replace('two', 'TWO').replace('three', 'THREE'));
  });
  it('takes in an agent that wrote elsewhere in the file a moment before, and saves both', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'ONE', 'one');
    let once = true;
    fake.hooks.beforeSave = () => {
      if (once) fake.disk.set(path, start.replace('six', 'SIX'));
      once = false;
    };
    expect(await buffer.save()).toBe('saved');
    expect(fake.disk.get(path)).toBe(start.replace('one', 'ONE').replace('six', 'SIX'));
    expect(view.state.doc.toString()).toBe(fake.disk.get(path));
  });
  it('never overwrites when both changed the same line', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'mine', 'three');
    const theirs = start.replace('three', 'theirs');
    fake.disk.set(path, theirs);
    expect(await buffer.save()).toBe('clash');
    expect(fake.disk.get(path)).toBe(theirs);
    expect(view.state.doc.toString()).toContain('mine');
    expect(await buffer.save()).toBe('clash');
  });
  it('keeps the text and says so when the disk refuses', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'TWO', 'two');
    fake.api.files.save = async () => {
      throw new Error('The disk is full.');
    };
    await expect(buffer.save()).rejects.toThrow('The disk is full.');
    expect(buffer.info.dirty).toBe(true);
    expect(buffer.info.saving).toBe(false);
    expect(view.state.doc.toString()).toContain('TWO');
  });
});

describe('when an agent changes the file', () => {
  it('shows the new version and keeps the cursor on the same word', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    view.dispatch({ selection: { anchor: start.indexOf('four') + 2 } });
    fake.write(path, `zero\n${start.replace('two', 'two and a half')}`);
    await settle();
    expect(view.state.doc.toString()).toBe(fake.disk.get(path));
    expect(view.state.sliceDoc(view.state.selection.main.head - 2, view.state.selection.main.head + 2)).toBe(
      'four',
    );
    expect(buffer.info.dirty).toBe(false);
  });
  it('brings both together when the lines are apart, and stays unsaved', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'ONE', 'one');
    fake.write(path, start.replace('six', 'SIX'));
    await settle();
    expect(view.state.doc.toString()).toBe(start.replace('one', 'ONE').replace('six', 'SIX'));
    expect(buffer.info.dirty).toBe(true);
    expect(buffer.info.clash).toBeNull();
    await buffer.save();
    expect(fake.disk.get(path)).toBe(start.replace('one', 'ONE').replace('six', 'SIX'));
  });
  it('asks when they changed the same line, and saves the choice', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'mine', 'three');
    fake.write(path, start.replace('three', 'theirs').replace('six', 'SIX'));
    await settle();
    expect(buffer.info.clash?.actor).toEqual(agent);
    expect(view.state.doc.toString()).toBe(start.replace('three', 'mine'));
    const merge = buffer.compare();
    expect(merge?.places).toBe(1);
    buffer.settle(start.replace('three', 'mine\ntheirs').replace('six', 'SIX'));
    expect(await buffer.save()).toBe('saved');
    expect(fake.disk.get(path)).toBe(start.replace('three', 'mine\ntheirs').replace('six', 'SIX'));
  });
  it('settles by itself when the person undoes their side', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'mine', 'three');
    const theirs = start.replace('three', 'theirs');
    fake.write(path, theirs);
    await settle();
    expect(buffer.info.clash).not.toBeNull();
    buffer.undo(view);
    expect(buffer.info.clash).toBeNull();
    expect(view.state.doc.toString()).toBe(theirs);
    expect(buffer.info.dirty).toBe(false);
  });
  it('follows many quick writes while the person types between them', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    for (let i = 0; i < 12; i++) {
      fake.write(path, `${fake.disk.get(path)}agent ${i}\n`);
      const at = view.state.doc.line(1).to;
      view.dispatch({ changes: { from: at, insert: String(i % 10) }, userEvent: 'input.type' });
      if (i % 3 === 0) await settle();
      if (i % 5 === 0) void buffer.save();
    }
    await settle(5);
    await buffer.save();
    await settle();
    const theirs = Array.from({ length: 12 }, (_, i) => `agent ${i}\n`).join('');
    expect(fake.disk.get(path)).toBe(`one012345678901\n${start.slice(4)}${theirs}`);
    expect(view.state.doc.toString()).toBe(fake.disk.get(path));
    expect(buffer.info.dirty).toBe(false);
  });
  it('leaves the text here when the file is removed, and can put it back', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    fake.remove(path);
    await settle();
    expect(buffer.info.gone).toEqual(agent);
    expect(view.state.doc.toString()).toBe(start);
    expect(await buffer.save()).toBe('saved');
    expect(fake.disk.get(path)).toBe(start);
    expect(buffer.info.gone).toBeNull();
  });
  it('does nothing when it hears about its own save', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    typeAt(view, 'TWO', 'two');
    await buffer.save();
    await settle();
    const update = vi.spyOn(view, 'update');
    await buffer.refresh({ kind: 'you' });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('undo', () => {
  it('is shared by two panes and skips over what an agent did', async () => {
    const buffer = await openBuffer();
    const left = viewOf(buffer);
    const right = viewOf(buffer);
    typeAt(left, 'ONE', 'one');
    expect(right.state.doc.toString()).toBe(left.state.doc.toString());
    fake.write(path, start.replace('six', 'SIX'));
    await settle();
    typeAt(right, 'TWO', 'two');
    buffer.undo(left);
    buffer.undo(left);
    expect(left.state.doc.toString()).toBe(start.replace('six', 'SIX'));
    expect(right.state.doc.toString()).toBe(left.state.doc.toString());
    buffer.redo(right);
    expect(left.state.doc.toString()).toContain('ONE');
  });
});

describe('text that was never saved', () => {
  it('comes back after a crash', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'TWO', 'two');
    await buffer.keepDraft();
    // No close(): the app just stopped.
    const again = await openBuffer();
    expect(again.text).toBe(start.replace('two', 'TWO'));
    expect(again.info.restored).not.toBeNull();
    expect(again.info.dirty).toBe(true);
    again.discard();
    expect(again.text).toBe(start);
    await settle();
    expect(store.kept.size).toBe(0);
  });
  it('is brought together with what changed on disk since', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'ONE', 'one');
    await buffer.keepDraft();
    fake.disk.set(path, start.replace('six', 'SIX'));
    const again = await openBuffer();
    expect(again.text).toBe(start.replace('one', 'ONE').replace('six', 'SIX'));
    expect(again.info.dirty).toBe(true);
  });
  it('asks when the disk has another version of the same line', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'mine', 'three');
    await buffer.keepDraft();
    fake.disk.set(path, start.replace('three', 'theirs'));
    const again = await openBuffer();
    expect(again.text).toContain('mine');
    expect(again.info.clash).not.toBeNull();
  });
  it('is kept every now and then while someone types without a pause', async () => {
    const buffer = await openBuffer();
    const view = viewOf(buffer);
    for (let i = 0; i < 30; i++) {
      view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
      await settle(80);
    }
    expect([...store.kept.values()][0]?.text.startsWith('xxxxx')).toBe(true);
  });
  it('comes back even when the file is gone', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'TWO', 'two');
    await buffer.keepDraft();
    fake.disk.delete(path);
    const again = await openBuffer();
    expect(again.text).toBe(start.replace('two', 'TWO'));
    expect(again.info.gone).not.toBeNull();
    expect(await again.save()).toBe('saved');
    expect(fake.disk.get(path)).toBe(start.replace('two', 'TWO'));
  });
  it('is forgotten once saved', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'TWO', 'two');
    await buffer.keepDraft();
    expect(store.kept.size).toBe(1);
    await buffer.save();
    expect(store.kept.size).toBe(0);
  });
});

describe('another project with a file of the same name', () => {
  it('never gets this text, and never puts its own in here', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'TWO', 'two');
    // Between asking and answering, the other project is opened. It started from the same files.
    fake.hooks.beforeSave = () => {
      fake.disk.set(path, start.replace('six', 'other project'));
      useProject.setState({ current: { id: 'p2' } as Project });
    };
    expect(await buffer.save()).toBe('failed');
    expect(buffer.text).toBe(start.replace('two', 'TWO'));
    fake.hooks.beforeSave = undefined;
    fake.disk.set(path, start);
    expect(await buffer.save()).toBe('failed');
    await buffer.refresh(agent);
    expect(fake.disk.get(path)).toBe(start);
  });
});

describe('a file that gets another name', () => {
  it('takes unsaved text along', async () => {
    const buffer = await openBuffer();
    typeAt(viewOf(buffer), 'TWO', 'two');
    const next = 'src/leaf.ts';
    fake.disk.set(next, start);
    fake.disk.delete(path);
    buffer.moveTo(next);
    const there = await openBuffer(next);
    expect(there.text).toBe(start.replace('two', 'TWO'));
    expect(there.info.dirty).toBe(true);
    // They're in the middle of typing it, so it isn't text "from last time".
    expect(there.info.restored).toBeNull();
    await settle(350);
    expect([...store.kept.values()].map((d) => d.moving)).toEqual([undefined]);
    expect([...store.kept.keys()]).toEqual([`p1\n${next}`]);
  });
});

// @vitest-environment happy-dom
/** Every feature's shortcuts together, because two of them can't see each other's. */
import { beforeAll, describe, expect, it } from 'vitest';
import './features';
import { registerFrameCommands } from '../workspace/commands';
import { keysOf, normalKeys } from '../workspace/keys';
import { allCommands, allTiles } from '../workspace/registry';

/** The same keys on purpose: each does the same kind of thing in its own place. */
const SHARED = [
  ['blueprint.find', 'editor.find'],
  // While a program stands still, these walk through it.
  ['debug.goOn', 'debug.start'],
  ['debug.into', 'view.fullscreen'],
  ['debug.out', 'view.focus'],
  ['editor.about', 'notes.about'],
];

describe('the shortcuts the app comes with', () => {
  const byKeys = new Map<string, string[]>();
  beforeAll(() => {
    registerFrameCommands();
    for (const command of allCommands()) {
      const keys = normalKeys(keysOf(command, {}) ?? '');
      if (keys) byKeys.set(keys, [...(byKeys.get(keys) ?? []), command.id].sort());
    }
  });

  it('do one thing each', () => {
    const doubles = [...byKeys.values()].filter((ids) => ids.length > 1);
    expect(doubles.sort()).toEqual(SHARED);
  });
  it('write no characters on any keyboard', () => {
    // Ctrl+Alt is AltGr: Ctrl+Alt+S writes ś in Polish, Ctrl+Alt+Q writes @ in German.
    const writes = [...byKeys.keys()].filter((k) => /^Ctrl\+Alt\+(Shift\+)?.$/.test(k));
    expect(writes).toEqual([]);
  });
  it("aren't keys Windows keeps for itself", () => {
    const taken = ['Alt+F4', 'Alt+Tab', 'Alt+Space', 'Alt+Escape', 'Ctrl+Escape', 'Ctrl+Shift+Escape'];
    expect(taken.filter((k) => byKeys.has(k))).toEqual([]);
  });
  it('give the tiles in the sidebar Alt and their number', () => {
    const missing = allTiles().filter((_, i) => !byKeys.has(`Alt+${i + 1}`));
    expect(missing.map((t) => t.type)).toEqual([]);
  });
});

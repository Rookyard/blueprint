import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstOpening, LIMITS, type StageWindow } from './first-opening';

/** The film's window, as far as Electron is concerned. */
class FakeStage extends EventEmitter {
  gone = false;
  focused = true;
  told: string[] = [];
  webContents = Object.assign(new EventEmitter(), {
    send: (_channel: string, word: string) => void this.told.push(word),
  });
  isDestroyed = () => this.gone;
  isFocused = () => this.focused;
  destroy = () => {
    this.gone = true;
    this.emit('closed');
  };
}
let stages: FakeStage[];
let shown: string[];
let other: boolean;
let isAppGone: boolean;
let film: FirstOpening;
const stage = () => stages.at(-1) as FakeStage;
beforeEach(() => {
  vi.useFakeTimers();
  stages = [];
  shown = [];
  other = false;
  isAppGone = false;
  film = new FirstOpening({
    open: () => {
      const made = new FakeStage();
      stages.push(made);
      return made as unknown as StageWindow;
    },
    show: (how) => {
      if (isAppGone) throw new TypeError('Object has been destroyed');
      shown.push(how);
    },
    inUse: () => other,
  });
});
afterEach(() => vi.useRealTimers());

const givenBack = () => {
  expect(film.playing).toBe(false);
  expect(stage().gone).toBe(true);
  expect(shown.at(-1)).toBe('front');
  // Nothing is left that could go off later.
  expect(vi.getTimerCount()).toBe(0);
};

describe('the film of the very first start', () => {
  it("gives the screen back when the app's window is gone already", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    film.play();
    const landed = vi.fn();
    void film.behind().then(landed);
    isAppGone = true;
    film.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(film.playing).toBe(false);
    expect(stage().gone).toBe(true);
    expect(landed).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    vi.restoreAllMocks();
  });
  it('lets the window come up behind it, hands over, and goes', async () => {
    film.play();
    const landed = vi.fn();
    void film.behind().then(landed);
    expect(stage().told).toContain('ready');
    film.hear('playing');
    vi.advanceTimersByTime(LIMITS.starts + 1000);
    expect(film.playing).toBe(true);
    film.hear('covered');
    expect(shown).toEqual(['behind']);
    await vi.advanceTimersByTimeAsync(0);
    expect(landed).not.toHaveBeenCalled();
    film.hear('landing');
    await vi.advanceTimersByTimeAsync(0);
    expect(landed).toHaveBeenCalledOnce();
    expect(stage().gone).toBe(false);
    film.hear('gone');
    givenBack();
    expect(shown).toEqual(['behind', 'front']);
  });

  it.each([
    ['the window is closed', (s: FakeStage) => s.emit('close')],
    ['the page crashes', (s: FakeStage) => s.webContents.emit('render-process-gone')],
    ['the page stops answering', (s: FakeStage) => s.emit('unresponsive')],
    ['the page is missing', (s: FakeStage) => s.webContents.emit('did-fail-load')],
    ['the app closes, or a screen is unplugged', () => film.end()],
    ['the page never starts', () => vi.advanceTimersByTime(LIMITS.starts)],
  ])('gives the screen back when %s', async (_what, happen) => {
    film.play();
    const waiting = film.behind();
    happen(stage());
    givenBack();
    // The room behind doesn't wait for a film that's gone.
    await expect(waiting).resolves.toBeUndefined();
  });

  it('gives the screen back after a while, whatever the page says', () => {
    film.play();
    film.hear('playing');
    vi.advanceTimersByTime(LIMITS.whole - 1);
    expect(film.playing).toBe(true);
    vi.advanceTimersByTime(1);
    givenBack();
  });
  it('gives the screen back when a key does nothing', () => {
    film.play();
    film.hear('playing');
    stage().webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
    vi.advanceTimersByTime(LIMITS.key / 2);
    // Pressing it again and again doesn't make them wait longer.
    stage().webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
    vi.advanceTimersByTime(LIMITS.key / 2);
    givenBack();
  });

  it("goes when someone switches to another app, and doesn't take the keyboard back", () => {
    film.play();
    film.hear('playing');
    // It didn't have the keyboard yet, so nobody left.
    stage().emit('blur');
    vi.advanceTimersByTime(1000);
    expect(film.playing).toBe(true);
    stage().emit('focus');
    stage().focused = false;
    stage().emit('blur');
    vi.advanceTimersByTime(LIMITS.away);
    expect(stage().told).toContain('skip');
    vi.advanceTimersByTime(LIMITS.leaves);
    expect(stage().gone).toBe(true);
    expect(shown.at(-1)).toBe('behind');
  });
  it('stays when the keyboard was away for a blink, or went to our own window', () => {
    film.play();
    film.hear('playing');
    stage().emit('focus');
    stage().emit('blur');
    vi.advanceTimersByTime(LIMITS.away / 2);
    stage().emit('focus');
    vi.advanceTimersByTime(LIMITS.away);
    stage().focused = false;
    other = true;
    stage().emit('blur');
    vi.advanceTimersByTime(LIMITS.away);
    expect(stage().told).not.toContain('skip');
  });

  it('shows the window when there can be no film', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    film = new FirstOpening({
      open: () => {
        throw new Error('no window');
      },
      show: (how) => void shown.push(how),
      inUse: () => false,
    });
    film.play();
    expect(shown).toEqual(['front']);
    await expect(film.behind()).resolves.toBeUndefined();
    quiet.mockRestore();
  });
  it("plays again without minding the first one's goodbye", () => {
    film.play();
    const old = stage();
    film.hear('gone');
    film.play();
    old.emit('closed');
    old.webContents.emit('render-process-gone');
    expect(film.playing).toBe(true);
    film.play();
    expect(stages).toHaveLength(2);
    // Its app is ready from the start.
    film.end();
    void film.behind();
    film.play();
    expect(stage().told).toEqual(['ready']);
  });
});

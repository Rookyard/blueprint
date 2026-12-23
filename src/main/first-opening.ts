/**
 * The very first start takes over the whole screen, and this gives it back. The film plays in a window of
 * its own over everything. Whatever goes wrong there, a key, a clock or the system ends it, and the app's
 * window is there as if nothing had been. No Electron in here, so every way it can end is tested.
 */
import type { StageNews } from '../shared/stage';

/** The window of the film, as much of it as this needs. */
export interface StageWindow {
  isDestroyed(): boolean;
  isFocused(): boolean;
  destroy(): void;
  on(event: string, listener: (...args: never[]) => void): unknown;
  webContents: {
    on(event: string, listener: (...args: never[]) => void): unknown;
    send(channel: string, word: 'ready' | 'skip'): void;
  };
}
export interface Parts {
  /** Opens the film's window over the screen the app's window is on. Null when that can't be. */
  open(): StageWindow | null;
  /** Brings the app's window up: behind the film, or to the front with the keyboard. */
  show(how: 'behind' | 'front'): void;
  /** Is another window of ours the one that's used? */
  inUse(): boolean;
}

/** Milliseconds. */
export const LIMITS = {
  /** Whatever happens, the screen is theirs again after this. */
  whole: 30_000,
  /** The film has to be there by then. */
  starts: 6_000,
  /** After a key, the film goes to its end by itself. If it doesn't, it hangs. */
  key: 1_500,
  /** Someone who's in another app for this long has left. */
  away: 400,
  leaves: 800,
};

export class FirstOpening {
  private stage: StageWindow | null = null;
  private timers = new Map<string, NodeJS.Timeout>();
  private landing: Array<() => void> = [];
  private appIsReady = false;
  private landed = false;
  private away = false;

  constructor(private parts: Parts) {}

  get playing(): boolean {
    return this.stage !== null;
  }
  /** Is this the film's own page? */
  owns(contents: unknown): boolean {
    return this.stage !== null && this.stage.webContents === contents;
  }

  play(): void {
    if (this.stage) return;
    this.landed = false;
    this.away = false;
    let stage: StageWindow | null = null;
    try {
      stage = this.parts.open();
    } catch (error) {
      console.error('[opening] the film has no window', error);
    }
    if (!stage) {
      this.parts.show('front');
      return;
    }
    this.stage = stage;
    const only =
      (run: (...args: never[]) => void) =>
      (...args: never[]) => {
        // An older film's window can still say goodbye while a new one plays.
        if (this.stage === stage) run(...args);
      };
    const end = only(() => this.end());
    this.after('whole', LIMITS.whole);
    this.after('starts', LIMITS.starts);
    stage.on('close', end);
    stage.on('closed', end);
    stage.on('unresponsive', end);
    stage.webContents.on('render-process-gone', end);
    stage.webContents.on('did-fail-load', end);
    stage.webContents.on('preload-error', end);
    // This comes before the page gets the key, so it also works when the page hangs.
    stage.webContents.on(
      'before-input-event',
      only((_event: never, input: { type?: string }) => {
        if (input.type === 'keyDown' && !this.timers.has('key')) this.after('key', LIMITS.key);
      }),
    );
    // Someone who goes to another app gets the whole screen back, not only a place in front of this.
    let used = false;
    stage.on(
      'focus',
      only(() => {
        used = true;
        this.stop('away');
      }),
    );
    stage.on(
      'blur',
      only(() => {
        if (used) this.start('away', LIMITS.away, () => this.left(stage));
      }),
    );
    if (this.appIsReady) this.tell('ready');
  }
  private left(stage: StageWindow) {
    if (stage.isDestroyed() || stage.isFocused() || this.parts.inUse()) return;
    this.away = true;
    this.tell('skip');
    this.start('leaves', LIMITS.leaves, () => this.end());
  }

  /** What the film says about itself. */
  hear(news: StageNews): void {
    if (!this.stage) return;
    if (news === 'playing') {
      this.stop('starts');
      if (this.appIsReady) this.tell('ready');
    } else if (news === 'covered') this.parts.show('behind');
    else if (news === 'landing') this.land();
    else this.end();
  }

  /** The room behind the film is ready. Answers when the film hands over to it. */
  behind(): Promise<void> {
    this.appIsReady = true;
    if (!this.stage || this.landed) return Promise.resolve();
    this.tell('ready');
    return new Promise((resolve) => this.landing.push(resolve));
  }
  /** The app's window starts again from nothing. */
  forget(): void {
    this.appIsReady = false;
  }

  /** Gives the screen back now. Safe to call at any time. */
  end(): void {
    const { stage } = this;
    if (!stage) return;
    // Someone who went to another app keeps the keyboard there.
    const front = !this.away;
    this.stage = null;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    try {
      this.land();
      // The app's window comes first, so there's no moment where another app gets the keyboard.
      this.parts.show(front ? 'front' : 'behind');
    } catch (error) {
      console.error('[opening] the window behind the film is gone', error);
    } finally {
      // Nothing else would ever take it away again: its clocks have stopped.
      if (!stage.isDestroyed()) stage.destroy();
    }
  }

  private land() {
    this.landed = true;
    for (const tell of this.landing.splice(0)) tell();
  }
  private tell(word: 'ready' | 'skip') {
    if (this.stage && !this.stage.isDestroyed()) this.stage.webContents.send('stage', word);
  }
  private after(name: keyof typeof LIMITS, ms: number) {
    this.start(name, ms, () => this.end());
  }
  private start(name: string, ms: number, run: () => void) {
    this.stop(name);
    this.timers.set(
      name,
      setTimeout(() => {
        this.timers.delete(name);
        run();
      }, ms),
    );
  }
  private stop(name: string) {
    clearTimeout(this.timers.get(name));
    this.timers.delete(name);
  }
}

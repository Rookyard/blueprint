/** Keeps what a terminal printed, up to a limit, so it can be shown again. */
export class Output {
  private chunks: string[] = [];
  private size = 0;
  constructor(private limit = 400_000) {}

  add(text: string) {
    // One enormous piece: only its end can matter.
    const piece = text.length > this.limit ? text.slice(-this.limit) : text;
    this.chunks.push(piece);
    this.size += piece.length;
    // Many tiny pieces cost more than their text, so join them now and then.
    if (this.chunks.length > 512) this.chunks = [this.chunks.join('')];
    if (this.size > this.limit * 1.25) this.trim();
  }
  /** Cuts at the start of a line, so what's left never begins halfway through a color code. */
  private trim() {
    const all = this.chunks.join('');
    let start = all.length - this.limit;
    const line = all.indexOf('\n', start);
    if (line !== -1 && line - start < 20_000) start = line + 1;
    const kept = all.slice(start);
    this.chunks = [`\x1b[0m${kept}`];
    this.size = kept.length + 4;
  }
  text(): string {
    if (this.chunks.length > 1) this.chunks = [this.chunks.join('')];
    return this.chunks[0] ?? '';
  }
}

/**
 * Sends output on in batches, and holds the program back while the window hasn't caught up.
 * Without this, one `yes` or a runaway log fills the memory faster than anything can draw it.
 */
export class Flow {
  private waiting: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private rescue: NodeJS.Timeout | null = null;
  /** Characters sent that the window hasn't said it drew. */
  private open = 0;
  private held = false;

  constructor(
    private send: (text: string) => void,
    private hold: (on: boolean) => void,
    private limits = { high: 400_000, low: 80_000, every: 8, patience: 4000 },
  ) {}

  push(text: string) {
    this.waiting.push(text);
    this.timer ??= setTimeout(() => this.flush(), this.limits.every);
  }
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.waiting.length === 0) return;
    const text = this.waiting.join('');
    this.waiting = [];
    this.open += text.length;
    this.send(text);
    if (!this.held && this.open > this.limits.high) {
      this.held = true;
      this.hold(true);
      this.wait();
    }
  }
  /** The window drew this much. */
  received(characters: number) {
    this.open = Math.max(0, this.open - characters);
    if (this.held && this.open <= this.limits.low) this.release();
    else if (this.held) this.wait();
  }
  /** Nobody is keeping count anymore, for example after the window was reloaded. */
  reset() {
    this.open = 0;
    if (this.held) this.release();
  }
  stop() {
    if (this.timer) clearTimeout(this.timer);
    if (this.rescue) clearTimeout(this.rescue);
    this.timer = null;
    this.rescue = null;
    this.waiting = [];
  }
  private release() {
    if (this.rescue) clearTimeout(this.rescue);
    this.rescue = null;
    this.held = false;
    this.hold(false);
  }
  /** A program must never stay frozen because the window forgot to answer. */
  private wait() {
    if (this.rescue) clearTimeout(this.rescue);
    this.rescue = setTimeout(() => this.reset(), this.limits.patience);
    this.rescue.unref?.();
  }
}

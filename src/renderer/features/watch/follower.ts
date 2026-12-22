/**
 * Decides when the view moves. Agents jump around quickly, so a place counts only after an agent
 * stayed there for a moment. Places visited for less are skipped, which keeps the view from flickering.
 */
export interface Spot<T> {
  /** Changes when the agent is somewhere else, not when it types another letter. */
  key: string;
  sessionId: string;
  value: T;
}
interface Options<T> {
  /** Milliseconds an agent has to stay somewhere before the view goes there. */
  settle?: number;
  /** Before the view leaves one agent for another. */
  settleAgent?: number;
  /** The view moved to another place. */
  onMove: (spot: Spot<T>, from: Spot<T> | null) => void;
  /** Same place, something new to show. */
  onUpdate: (spot: Spot<T>) => void;
  /** How many places went by since the last move. */
  onPassing?: (count: number) => void;
}

export class Follower<T> {
  private shown: Spot<T> | null = null;
  private next: Spot<T> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest = new Map<string, Spot<T>>();
  private passing = 0;
  private held = false;
  /** `latest` goes to whoever arrived somewhere last. */
  private who = 'latest';

  constructor(private options: Options<T>) {}

  get current() {
    return this.shown;
  }

  /** An agent is somewhere, or typed one more letter there. */
  see(spot: Spot<T>) {
    const before = this.latest.get(spot.sessionId);
    this.latest.set(spot.sessionId, spot);
    const arrived = before?.key !== spot.key;
    if (this.who !== 'latest' && this.who !== spot.sessionId) return;
    if (spot.key === this.shown?.key) {
      this.shown = spot;
      if (arrived && this.next?.sessionId === spot.sessionId) {
        this.drop();
        this.settled();
      }
      this.options.onUpdate(spot);
      return;
    }
    if (this.held) return;
    if (!this.shown) {
      this.move(spot);
      return;
    }
    if (spot.key === this.next?.key) {
      this.next = spot;
      return;
    }
    if (!arrived) return;
    if (this.next && spot.sessionId === this.shown.sessionId) {
      this.passing++;
      this.options.onPassing?.(this.passing);
    }
    const { settle = 400, settleAgent = 1400 } = this.options;
    const sameAgent = spot.sessionId === this.shown.sessionId;
    const alone = !this.latest.has(this.shown.sessionId);
    this.wait(spot, sameAgent || alone ? settle : settleAgent);
  }

  /** The agent isn't on anything anymore. What's on screen stays. */
  idle(sessionId: string) {
    this.latest.delete(sessionId);
    // The last place it was, when it's on screen already or nobody else is at work: that's still worth
    // going to. It may have stopped there to ask something.
    const onScreen = this.shown?.sessionId === sessionId;
    if (this.next?.sessionId === sessionId && !onScreen && this.latest.size > 0) this.drop();
    // Someone else may have been working all along.
    const other = [...this.latest.values()].at(-1);
    const free = this.who === 'latest' && !this.held && !this.next;
    if (free && other && this.shown?.sessionId === sessionId) this.wait(other, this.options.settle ?? 400);
  }

  /** Follow one agent, or `latest`. */
  choose(who: string) {
    this.who = who;
    const spot = who === 'latest' ? null : this.latest.get(who);
    if (spot && spot.key !== this.shown?.key) this.move(spot);
  }

  /** Stop moving. What's on screen keeps updating while the agent stays there. */
  hold() {
    this.held = true;
    this.drop();
  }
  /** Move again, straight to where the agent is now. */
  release() {
    this.held = false;
    const spot =
      this.who === 'latest'
        ? ((this.shown && this.latest.get(this.shown.sessionId)) ?? [...this.latest.values()].at(-1))
        : this.latest.get(this.who);
    if (spot && spot.key !== this.shown?.key) this.move(spot);
  }
  get holding() {
    return this.held;
  }

  clear() {
    this.drop();
    this.latest.clear();
    this.shown = null;
    this.held = false;
  }

  private wait(spot: Spot<T>, ms: number) {
    this.drop();
    this.next = spot;
    this.timer = setTimeout(() => {
      const next = this.next;
      this.timer = null;
      this.next = null;
      if (next) this.move(next);
    }, ms);
  }
  private drop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.next = null;
  }
  private move(spot: Spot<T>) {
    const from = this.shown;
    this.drop();
    this.shown = spot;
    this.settled();
    this.options.onMove(spot, from);
    // It stopped on its way here, and somebody else is still at work.
    const other = [...this.latest.values()].at(-1);
    if (other && this.who === 'latest' && !this.held && !this.latest.has(spot.sessionId)) {
      this.wait(other, this.options.settleAgent ?? 1400);
    }
  }
  private settled() {
    if (!this.passing) return;
    this.passing = 0;
    this.options.onPassing?.(0);
  }
}

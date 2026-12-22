import type { ChatItem } from '../../../shared';

/** Collects changes to a conversation and sends the newest version of each about every 30 ms. */
export class ItemBatch {
  private waiting = new Map<string, ChatItem>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private send: (items: ChatItem[]) => void,
    private pause = 30,
  ) {}

  add(item: ChatItem) {
    this.waiting.set(item.id, item);
    this.timer ??= setTimeout(() => this.flush(), this.pause);
  }
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.waiting.size === 0) return;
    const items = [...this.waiting.values()];
    this.waiting.clear();
    this.send(items);
  }
}

/** Lets the first value through at once, then only the newest one per pause. */
export class Latest<T> {
  private next: { value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private send: (value: T) => void,
    private pause = 30,
  ) {}

  push(value: T) {
    if (this.timer) {
      this.next = { value };
      return;
    }
    this.send(value);
    this.timer = setTimeout(() => {
      this.timer = null;
      const { next } = this;
      this.next = null;
      if (next) this.push(next.value);
    }, this.pause);
  }
  /** Forgets anything waiting and sends this right away. */
  now(value: T) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.next = null;
    this.send(value);
  }
}

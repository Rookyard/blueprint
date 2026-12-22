/** Long work in short pieces, so typing, hovering and drawing never wait for it. */

// Kept from the start, so tests that replace the clock don't stop it.
const immediate: ((run: () => void) => unknown) | undefined =
  typeof setImmediate === 'function' ? setImmediate : undefined;
let channel: MessageChannel | undefined;
const waiting: Array<() => void> = [];

export function pause(): Promise<void> {
  return new Promise((resolve) => {
    if (immediate) {
      immediate(resolve);
      return;
    }
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });
}

/** `await slice.rest()` between steps: gives way only when enough time went by. */
export class Slice {
  private since = performance.now();
  constructor(private most = 12) {}
  async rest(): Promise<void> {
    if (performance.now() - this.since < this.most) return;
    await pause();
    this.since = performance.now();
  }
}

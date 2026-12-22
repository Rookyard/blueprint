/** Ways to do a lot of work without holding everyone else up. */

const SLICE = 12;

/** Call `rest()` often. Every few milliseconds it lets the rest of the app have a turn. */
export class Pace {
  private since = performance.now();
  async rest(): Promise<void> {
    if (performance.now() - this.since < SLICE) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    this.since = performance.now();
  }
}

/** Like `Promise.all(items.map(work))`, with only so many running at once. Keeps the order. */
export async function mapSome<T, R>(
  items: readonly T[],
  atOnce: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, lane));
  return results;
}

/** Runs one thing at a time, in the order they were asked for. */
export class Queue {
  private last: Promise<unknown> = Promise.resolve();
  run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.last.then(work, work);
    this.last = result.catch(() => {});
    return result;
  }
}

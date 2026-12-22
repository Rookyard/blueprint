import type { Folder } from '../core/platform';
import { toBytes, toText } from '../core/platform';

/** A small JSON file, written safely. A damaged file is kept aside, not overwritten. */
export class JsonFile<T> {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private folder: Folder,
    private path: string,
    private parse: (raw: unknown) => T,
  ) {}

  async read(): Promise<T> {
    const bytes = await this.folder.read(this.path);
    if (!bytes) return this.parse(undefined);
    try {
      return this.parse(JSON.parse(toText(bytes)));
    } catch (error) {
      console.error(`[data] ${this.path} couldn't be read, starting fresh`, error);
      await this.folder.write(`${this.path}.damaged-${Date.now()}`, bytes);
      return this.parse(undefined);
    }
  }
  write(value: T): Promise<void> {
    const work = this.queue.then(() =>
      this.folder.write(this.path, toBytes(`${JSON.stringify(value, null, 2)}\n`)),
    );
    this.queue = work.catch(() => {});
    return work;
  }
}

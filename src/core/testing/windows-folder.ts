import type { Folder } from '../platform';
import { MemoryFolder } from '../platform/memory';

/** Finds files whatever the case of the letters, and remembers how they were first written. Like Windows. */
export class WindowsFolder extends MemoryFolder implements Folder {
  /** The spelling the disk has for each part of a path that exists, and the given one for the rest. */
  private async real(path: string): Promise<string> {
    const parts = path === '' ? [] : path.split('/');
    let at = '';
    for (const part of parts) {
      const items = await super.list(at);
      const found = items.find((item) => item.name.toLowerCase() === part.toLowerCase());
      at = at === '' ? (found?.name ?? part) : `${at}/${found?.name ?? part}`;
    }
    return at;
  }
  override async stat(path: string) {
    return super.stat(await this.real(path));
  }
  override async list(path: string) {
    return super.list(await this.real(path));
  }
  override async read(path: string) {
    return super.read(await this.real(path));
  }
  override async write(path: string, bytes: Uint8Array, over?: Uint8Array | null) {
    await super.write(await this.real(path), bytes, over);
  }
  override async append(path: string, bytes: Uint8Array) {
    await super.append(await this.real(path), bytes);
  }
  override async makeFolder(path: string) {
    await super.makeFolder(await this.real(path));
  }
  override async removeEmpty(path: string) {
    return super.removeEmpty(await this.real(path));
  }
  override async move(from: string, to: string) {
    // The folder it goes to keeps its spelling. The last part gets the new one.
    const cut = to.lastIndexOf('/');
    const folder = cut === -1 ? '' : await this.real(to.slice(0, cut));
    const name = to.slice(cut + 1);
    await super.move(await this.real(from), folder === '' ? name : `${folder}/${name}`);
  }
  override async remove(path: string) {
    await super.remove(await this.real(path));
  }
}

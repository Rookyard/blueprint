/**
 * What core code needs from the system. Desktop: `src/main/platform`. Tests and the
 * browser preview: `./memory`.
 */
import { AppError, baseName } from '../../shared';

export interface FileStat {
  kind: 'file' | 'folder';
  size: number;
  modifiedAt: number;
  isLink: boolean;
  /** Marked read-only, so writing would fail. */
  readonly?: boolean;
}

/** A folder on disk (or in memory). All paths are relative with forward slashes. */
export interface Folder {
  /** For messages only. */
  readonly label: string;
  /** Absolute path, when it's a real folder. */
  readonly root?: string;
  stat(path: string): Promise<FileStat | null>;
  list(path: string): Promise<Array<{ name: string; kind: 'file' | 'folder'; isLink: boolean }>>;
  /** Null when there is no such file, or when it has more than `most` bytes and that was given. */
  read(path: string, most?: number): Promise<Uint8Array | null>;
  /**
   * Writes a temporary file next to it and renames, so a crash never leaves half a file. With `over`
   * it only does so while the file still has exactly those bytes, or isn't there for null. Otherwise
   * it throws `changed-on-disk` and somebody else's work stays.
   */
  write(path: string, bytes: Uint8Array, over?: Uint8Array | null): Promise<void>;
  /** Adds to the end of a file, creating it when needed. */
  append(path: string, bytes: Uint8Array): Promise<void>;
  makeFolder(path: string): Promise<void>;
  /** Removes a folder only while there's nothing in it. False when there was, or it couldn't. */
  removeEmpty(path: string): Promise<boolean>;
  move(from: string, to: string): Promise<void>;
  /** Permanent. Only for Blueprint's own data, and for going back (which copies first). */
  remove(path: string): Promise<void>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');
export const toBytes = (text: string): Uint8Array => encoder.encode(text);
export const toText = (bytes: Uint8Array): string => decoder.decode(bytes);

/** sha-256 as lower-case hex. Web Crypto exists in Node, Electron and browsers. */
export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const sameBytes = (a: Uint8Array | null, b: Uint8Array | null): boolean =>
  a === null || b === null ? a === b : a.length === b.length && a.every((byte, i) => byte === b[i]);
export const overtaken = (path: string) =>
  new AppError(
    'changed-on-disk',
    `${baseName(path)} changed at that very moment, so nothing was written.`,
    'Try again.',
  );

/** Same test git uses: a zero byte in the first 8000 bytes. */
export function looksBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 8000);
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true;
  return false;
}

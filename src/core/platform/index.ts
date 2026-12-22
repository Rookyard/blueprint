/**
 * What core code needs from the system. Desktop: `src/main/platform`. Tests and the
 * browser preview: `./memory`.
 */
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
  /** Writes a temporary file next to it and renames, so a crash never leaves half a file. */
  write(path: string, bytes: Uint8Array): Promise<void>;
  /** Adds to the end of a file, creating it when needed. */
  append(path: string, bytes: Uint8Array): Promise<void>;
  makeFolder(path: string): Promise<void>;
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

/** Same test git uses: a zero byte in the first 8000 bytes. */
export function looksBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 8000);
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true;
  return false;
}

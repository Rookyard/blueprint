import { extensionOf, type ProjectPath } from '../../shared';

const KINDS: Record<string, string> = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

/** The picture as a `data:` address the window can show by itself. Undefined for anything else. */
export function pictureOf(path: ProjectPath, bytes: Uint8Array): string | undefined {
  const kind = KINDS[extensionOf(path)];
  if (!kind) return undefined;
  let raw = '';
  // In pieces: one call with millions of arguments is more than the engine takes.
  for (let at = 0; at < bytes.length; at += 0x8000) {
    raw += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return `data:${kind};base64,${btoa(raw)}`;
}

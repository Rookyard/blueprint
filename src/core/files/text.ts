/**
 * Between the bytes on disk and the text on screen. Whatever a file was like before (its encoding,
 * byte order mark and line endings) is how it goes back to disk, so saving one word changes one word.
 */

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';
export interface Decoded {
  /** With the line endings the file has. */
  raw: string;
  encoding: Encoding;
  /** The file starts with a byte order mark. It isn't part of `raw`. */
  mark: boolean;
}
export type Eol = 'lf' | 'crlf';

const PEEK = 8000;
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** What 0x80 to 0x9F mean in the old Windows encoding. */
const HIGH =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

const starts = (bytes: Uint8Array, ...head: number[]) => head.every((byte, i) => bytes[i] === byte);

/** Null when it isn't text. */
export function decode(bytes: Uint8Array): Decoded | null {
  if (starts(bytes, 0xff, 0xfe, 0, 0) && bytes.length > 3) return null;
  if (starts(bytes, 0xff, 0xfe)) return wide(bytes.subarray(2), 'utf-16le', true);
  if (starts(bytes, 0xfe, 0xff)) return wide(bytes.subarray(2), 'utf-16be', true);
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return null;
  const peek = bytes.subarray(0, PEEK);
  if (peek.includes(0)) {
    const encoding = guessWide(peek);
    return encoding && bytes.length % 2 === 0 ? wide(bytes, encoding, false) : null;
  }
  const mark = starts(bytes, 0xef, 0xbb, 0xbf);
  try {
    return { raw: strictUtf8.decode(mark ? bytes.subarray(3) : bytes), encoding: 'utf-8', mark };
  } catch {
    // Older Windows programs write one byte per letter. Reading that as UTF-8 would lose letters.
    return controls(peek) ? null : { raw: narrow(bytes), encoding: 'windows-1252', mark: false };
  }
}

/** Letters the old encoding doesn't have turn the file into UTF-8 rather than getting lost. */
export function encode(raw: string, like: Pick<Decoded, 'encoding' | 'mark'>): Uint8Array {
  if (like.encoding === 'windows-1252') {
    const bytes = widen(raw);
    if (bytes) return bytes;
  }
  if (like.encoding === 'utf-16le' || like.encoding === 'utf-16be') {
    const start = like.mark ? 2 : 0;
    const bytes = new Uint8Array(start + raw.length * 2);
    const view = new DataView(bytes.buffer);
    const little = like.encoding === 'utf-16le';
    if (like.mark) view.setUint16(0, 0xfeff, little);
    for (let i = 0; i < raw.length; i++) view.setUint16(start + i * 2, raw.charCodeAt(i), little);
    return bytes;
  }
  return new TextEncoder().encode(like.mark ? `\ufeff${raw}` : raw);
}

function wide(bytes: Uint8Array, encoding: 'utf-16le' | 'utf-16be', mark: boolean): Decoded | null {
  if (bytes.length % 2 !== 0) return null;
  try {
    return {
      raw: new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes),
      encoding,
      mark,
    };
  } catch {
    return null;
  }
}
/** Mostly plain letters in two bytes each leave a zero in every other place, always the same one. */
function guessWide(peek: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const zeros = [0, 0];
  for (let i = 0; i < peek.length; i++) if (peek[i] === 0) zeros[i % 2] = (zeros[i % 2] ?? 0) + 1;
  const [even = 0, odd = 0] = zeros;
  const pairs = peek.length / 2;
  if (even === 0 && odd > pairs * 0.4) return 'utf-16le';
  if (odd === 0 && even > pairs * 0.4) return 'utf-16be';
  return null;
}
function controls(peek: Uint8Array): boolean {
  let count = 0;
  for (const byte of peek) if (byte < 32 && ![9, 10, 12, 13, 27].includes(byte)) count++;
  return count > peek.length / 200;
}
function narrow(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 4096) {
    const part = Array.from(bytes.subarray(at, at + 4096), (byte) =>
      byte >= 0x80 && byte < 0xa0 ? HIGH.charCodeAt(byte - 0x80) : byte,
    );
    text += String.fromCharCode(...part);
  }
  return text;
}
function widen(raw: string): Uint8Array | null {
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) bytes[i] = code;
    else {
      const high = HIGH.indexOf(raw[i] ?? '');
      if (high === -1) return null;
      bytes[i] = 0x80 + high;
    }
  }
  return bytes;
}

export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 8192) {
    text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return btoa(text);
}

/** One kind of line ending, which is what the editor works with. */
export const withPlainEndings = (raw: string): string =>
  raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw;

/** The line ending most lines have. */
export function eolOf(raw: string): Eol {
  const windows = raw.match(/\r\n/g)?.length ?? 0;
  if (windows === 0) return 'lf';
  const plain = raw.match(/(?<!\r)\n|\r(?!\n)/g)?.length ?? 0;
  return windows > plain ? 'crlf' : 'lf';
}

/**
 * Puts line endings back. A file that mixes them keeps the odd ones on every line that didn't
 * change, so a small edit doesn't show up as a change to the whole file.
 */
export function withEndings(text: string, want: Eol | undefined, before: string | null): string {
  const plain = withPlainEndings(text);
  const had = before === null ? 'lf' : eolOf(before);
  const eol = want ?? had;
  const newline = eol === 'crlf' ? '\r\n' : '\n';
  const uniform = () => (eol === 'crlf' ? plain.replace(/\n/g, '\r\n') : plain);
  if (before === null || eol !== had) return uniform();
  const endings = before.match(/\r\n?|\n/g) ?? [];
  if (endings.every((ending) => ending === newline)) return uniform();

  const old = withPlainEndings(before).split('\n');
  const now = plain.split('\n');
  const shared = Math.min(old.length, now.length);
  let top = 0;
  while (top < shared && old[top] === now[top]) top++;
  let bottom = 0;
  while (bottom < shared - top && old[old.length - 1 - bottom] === now[now.length - 1 - bottom]) bottom++;
  let result = '';
  now.forEach((line, i) => {
    result += line;
    if (i === now.length - 1) return;
    if (i < top) result += endings[i] ?? newline;
    else if (i >= now.length - bottom) result += endings[old.length - now.length + i] ?? newline;
    else result += newline;
  });
  return result;
}

/** Text for merging and showing, whatever the encoding. For writing it back, `encode` needs the rest of `decode`. */
export const textOf = (bytes: Uint8Array): string | null => decode(bytes)?.raw ?? null;

/**
 * The bytes for a file that a program wrote as text. Programs mostly think in UTF-8 and plain line
 * ends, so what the file had before (encoding, mark, line endings) stays, unless changing just the line
 * endings was the whole point.
 */
export function rewrite(text: string, before: Uint8Array | null): Uint8Array {
  const mark = text.startsWith('\ufeff');
  const plain = mark ? text.slice(1) : text;
  const old = before && decode(before);
  if (!old) return encode(plain, { encoding: 'utf-8', mark });
  const samePoint = old.raw !== '' && withPlainEndings(plain) === withPlainEndings(old.raw);
  const raw = samePoint || !old.raw.includes('\r') ? plain : withEndings(plain, undefined, old.raw);
  return encode(raw, { encoding: old.encoding, mark: mark || old.mark });
}

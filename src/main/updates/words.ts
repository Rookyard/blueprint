/** What went wrong, in words for people, and the notes of a version as plain Markdown. */
import { PRODUCT } from '../../shared';

const all = (error: unknown) => {
  const { code, message, statusCode } = (error ?? {}) as {
    code?: string;
    message?: string;
    statusCode?: number;
  };
  // The rest is what the server sent, and that may say anything.
  const [said] = (message ?? String(error)).split(/\n(?:XML|Headers):/);
  return `${code ?? ''} ${statusCode ?? ''} ${said} `;
};
const NO_VERSION =
  /HTTP_ERROR_(404|406|410)|\b(404|406) |No published versions|NO_PUBLISHED_VERSIONS|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND/;
const NO_CONNECTION =
  /net::ERR_(?!CERT|BLOCKED|FILE)|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|timed out|aborted by the server/;

/** `quiet`: nobody has to be told, it's tried again later. */
export function explain(error: unknown): { why: string; quiet: boolean } {
  const text = all(error);
  if (/ENOSPC/.test(text))
    return { why: "There isn't enough room on the disk for the new version.", quiet: false };
  if (/CHECKSUM_MISMATCH|checksum mismatch|TOO_MUCH/.test(text))
    return {
      why: "What arrived isn't what was published, so it was thrown away. It's tried again later.",
      quiet: false,
    };
  if (/INVALID_SIGNATURE|not signed by|Code signature/i.test(text))
    return { why: `The new version isn't signed by ${PRODUCT.maker}, so it was thrown away.`, quiet: false };
  if (/\b(EACCES|EPERM|EROFS|EBUSY)\b/.test(text))
    return { why: "The new version couldn't be saved on this computer.", quiet: false };
  if (/net::ERR_CERT/.test(text))
    return { why: "GitHub's certificate couldn't be checked. Is the clock right?", quiet: true };
  // Offline often looks like a missing version too, because one is wrapped in the other.
  if (/net::ERR_INTERNET_DISCONNECTED/.test(text))
    return { why: 'There was no internet connection.', quiet: true };
  if (/\b(429|403|50[0-4]) /.test(text)) return { why: "GitHub didn't answer. That passes.", quiet: true };
  if (NO_CONNECTION.test(text)) return { why: "GitHub couldn't be reached.", quiet: true };
  if (NO_VERSION.test(text)) return { why: "There's no new version to get yet.", quiet: true };
  return { why: "Looking for a new version didn't work.", quiet: true };
}

const LONGEST = 6000;
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
/**
 * Notes come as Markdown when the release was made with `release.yml`, and as a piece of web page from
 * GitHub's own list otherwise. A web page is never shown, so that becomes simple Markdown here.
 */
export function plainNotes(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let text = raw.replace(/\r\n?/g, '\n').trim();
  if (/^<(\w+)[\s>]/.test(text)) {
    text = text
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
      .replace(/<li[^>]*>/gi, '\n- ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(p|ul|ol|div|h[1-6]|blockquote|pre)\b[^>]*>/gi, '\n\n')
      .replace(/<\/?code[^>]*>/gi, '`')
      .replace(/<[^>]*>/g, '')
      .replace(/&(#\d+|\w+);/g, (whole, name: string) =>
        name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1)) || 32) : (ENTITIES[name] ?? whole),
      )
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{2,}(?=- )/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  if (text.length > LONGEST) text = `${text.slice(0, LONGEST).replace(/\n[^\n]*$/, '')}\n\n…`;
  return text || undefined;
}

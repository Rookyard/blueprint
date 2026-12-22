/** Names in any language, up to what the settings hold. */
export const NAME_LENGTH = 40;

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Keeps as many whole letters as fit. Emoji and accents are often several characters long, and
 * cutting one in half would leave a broken mark behind.
 */
export function fitName(text: string): string {
  const line = text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trimStart();
  if (line.length <= NAME_LENGTH) return line;
  let kept = '';
  for (const { segment } of letters.segment(line)) {
    if (kept.length + segment.length > NAME_LENGTH) break;
    kept += segment;
  }
  return kept;
}
/** What gets saved: no spaces around it, and single spaces inside. */
export const tidyName = (text: string): string => fitName(text).trim().replace(/\s+/gu, ' ');

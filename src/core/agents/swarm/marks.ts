/** A text that still has both versions in it, one after the other, waiting for someone to pick. */
export const hasMarks = (text: string | null | undefined): boolean =>
  /^<{7} .*$[\s\S]*?^={7}\r?$[\s\S]*?^>{7} /m.test(text ?? '');

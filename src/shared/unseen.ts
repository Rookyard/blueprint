/** Letters nobody can see. Some turn the text after them around, so code reads as something it isn't. */
const UNSEEN = /(?![\t\n])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]/gu;
/** The ones with no business in code. Joiners stay: emoji and some languages are written with them. */
const TRICKY = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069]|[\u{e0001}-\u{e007f}]/gu;

const named = (char: string) =>
  `[U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`;

/** For something a person has to decide about: everything unseen shows up as its number. */
export const showUnseen = (text: string): string => text.replace(UNSEEN, named);
/** For code on the screen. */
export const showTricky = (text: string): string => text.replace(TRICKY, named);

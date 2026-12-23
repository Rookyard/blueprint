/** Words on the site's sign, in the picture's own dots but with every letter a font knows. */

export interface Glyph {
  letter: string;
  width: number;
  height: number;
  /** One for every dot that has ink. */
  dots: Uint8Array;
}

let pen: CanvasRenderingContext2D | null | undefined;
const known = new Map<string, Glyph>();
const FONT = "'Recursive Variable', system-ui, sans-serif";

/** One letter, `size` dots high from its foot to the top of a tall one. */
function draw(letter: string, size: number): Glyph {
  const height = Math.ceil(size * 1.42);
  pen ??= typeof document === 'undefined' ? null : makePen();
  const guess = Math.round(size * 0.62);
  if (!pen) return { letter, width: guess, height, dots: new Uint8Array(guess * height) };
  // The size of a font is more than its tall letters, which reach about 0.72 of it.
  pen.font = `700 ${size / 0.72}px ${FONT}`;
  const width = Math.max(1, Math.round(pen.measureText(letter).width));
  const wide = width + 2;
  pen.canvas.width = wide;
  pen.canvas.height = height;
  pen.font = `700 ${size / 0.72}px ${FONT}`;
  pen.textBaseline = 'alphabetic';
  pen.fillText(letter, 1, size + 1);
  const { data } = pen.getImageData(0, 0, wide, height);
  const dots = new Uint8Array(wide * height);
  for (let i = 0; i < dots.length; i++) dots[i] = (data[i * 4 + 3] ?? 0) > 118 ? 1 : 0;
  return { letter, width: wide, height, dots };
}
function makePen(): CanvasRenderingContext2D | null {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return context && typeof context.fillText === 'function' && typeof context.getImageData === 'function'
    ? context
    : null;
}
export function glyph(letter: string, size: number): Glyph {
  const key = `${size} ${letter}`;
  let found = known.get(key);
  if (!found) {
    if (known.size > 600) known.clear();
    found = draw(letter, size);
    known.set(key, found);
  }
  return found;
}
/** Fonts that arrive later make other letters. */
export const forget = () => known.clear();

const lettersOf = (text: string): string[] =>
  typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)
    : [...text];
/** Two dots of every letter are room around it, and only one of them is needed. */
const step = (g: Glyph) => g.width - 2 + (g.letter === ' ' ? 0 : 0);

export interface Lettering {
  size: number;
  width: number;
  letters: Array<{ glyph: Glyph; x: number }>;
}
/** The words as big as they fit. Very long ones lose their middle, because the end often says most. */
export function setLetters(text: string, most: number, room: number): Lettering {
  const least = Math.min(most, 7);
  const lay = (all: string[], size: number): Lettering => {
    let x = 0;
    const letters = all.map((letter) => {
      const g = glyph(letter, size);
      const at = x;
      x += step(g);
      return { glyph: g, x: at };
    });
    return { size, width: x, letters };
  };
  let all = lettersOf(text);
  for (let size = most; size >= least; size--) {
    const laid = lay(all, size);
    if (laid.width <= room) return laid;
  }
  const whole = all;
  for (let keep = whole.length - 1; keep > 2; keep--) {
    const front = Math.ceil(keep * 0.6);
    all = [...whole.slice(0, front), '…', ...whole.slice(whole.length - (keep - front))];
    const laid = lay(all, least);
    if (laid.width <= room) return laid;
  }
  return lay(all, least);
}

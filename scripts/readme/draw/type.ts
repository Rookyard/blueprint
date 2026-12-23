/** Recursive as outlines. A picture on GitHub can't bring a font, so each letter is drawn once and reused. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as fontkit from 'fontkit';

export interface Voice {
  size: number;
  weight?: number;
  /** 1 for code. */
  mono?: number;
  /** 1 for the friendly letters: greetings and notes. */
  casl?: number;
}
interface Letter {
  id: number;
  advanceWidth: number;
  path: { commands: Array<{ command: string; args: number[] }> };
}
interface Face {
  layout: (
    text: string,
    features: string[],
  ) => { glyphs: Letter[]; positions: Array<{ xAdvance: number; xOffset: number }> };
}

const file = createRequire(import.meta.url).resolve(
  '@fontsource-variable/recursive/files/recursive-latin-full-normal.woff2',
);
const family = fontkit.create(readFileSync(file)) as unknown as {
  getVariation: (settings: Record<string, number>) => Face;
};
const faces = new Map<string, Face>();
const keyOf = ({ weight = 500, mono = 0, casl = 0 }: Voice) => `${weight}-${mono}-${casl}`;
function face(voice: Voice): Face {
  const key = keyOf(voice);
  let found = faces.get(key);
  if (!found) {
    const { weight = 500, mono = 0, casl = 0 } = voice;
    found = family.getVariation({ wght: weight, MONO: mono, CASL: casl, slnt: 0, CRSV: 0.5 });
    faces.set(key, found);
  }
  return found;
}
// Without the long dash and arrow ligatures, like in the app.
const FEATURES = ['kern', 'liga', 'calt'];

export function widthOf(text: string, voice: Voice): number {
  const { positions } = face(voice).layout(text, FEATURES);
  return (positions.reduce((sum, p) => sum + p.xAdvance, 0) * voice.size) / 1000;
}

const LETTERS: Record<string, string> = {
  moveTo: 'M',
  lineTo: 'L',
  quadraticCurveTo: 'Q',
  bezierCurveTo: 'C',
  closePath: 'Z',
};
const outline = (letter: Letter) =>
  letter.path.commands
    .map(({ command, args }) => `${LETTERS[command] ?? ''}${args.map(Math.round).join(' ')}`)
    .join('')
    .replaceAll(' -', '-');

/** Remembers which letters a picture uses. */
export class Letters {
  private drawn = new Map<string, { id: string; d: string }>();
  /** The words as shapes, from a point on the baseline. */
  set(text: string, x: number, y: number, voice: Voice, fill: string, more = ''): string {
    const { glyphs, positions } = face(voice).layout(text, FEATURES);
    const scale = voice.size / 1000;
    let at = 0;
    let inside = '';
    for (const [i, letter] of glyphs.entries()) {
      const place = positions[i];
      const d = outline(letter);
      if (d) {
        const key = `${keyOf(voice)}-${letter.id}`;
        let known = this.drawn.get(key);
        if (!known) {
          known = { id: `g${this.drawn.size.toString(36)}`, d };
          this.drawn.set(key, known);
        }
        const left = Math.round(at + (place?.xOffset ?? 0));
        inside += `<use href="#${known.id}"${left ? ` x="${left}"` : ''}/>`;
      }
      at += place?.xAdvance ?? letter.advanceWidth;
    }
    return `<g transform="translate(${num(x)} ${num(y)}) scale(${num(scale, 4)} ${num(-scale, 4)})" fill="${fill}"${more}>${inside}</g>`;
  }
  defs(): string {
    return [...this.drawn.values()].map(({ id, d }) => `<path id="${id}" d="${d}"/>`).join('');
  }
}
export const num = (n: number, digits = 1) => String(Number(n.toFixed(digits)));

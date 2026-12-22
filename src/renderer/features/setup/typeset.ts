/**
 * Big words that arrive like type being set: a block runs along the line, each letter tries a few
 * characters in the letterforms of code, then settles into the friendly ones. They leave the same
 * way, faster.
 *
 * The real text is always in the page and decides where everything goes. The moving letters are
 * drawn over it at the exact places the real ones have, so nothing jumps when they hand over.
 */
import css from './typeset.module.css';

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** Scripts whose letters stand on their own. In the others letters join, so whole words move. */
const standsAlone =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]+$/u;

export interface Piece {
  text: string;
  start: number;
  end: number;
  /** One plain letter or digit, which can shuffle. Anything else only appears. */
  shuffles: boolean;
}
/** Splits a line into the pieces that move on their own. Spaces are left out. */
export function piecesOf(text: string): Piece[] {
  const pieces: Piece[] = [];
  for (const word of text.matchAll(/\S+/gu)) {
    if (!standsAlone.test(word[0])) {
      pieces.push({
        text: word[0],
        start: word.index,
        end: word.index + word[0].length,
        shuffles: false,
      });
      continue;
    }
    for (const { segment, index } of letters.segment(word[0])) {
      const start = word.index + index;
      const shuffles = /^[\p{L}\p{N}][\p{M}]*$/u.test(segment);
      pieces.push({ text: segment, start, end: start + segment.length, shuffles });
    }
  }
  return pieces;
}

const WIDE = 'ABDEGHKMNPQRSUXZ023456789&#%@{}<>=+*';
const NARROW = 'il1!|:;/\\()[]';
const any = (reel: string) => reel[Math.floor(Math.random() * reel.length)] ?? '';

/** How long a letter shows each character. */
const BEAT = 34;
export const ARRIVE = { tries: 2, step: 15, most: 380 };
export const LEAVE = { tries: 1, step: 5, most: 90 };

export type Way = 'arrive' | 'leave';

/** Moves the words in or out. Returns a function that stops it where it is. */
export function typeset(text: HTMLElement, layer: HTMLElement, way: Way): () => void {
  if (document.fonts?.status !== 'loading') return move(text, layer, way);
  // Measuring has to wait for the real letterforms, though never for long.
  text.style.opacity = '0';
  let stop = () => {};
  let waiting = true;
  const start = () => {
    if (!waiting) return;
    waiting = false;
    clearTimeout(late);
    stop = move(text, layer, way);
  };
  const late = setTimeout(start, 600);
  document.fonts.ready.then(start);
  return () => {
    waiting = false;
    clearTimeout(late);
    stop();
  };
}

function move(text: HTMLElement, layer: HTMLElement, way: Way): () => void {
  const node = text.firstChild;
  const host = layer.offsetParent;
  const cells = node instanceof Text && host instanceof HTMLElement ? place(node, host) : [];
  if (cells.length === 0 || document.hidden) {
    text.style.opacity = way === 'leave' ? '0' : '';
    return () => {};
  }
  const { tries, step, most } = way === 'arrive' ? ARRIVE : LEAVE;
  const gap = Math.min(step, most / cells.length);
  // Frame 0 is the block, then the tries, then the end. Leaving runs the same reel backwards.
  const last = tries + 1;
  const length = gap * cells.length + (last + 1) * BEAT;

  text.style.opacity = '0';
  layer.replaceChildren(...cells.map((c) => c.element));
  if (way === 'leave') for (const cell of cells) show(cell, last);

  let frame = 0;
  const start = performance.now();
  const tick = (now: number) => {
    const time = now - start;
    for (const [index, cell] of cells.entries()) {
      const at = Math.floor((time - index * gap) / BEAT);
      if (way === 'arrive') show(cell, Math.min(last, at));
      else show(cell, at < 0 ? last : last - 1 - at);
    }
    if (time < length) frame = requestAnimationFrame(tick);
    else finish();
  };
  const finish = () => {
    stop();
    text.style.opacity = way === 'leave' ? '0' : '';
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(late);
    layer.replaceChildren();
  };
  // Frames stop coming when the window is hidden. The words must be there anyway.
  const late = setTimeout(finish, length + 500);
  frame = requestAnimationFrame(tick);
  return stop;

  function show(cell: Cell, shown: number) {
    if (cell.shown === shown) return;
    cell.shown = shown;
    const { element, piece } = cell;
    if (shown < 0) element.className = css.cell ?? '';
    else if (shown === 0) element.className = `${css.cell} ${css.block}`;
    else element.className = `${css.cell} ${shown === last ? css.settled : css.trying}`;
    if (shown <= 0) element.textContent = '';
    else if (shown === last || !piece.shuffles) element.textContent = piece.text;
    else element.textContent = any(cell.narrow ? NARROW : WIDE);
  }
}

interface Cell {
  piece: Piece;
  element: HTMLElement;
  narrow: boolean;
  shown: number | null;
}
/** One cell for each piece, over the place where the real one stands. */
function place(node: Text, host: HTMLElement): Cell[] {
  const origin = host.getBoundingClientRect();
  // The interface scale enlarges the page, so what's measured isn't always what's laid out.
  const scale = origin.width > 0 ? host.offsetWidth / origin.width : 1;
  const range = document.createRange();
  const cells: Cell[] = [];
  for (const piece of piecesOf(node.data)) {
    range.setStart(node, piece.start);
    range.setEnd(node, piece.end);
    const box = range.getBoundingClientRect();
    if (!(box.width > 0)) continue;
    const element = document.createElement('span');
    element.style.left = `${(box.left - origin.left) * scale}px`;
    element.style.top = `${(box.top - origin.top) * scale}px`;
    element.style.width = `${box.width * scale}px`;
    element.style.height = `${box.height * scale}px`;
    element.style.lineHeight = `${box.height * scale}px`;
    cells.push({ piece, element, narrow: box.width < box.height * 0.3, shown: null });
  }
  return cells;
}

/** A hanging wire made of dots, to match the ones in the town. */

/** CSS pixels per dot, the same as the picture's. */
export const DOT = 3;
/** Length of one wire, in dots. */
export const SPAN = 22;

/** Heights along the wire: it starts and ends level and hangs a few dots in the middle. */
export function hang(span = SPAN, sag = 5): number[] {
  return Array.from({ length: span }, (_, x) => Math.round(Math.sin((Math.PI * (x + 0.5)) / span) * sag));
}
const square = (x: number, y: number) => `M${x * DOT} ${y * DOT}h${DOT}v${DOT}h-${DOT}z`;

export function wirePath(span = SPAN, top = 1): { dotted: string; full: string } {
  const heights = hang(span);
  const full: string[] = [];
  const dotted: string[] = [];
  for (const [x, y] of heights.entries()) {
    full.push(square(x, top + y));
    if (x % 3 === 1) dotted.push(square(x, top + y));
    // Where the wire steps down, the dots between keep it in one piece.
    const next = heights[x + 1] ?? y;
    for (let step = Math.min(y, next) + 1; step < Math.max(y, next); step++) full.push(square(x, top + step));
  }
  return { dotted: dotted.join(''), full: full.join('') };
}

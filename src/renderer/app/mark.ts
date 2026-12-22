/**
 * The mark: a cursor, a wire, and the box it draws. Together they stand up as a "b".
 * Drawn in whole units, so it lands on whole pixels. `scripts/icon.mjs` makes the app icon from it.
 */
type Rect = readonly [x: number, y: number, width: number, height: number];
export interface Mark {
  /** The side of the square it's drawn in. */
  grid: number;
  cursor: Rect;
  /** The wire and the four sides of the box. */
  lines: readonly Rect[];
}

/** For 24 pixels and up, and any multiple of 24. */
export const MARK: Mark = {
  grid: 24,
  cursor: [4, 1, 6, 7],
  lines: [
    [5, 8, 3, 15],
    [8, 11, 12, 4],
    [17, 15, 3, 5],
    [8, 20, 12, 3],
  ],
};
/** The same mark redrawn for 16 pixels, and any multiple of 16. */
export const SMALL_MARK: Mark = {
  grid: 16,
  cursor: [2, 0, 4, 5],
  lines: [
    [3, 5, 2, 11],
    [5, 8, 8, 2],
    [11, 10, 2, 4],
    [5, 14, 8, 2],
  ],
};

export const markPath = ({ cursor, lines }: Mark): string =>
  [cursor, ...lines].map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');

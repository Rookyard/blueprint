/** A small crane that builds a box and wires it to the next one, drawn with characters. */
export const WIDTH = 38;
export const HEIGHT = 12;
const GROUND = HEIGHT - 1;
/** Pieces of the box, in the order they're set down. The hook drops each one at its middle. */
const PIECES: Array<{ x: number; y: number; art: string[] }> = [
  { x: 14, y: 10, art: ['└────────┘'] },
  { x: 14, y: 9, art: ['│        │'] },
  { x: 14, y: 8, art: ['├────────┤'] },
  { x: 14, y: 7, art: ['│ steep  │'] },
  { x: 14, y: 6, art: ['┌────────┐'] },
];
const PICK = 7;
const CARRY = 9;
const LOWER = 6;
const LIFT = 4;
const TRIP = PICK + CARRY + LOWER + LIFT;
const WIRE = 12;
const REST = 34;
export const LOOP = TRIP * PIECES.length + WIRE + REST;
/** The picture to show when nothing may move. */
export const STILL = TRIP * PIECES.length + WIRE;

const between = (a: number, b: number, t: number) => Math.round(a + (b - a) * Math.max(0, Math.min(1, t)));

/** Two layers that go on top of each other: the crane, and the thing it builds. */
export function craneFrame(tick: number): { crane: string; box: string } {
  const t = ((tick % LOOP) + LOOP) % LOOP;
  const layer = () => Array.from({ length: HEIGHT }, () => Array<string>(WIDTH).fill(' '));
  const crane = layer();
  const box = layer();
  const draw = (grid: string[][]) => (x: number, y: number, text: string) => {
    [...text].forEach((c, i) => {
      if (c !== ' ' && grid[y]?.[x + i] !== undefined) grid[y][x + i] = c;
    });
  };
  const put = draw(crane);
  const build = draw(box);
  put(0, GROUND, '─'.repeat(WIDTH));
  put(2, 0, '┌┬');
  put(4, 0, '─'.repeat(19));
  for (let y = 1; y < GROUND; y++) put(2, y, y % 2 ? '│╲' : '│╱');
  for (let y = 1; y < GROUND; y++) put(4, y, '│');
  put(1, GROUND, '┴─┴─┴');

  const trip = Math.min(PIECES.length, Math.floor(t / TRIP));
  for (const p of PIECES.slice(0, trip)) build(p.x, p.y, p.art[0] ?? '');

  let hookX = 8;
  let rope = 2;
  const piece = PIECES[trip];
  if (piece) {
    const s = t - trip * TRIP;
    const goal = piece.x + 5;
    let load = false;
    if (s < PICK) {
      hookX = 8;
      rope = between(2, 4, s / (PICK - 1));
      load = s >= PICK - 2;
    } else if (s < PICK + CARRY) {
      const p = (s - PICK) / (CARRY - 1);
      hookX = between(8, goal, p);
      rope = Math.min(3, piece.y - 1);
      load = true;
    } else if (s < PICK + CARRY + LOWER) {
      hookX = goal;
      rope = between(Math.min(3, piece.y - 1), piece.y - 1, (s - PICK - CARRY) / (LOWER - 1));
      load = true;
    } else {
      hookX = goal;
      rope = between(piece.y - 1, 2, (s - PICK - CARRY - LOWER) / (LIFT - 1));
    }
    if (load) {
      const short = s < PICK + 3;
      const art = short ? '══' : (piece.art[0] ?? '');
      build(short ? hookX - 1 : hookX - 5, rope + 1, art);
    }
  } else {
    const s = t - PIECES.length * TRIP;
    const reach = between(0, 6, s / (WIRE / 2));
    build(24, 7, '●'.slice(0, s > 0 ? 1 : 0));
    build(25, 7, '─'.repeat(reach));
    if (reach >= 6) {
      build(31, 6, '┌─────');
      build(31, 7, '┤ App');
      build(31, 8, '└─────');
    }
  }
  put(hookX, 0, '┬');
  for (let y = 1; y < rope; y++) put(hookX, y, '│');
  put(hookX, rope, '┴');
  const print = (grid: string[][]) => grid.map((row) => row.join('')).join('\n');
  return { crane: print(crane), box: print(box) };
}

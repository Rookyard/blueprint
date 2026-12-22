/** Finds "src/cart.ts:12:5" in what programs print, so a click can go there. */
import type { ProjectPath } from '../../../shared';

export interface Place {
  /** Where the words are in the line. The end is exclusive. */
  start: number;
  end: number;
  path: ProjectPath;
  line?: number;
  column?: number;
}

// A path with a file ending, then maybe `:12`, `:12:5`, `(12,5)` or `", line 12`.
const shape =
  /((?:[a-z]:)?[\w.@~+\-\\/[\]()]*[\w\])]\.[a-z]\w{0,9})(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\)|", line (\d+))?/gi;

/** Only files the project really has: `known` says yes or no. */
export function placesIn(text: string, root: string | null, known: (path: ProjectPath) => boolean): Place[] {
  const places: Place[] = [];
  // Longer than any screen is wide: minified code or a progress bar, not a message.
  if (text.length > 2000) return places;
  const base = root ? `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/` : null;
  for (const match of text.matchAll(shape)) {
    const written = match[1];
    if (!written) continue;
    let start = match.index;
    let path = written.replace(/\\/g, '/');
    // `(src/cart.ts:12)` in a stack trace.
    while (path.startsWith('(') || path.startsWith('[')) {
      if (known(clean(path, base))) break;
      path = path.slice(1);
      start += 1;
    }
    path = clean(path, base);
    if (!path || !known(path)) continue;
    const line = Number(match[2] ?? match[4] ?? match[6]);
    const column = Number(match[3] ?? match[5]);
    places.push({
      start,
      end: match.index + match[0].length,
      path,
      ...(line > 0 ? { line } : {}),
      ...(line > 0 && column > 0 ? { column } : {}),
    });
  }
  return places;
}
function clean(path: string, base: string | null): string {
  const inside = base && path.toLowerCase().startsWith(base.toLowerCase()) ? path.slice(base.length) : path;
  return inside.replace(/^(\.\/)+/, '');
}

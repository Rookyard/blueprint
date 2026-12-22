/**
 * Finds the exact thing being written inside a file that isn't saved yet.
 * Plain functions over text and boxes, so they can be tested without a screen.
 */
import type { ProjectPath, Range, SymbolId, SymbolKind, SymbolNode } from '../../../shared';
import { baseName, nameOfSymbol } from '../../../shared';

export interface Place {
  path: ProjectPath;
  /** Null when the code isn't inside any box, for example in a stylesheet. */
  symbolId: SymbolId | null;
  /** What to call it: the function's name, or the file's. */
  name: string;
  kind: SymbolKind | null;
  /** Lines to show. */
  range: Range;
  /** Lines that differ from before, when there was a before. */
  changed: Range | null;
  isNew: boolean;
}

export const lineRange = (from: number, to: number): Range => ({
  start: { line: from, column: 0 },
  end: { line: Math.max(from, to), column: 10_000 },
});

export interface Region {
  from: number;
  to: number;
  /** Lines at the end that are the same in both texts. */
  tail: number;
}
/** The one stretch of lines that differs. Null when the texts are the same. */
export function changedRegion(before: string, after: string): Region | null {
  if (before === after) return null;
  const a = before.split('\n');
  const b = after.split('\n');
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const from = Math.min(head + 1, b.length);
  return { from, to: Math.max(from, b.length - tail), tail };
}

/** The smallest box around a line. A file isn't a box here. */
export function boxAround(boxes: SymbolNode[], line: number): SymbolNode | null {
  let best: SymbolNode | null = null;
  for (const box of boxes) {
    if (box.kind === 'file' || box.range.start.line > line || box.range.end.line < line) continue;
    if (!best || box.lines <= best.lines) best = box;
  }
  return best;
}

const isComment = (line: string) => /^\s*(\/\/|\/\*|\*|#(?!!)|@\w)/.test(line);
/** Moves the start up over the comment that belongs to a function. */
export function withComment(lines: string[], start: number): number {
  let line = start;
  while (line > 1 && start - line < 30 && isComment(lines[line - 2] ?? '')) line--;
  return line;
}

export interface LocateInput {
  path: ProjectPath;
  /** The file as it was before the agent started. Null when it's a new file. */
  before: string | null;
  after: string;
  beforeBoxes: SymbolNode[];
  afterBoxes: SymbolNode[];
  /** What the agent said it's on. */
  symbolId?: SymbolId | null;
}

/** Where the agent's hand is, in text that may be cut off in the middle of a word. */
export function locate({ path, before, after, beforeBoxes, afterBoxes, symbolId }: LocateInput): Place {
  const lines = after.split('\n');
  const region = before === null ? { from: 1, to: lines.length, tail: 0 } : changedRegion(before, after);
  const oldLines = before === null ? 0 : before.split('\n').length;
  // The start of a longer file that's being written again from the top.
  const cutShort = before !== null && lines.length < oldLines && region?.tail === 0;
  const hand = cutShort ? lines.length : (region?.to ?? 1);

  const said = symbolId?.includes('#') ? symbolId : null;
  // "cupT" isn't a function yet: wait until the hand is past the name.
  const named = afterBoxes.filter((b) => {
    const { line, column } = b.nameRange.end;
    return b.name !== '' && (line !== hand || column < (lines[line - 1]?.length ?? 0));
  });
  // "export function" right above another function reads as if that one began here. It didn't change.
  const touched = named.filter((b) => {
    const was = beforeBoxes.find((o) => o.id === b.id);
    if (!was || !region) return true;
    const below = region.tail > oldLines - was.range.start.line;
    return !below && was.range.end.line >= region.from;
  });
  const box =
    named.find((b) => b.id === said) ??
    (region ? (boxAround(touched, hand) ?? boxAround(touched, region.from)) : null);
  const changed = region ? lineRange(region.from, region.to) : null;

  if (!box) {
    const name = said ? (nameOfSymbol(said).split('.').pop() ?? said) : baseName(path);
    const isNew = said ? !beforeBoxes.some((b) => b.id === said) : before === null;
    if (said && region && isNew) {
      return {
        path,
        symbolId: said,
        name,
        kind: null,
        range: lineRange(region.from, region.to),
        changed,
        isNew,
      };
    }
    return { path, symbolId: said, name, kind: null, range: around(lines, region), changed, isNew };
  }

  const old = beforeBoxes.find((b) => b.id === box.id);
  const start = withComment(lines, box.range.start.line);
  let end = box.range.end.line;
  if (region) {
    if (old && before !== null) {
      // While a brace is still open the reader takes everything below into the box, so count from the end.
      const below = oldLines - old.range.end.line;
      if (!cutShort && region.tail >= below) end = lines.length - below;
    } else if (region.to >= box.range.start.line) {
      end = Math.min(end, region.to);
    }
  }
  while (end > box.range.start.line && !lines[end - 1]?.trim() && end > hand) end--;
  return {
    path,
    symbolId: box.id,
    name: box.name,
    kind: box.kind,
    range: lineRange(start, Math.max(end, box.range.start.line)),
    changed,
    isNew: !old,
  };
}

/** A few lines on both sides, or everything when the file is short. */
function around(lines: string[], region: Region | null): Range {
  if (!region) return lineRange(1, Math.min(lines.length, 60));
  if (lines.length <= 40) return lineRange(1, lines.length);
  return lineRange(Math.max(1, region.from - 6), Math.min(lines.length, region.to + 6));
}

export interface TouchedBox {
  box: SymbolNode;
  change: 'added' | 'changed' | 'removed';
}
export interface Version {
  text: string | null;
  boxes: SymbolNode[];
}
/** The code of a box without the boxes inside it. */
function ownCode({ text, boxes }: Version, box: SymbolNode): string {
  const lines = (text ?? '').split('\n');
  const inside = boxes.filter((b) => b.parentId === box.id);
  const own: string[] = [];
  for (let line = box.range.start.line; line <= box.range.end.line; line++) {
    const within = inside.some((b) => b.range.start.line <= line && line <= b.range.end.line);
    if (!within) own.push(lines[line - 1]?.trim() ?? '');
  }
  return own.filter(Boolean).join('\n');
}
/**
 * Boxes that differ between two versions of a file. A change inside a nested function is that
 * function's change, not its parent's, and a new component brings its own functions along.
 */
export function touchedBoxes(before: Version, after: Version): TouchedBox[] {
  const old = new Map(before.boxes.map((b) => [b.id, b]));
  const now = new Set(after.boxes.map((b) => b.id));
  const touched: TouchedBox[] = [];
  for (const box of after.boxes) {
    if (box.kind === 'file') continue;
    const was = old.get(box.id);
    if (!was) touched.push({ box, change: 'added' });
    else if (was.bodyHash !== box.bodyHash && ownCode(before, was) !== ownCode(after, box)) {
      touched.push({ box, change: 'changed' });
    }
  }
  for (const box of before.boxes) {
    if (box.kind !== 'file' && !now.has(box.id)) touched.push({ box, change: 'removed' });
  }
  const byId = new Map(touched.map((t) => [t.box.id, t]));
  return touched.filter((t) => {
    const parent = t.box.parentId ? byId.get(t.box.parentId) : undefined;
    return !parent || t.change === 'changed' || parent.change !== t.change;
  });
}

/**
 * Text that's typed in the middle of a file sticks to the line below it until its own line ends.
 * This puts the line below back on its own line, so nothing else seems to change.
 */
export function apart(before: string | null, draft: string): string {
  if (!before) return draft;
  const most = Math.min(before.length, draft.length);
  let head = 0;
  while (head < most && before[head] === draft[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === draft[draft.length - 1 - tail]) tail++;
  // Only for something put in between, with nothing taken out.
  if (head + tail < before.length || draft.length === before.length) return draft;
  const lineStart = before.lastIndexOf('\n', head - 1) + 1;
  const shared = head - lineStart;
  const end = draft.length - tail;
  if (shared > 0 && draft.slice(end - shared, end) !== before.slice(lineStart, head)) return draft;
  const from = lineStart;
  const to = end - shared;
  const typed = draft.slice(from, to);
  if (!typed.trim() || typed.endsWith('\n') || !before.slice(lineStart).trim()) return draft;
  // A word added inside a line belongs there. Whole new lines don't.
  if (shared === 0 && head > 0 && before[head - 1] !== '\n') return draft;
  return `${draft.slice(0, to)}\n${draft.slice(to)}`;
}

/** The place to show for an edit that's finished: the new box, or the one that changed most. */
export function locateFinished(input: LocateInput): Place {
  const touched = touchedBoxes(
    { text: input.before, boxes: input.beforeBoxes },
    { text: input.after, boxes: input.afterBoxes },
  ).filter((t) => t.change !== 'removed');
  const size = (t: TouchedBox) => t.box.lines + (t.change === 'added' ? 1000 : 0);
  const main =
    touched.find((t) => t.box.id === input.symbolId) ??
    [...touched].sort((a, b) => size(b) - size(a) || a.box.range.start.line - b.box.range.start.line)[0];
  const place = locate({ ...input, symbolId: main?.box.id ?? input.symbolId });
  if (!main) return place;
  const lines = input.after.split('\n');
  return {
    ...place,
    range: lineRange(withComment(lines, main.box.range.start.line), main.box.range.end.line),
  };
}

/** Plays finished edits again as if they were being typed. Works from the text before and after. */
import { diffLines } from 'diff';
import type { Range } from '../../../shared';
import { lineRange, type Place } from './locate';
import type { Step } from './steps';

interface Piece {
  kind: 'same' | 'out' | 'in';
  text: string;
}
export interface Clip {
  step: Step;
  pieces: Piece[];
  /** Characters that get typed. */
  typed: number;
  /** When it starts and how long it takes, in milliseconds at normal speed. */
  start: number;
  length: number;
}
export interface Replay {
  clips: Clip[];
  length: number;
}
/** Every edit holds still for a moment at the end, so it can be read. */
const REST = 900;

/** One edit on its own, for typing in what an agent handed over in one go. */
export function clipOf(before: string | null, after: string): Clip | null {
  const step: Step = { id: 'one', at: '', doing: 'edit', status: 'done', title: '', edit: { before, after } };
  return makeReplay([step]).clips[0] ?? null;
}

export function makeReplay(steps: Step[]): Replay {
  const clips: Clip[] = [];
  let start = 0;
  for (const step of steps) {
    if (!step.edit || step.status === 'failed' || step.edit.before === step.edit.after) continue;
    const pieces: Piece[] = diffLines(step.edit.before ?? '', step.edit.after).map((part) => ({
      kind: part.added ? 'in' : part.removed ? 'out' : 'same',
      text: part.value,
    }));
    const typed = pieces.reduce((n, p) => n + (p.kind === 'in' ? p.text.length : 0), 0);
    // Long edits type faster, so a big one doesn't take minutes.
    const length = Math.round(Math.min(9000, 700 + Math.sqrt(typed) * 170)) + REST;
    clips.push({ step, pieces, typed, start, length });
    start += length;
  }
  return { clips, length: start };
}

export interface Frame {
  clip: Clip;
  index: number;
  /** 0 to 1 within the clip's typing. */
  progress: number;
}
export function frameAt(replay: Replay, time: number): Frame | null {
  const at = Math.max(0, Math.min(time, replay.length));
  const index = replay.clips.findLastIndex((c) => c.start <= at);
  const clip = replay.clips[index];
  if (!clip) return null;
  return { clip, index, progress: Math.min(1, (at - clip.start) / Math.max(1, clip.length - REST)) };
}

export interface Typed {
  text: string;
  /** Lines typed so far. */
  marks: Array<{ range: Range; tone: 'added' | 'changed' }>;
  /** Where the hand is. */
  line: number;
}
/** The file partway through an edit. Old lines go when the hand reaches them. */
export function textAt(clip: Clip, progress: number): Typed {
  if (progress >= 1) {
    const marks = marksFor(clip.pieces);
    return { text: clip.step.edit?.after ?? '', marks, line: marks.at(-1)?.range.end.line ?? 1 };
  }
  let left = Math.floor(clip.typed * Math.max(0, progress));
  let text = '';
  let line = 1;
  let handAt = 0;
  const marks: Typed['marks'] = [];
  clip.pieces.forEach((piece, index) => {
    if (piece.kind === 'same') {
      text += piece.text;
      line += breaks(piece.text);
      return;
    }
    const done = handAt > 0;
    if (piece.kind === 'out') {
      // Still there while the hand is on something above it.
      const next = clip.pieces[index + 1];
      const reached = !done && (next?.kind !== 'in' || left > 0 || clip.typed === 0);
      if (reached && progress > 0) return;
      text += piece.text;
      line += breaks(piece.text);
      return;
    }
    if (done || left <= 0) {
      if (!done) handAt = line;
      return;
    }
    const some = piece.text.slice(0, left);
    left -= some.length;
    text += some;
    const from = line;
    line += breaks(some);
    const last = some.endsWith('\n') ? line - 1 : line;
    marks.push({
      range: lineRange(from, last),
      tone: clip.pieces[index - 1]?.kind === 'out' ? 'changed' : 'added',
    });
    if (some.length < piece.text.length) {
      handAt = last;
      // Keeps the line below where it is.
      if (!some.endsWith('\n')) {
        text += '\n';
        line += 1;
      }
    }
  });
  return { text, marks, line: handAt || marks.at(-1)?.range.end.line || 1 };
}
const lineCount = (text: string) => text.split('\n').length;
/** The lines to show partway through: the function's own, or all the changes when there are several. */
export function placeWhile(clip: Clip, final: Place, typed: Typed): Place {
  const all = textAt(clip, 1);
  const total = lineCount(all.text);
  const missing = total - lineCount(typed.text);
  let from = final.range.start.line;
  let to = final.range.end.line;
  for (const { range } of all.marks) {
    if (range.start.line < from) from = Math.max(1, range.start.line - 2);
    if (range.end.line > to + 1) to = Math.min(total, range.end.line + 2);
  }
  const end = Math.max(from, typed.line, to - missing);
  return { ...final, range: lineRange(from, Math.min(end, lineCount(typed.text))) };
}
const breaks = (text: string) => text.split('\n').length - 1;

function marksFor(pieces: Piece[]): Typed['marks'] {
  const marks: Typed['marks'] = [];
  let line = 1;
  pieces.forEach((piece, index) => {
    if (piece.kind === 'out') return;
    const lines = breaks(piece.text) + (piece.text.endsWith('\n') ? 0 : 1);
    if (piece.kind === 'in' && lines > 0) {
      marks.push({
        range: lineRange(line, line + lines - 1),
        tone: pieces[index - 1]?.kind === 'out' ? 'changed' : 'added',
      });
    }
    line += breaks(piece.text);
  });
  return marks;
}
/** The lines an edit changed, for marking them in the finished text. */
export const changedMarks = (before: string | null, after: string): Typed['marks'] =>
  marksFor(
    diffLines(before ?? '', after).map((part) => ({
      kind: part.added ? 'in' : part.removed ? 'out' : 'same',
      text: part.value,
    })),
  );

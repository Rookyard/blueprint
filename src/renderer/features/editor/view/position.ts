/** Between the app's places (lines from 1, columns from 0) and the editor's single number. */
import type { Text } from '@codemirror/state';
import type { Position, Range } from '../../../../shared';

export function offsetOf(doc: Text, at: Position): number {
  if (at.line < 1) return 0;
  if (at.line > doc.lines) return doc.length;
  const line = doc.line(at.line);
  return Math.min(line.to, line.from + Math.max(0, at.column));
}
export function positionOf(doc: Text, offset: number): Position {
  const line = doc.lineAt(Math.max(0, Math.min(doc.length, offset)));
  return { line: line.number, column: offset - line.from };
}
export function spanOf(doc: Text, range: Range): { from: number; to: number } {
  const from = offsetOf(doc, range.start);
  return { from, to: Math.max(from, offsetOf(doc, range.end)) };
}

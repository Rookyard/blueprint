/** The list of changed files as rows down the page. No React here. */
import type { GitFile, GitReady } from '../../../shared';
import type { Touch } from './readings';
import { keyOf, type Side } from './store';

export type Group = 'clash' | Side;
export type ChangeRow =
  | { type: 'head'; key: string; group: Group; files: GitFile[]; height: number }
  | { type: 'file'; key: string; side: Side; file: GitFile; height: number }
  | { type: 'touch'; key: string; side: Side; path: string; touch: Touch; height: number }
  | { type: 'none'; key: string; text: string; height: number };

const TALL = { head: 34, file: 26, touch: 24, none: 30 } as const;
/** Functions listed under the file in front. A file with more says enough with these. */
const MOST_TOUCHES = 30;

export function toChangeRows(
  git: GitReady,
  front: { path: string; side: Side; touches: Touch[] } | null,
): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const add = (group: Group, side: Side, files: GitFile[]) => {
    rows.push({ type: 'head', key: `head:${group}`, group, files, height: TALL.head });
    for (const file of files) {
      rows.push({ type: 'file', key: keyOf(side, file.path), side, file, height: TALL.file });
      if (front?.path !== file.path || front.side !== side || file.clash) continue;
      for (const touch of front.touches.slice(0, MOST_TOUCHES)) {
        rows.push({
          type: 'touch',
          key: `touch:${side}:${touch.id}`,
          side,
          path: file.path,
          touch,
          height: TALL.touch,
        });
      }
    }
  };
  const clashes = git.files.filter((f) => f.clash);
  const chosen = git.files.filter((f) => f.chosen && !f.clash);
  const open = git.files.filter((f) => f.open && !f.clash);
  if (clashes.length > 0) add('clash', 'open', clashes);
  add('chosen', 'chosen', chosen);
  if (chosen.length === 0) {
    rows.push({
      type: 'none',
      key: 'none:chosen',
      text: open.length > 0 ? 'Nothing yet. Tick what belongs together.' : 'Nothing yet.',
      height: TALL.none,
    });
  }
  if (open.length > 0) add('open', 'open', open);
  if (git.more) {
    rows.push({
      type: 'none',
      key: 'none:more',
      text: `And ${git.more.toLocaleString()} more files that aren't listed.`,
      height: TALL.none,
    });
  }
  return rows;
}
/** The next row the keyboard can stop at. */
export function nextRow(rows: ChangeRow[], from: number, step: 1 | -1): number | null {
  for (let i = from + step; i >= 0 && i < rows.length; i += step) {
    const type = rows[i]?.type;
    if (type === 'file' || type === 'touch') return i;
  }
  return null;
}

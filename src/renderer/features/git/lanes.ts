/** Where the lines of the history run: which commit sits on which wire, and how wires join. No React here. */
import type { GitCommit } from '../../../shared';

export interface Wire {
  lane: number;
  /** Part of the line of commits you're on. */
  own: boolean;
}
export interface Drawn extends Wire {
  /** Wires that end here, coming from above. */
  into: Wire[];
  /** Wires that start here and go down to the commits it follows. */
  out: Wire[];
  /** Wires that only pass by. */
  past: Wire[];
}
type Linked = Pick<GitCommit, 'id' | 'parents'>;

/** One drawing for each commit, newest first. The line you're on keeps the first lane, all the way down. */
export function lanesOf(commits: Linked[], head: string | null): Drawn[] {
  const known = new Map(commits.map((c) => [c.id, c]));
  const own = new Set<string>();
  for (let id = head; id && known.has(id) && !own.has(id); id = known.get(id)?.parents[0] ?? null)
    own.add(id);
  type Lane = { next: string; own: boolean; drawn: boolean } | null;
  const lanes: Lane[] = head && known.has(head) ? [{ next: head, own: true, drawn: false }] : [];
  const free = () => {
    const at = lanes.indexOf(null);
    return at === -1 ? lanes.length : at;
  };
  const drawnAt = (at: number[]) =>
    at.flatMap((lane) => (lanes[lane]?.drawn ? [{ lane, own: lanes[lane].own }] : []));
  return commits.map(({ id, parents }) => {
    const all = lanes.map((_, i) => i);
    const here = all.filter((i) => lanes[i]?.next === id);
    const lane = here[0] ?? free();
    const into = drawnAt(here);
    const past = drawnAt(all.filter((i) => !here.includes(i)));
    for (const i of here) lanes[i] = null;
    const mine = own.has(id);
    const out = parents.map((parent, n): Wire => {
      // The first one goes on straight down. Others join a wire that leads there already, or start one.
      const there = n === 0 ? -1 : lanes.findIndex((l) => l?.next === parent && l.drawn);
      const to = n === 0 ? lane : there === -1 ? free() : there;
      if (there === -1) lanes[to] = { next: parent, own: mine && n === 0, drawn: true };
      return { lane: to, own: mine && n === 0 };
    });
    if (parents.length === 0 && lanes[lane] === undefined) lanes[lane] = null;
    return { lane, own: mine, into, out, past };
  });
}

export type LogRow =
  | { type: 'day'; key: string; at: string; past: Wire[]; height: number }
  | { type: 'commit'; key: string; commit: GitCommit; drawn: Drawn; height: number }
  | { type: 'more'; key: string; height: number };

const dayOf = (at: string) => new Date(at).toDateString();
/** The history as rows down the page. With a filter there are gaps between commits, so no wires. */
export function toLogRows(
  commits: GitCommit[],
  head: string | null,
  more: boolean,
  filtered: boolean,
): LogRow[] {
  const drawn = filtered ? [] : lanesOf(commits, head);
  const rows: LogRow[] = [];
  commits.forEach((commit, i) => {
    const line = drawn[i] ?? { lane: 0, own: commit.id === head, into: [], out: [], past: [] };
    const above = commits[i - 1];
    if (!above || dayOf(above.at) !== dayOf(commit.at)) {
      rows.push({
        type: 'day',
        key: `day:${commit.id}`,
        at: commit.at,
        past: [...line.past, ...line.into],
        height: 30,
      });
    }
    rows.push({ type: 'commit', key: commit.id, commit, drawn: line, height: 48 });
  });
  if (more) rows.push({ type: 'more', key: 'more', height: 36 });
  return rows;
}
/** More lanes than this share the last one. */
export const MOST_LANES = 8;
export const widestOf = (rows: LogRow[]) =>
  Math.min(
    MOST_LANES,
    rows.reduce(
      (most, row) =>
        row.type === 'commit'
          ? Math.max(
              most,
              row.drawn.lane + 1,
              ...[...row.drawn.past, ...row.drawn.out, ...row.drawn.into].map((w) => w.lane + 1),
            )
          : most,
      1,
    ),
  );

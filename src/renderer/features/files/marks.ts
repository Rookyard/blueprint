/** What's going on in each file: who changed it lately, who's in it right now, how many notes it has. */
import { useEffect, useMemo, useState } from 'react';
import type { Focus, IsoTime, ProjectPath } from '../../../shared';
import { folderOf } from '../../../shared';
import { useAgents } from '../../state/agents';
import { useHistory } from '../../state/history';
import { useNotes } from '../../state/notes';
import { type LastChange, lastChanges } from './rows';

/** After this a change isn't news anymore. The Recently changed view still has it. */
const NEWS = 2 * 3_600_000;
/** Until this the mark is filled in. */
const JUST_NOW = 10 * 60_000;

export interface Marks {
  changes: ReadonlyMap<ProjectPath, LastChange>;
  /** Files, and the folders they're in, with the newest change that's still news. */
  news: ReadonlyMap<ProjectPath, LastChange>;
  /** Files, and the folders they're in, with the agents in them right now. */
  live: ReadonlyMap<ProjectPath, readonly Focus[]>;
  notes: ReadonlyMap<ProjectPath, number>;
}
export const isJustNow = (at: IsoTime, now: number): boolean => now - Date.parse(at) < JUST_NOW;

export function newsAt(changes: ReadonlyMap<ProjectPath, LastChange>, now: number) {
  const news = new Map<ProjectPath, LastChange>();
  for (const [path, change] of changes) {
    if (now - Date.parse(change.at) > NEWS) continue;
    news.set(path, change);
    for (let folder = folderOf(path); folder !== ''; folder = folderOf(folder)) {
      const known = news.get(folder);
      if (known && known.at >= change.at) break;
      news.set(folder, change);
    }
  }
  return news;
}
export function liveIn(focus: Record<string, Focus>): Map<ProjectPath, Focus[]> {
  const live = new Map<ProjectPath, Focus[]>();
  for (const one of Object.values(focus)) {
    if (!one.path || !['read', 'edit', 'delete', 'move', 'note'].includes(one.doing)) continue;
    for (let path = one.path; path !== ''; path = folderOf(path)) {
      const there = live.get(path);
      if (there) there.push(one);
      else live.set(path, [one]);
    }
  }
  return live;
}

/** The time, kept current to the minute. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
export function useMarks(now: number): Marks {
  const moments = useHistory((s) => s.moments);
  // While an agent types, its focus changes many times a second. Where it is changes far less often.
  const where = useAgents((s) =>
    Object.values(s.focus)
      .map((focus) => `${focus.sessionId} ${focus.doing} ${focus.path}`)
      .join('\n'),
  );
  const allNotes = useNotes((s) => s.notes);
  const changes = useMemo(() => lastChanges(moments), [moments]);
  const news = useMemo(() => newsAt(changes, now), [changes, now]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `where` says when it's worth looking again
  const live = useMemo(() => liveIn(useAgents.getState().focus), [where]);
  const notes = useMemo(() => {
    const count = new Map<ProjectPath, number>();
    for (const note of Object.values(allNotes)) {
      if (!note.done) count.set(note.path, (count.get(note.path) ?? 0) + 1);
    }
    return count;
  }, [allNotes]);
  return useMemo(() => ({ changes, news, live, notes }), [changes, news, live, notes]);
}

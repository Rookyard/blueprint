/** Agents at work, placed on the boxes of the sheet that's showing. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Focus, SymbolId, SymbolNode } from '../../../shared';
import { api } from '../../api';
import { agentColor, agentInk, useAgents } from '../../state/agents';
import type { Atlas } from './model/atlas';
import type { Scene } from './model/scene';
import type { LiveMark } from './sheet';

export interface Live {
  boxes: ReadonlyMap<string, LiveMark[]>;
  rows: ReadonlyMap<string, LiveMark>;
  /** Working on something that isn't on this sheet. */
  elsewhere: Array<LiveMark & { target: string; what: string }>;
}

export function useLive(scene: Scene, atlas: Atlas): Live {
  const focus = useAgents((s) => s.focus);
  const agents = useAgents((s) => s.connected);
  const before = useRef<{ says: string; live: Live } | null>(null);
  return useMemo(() => {
    const live = work();
    // An agent that keeps typing in the same place changes nothing here, so nothing draws again.
    const says = JSON.stringify([[...live.boxes], [...live.rows], live.elsewhere]);
    if (before.current?.says !== says) before.current = { says, live };
    return before.current.live;

    function work(): Live {
      const boxes = new Map<string, LiveMark[]>();
      const rows = new Map<string, LiveMark>();
      const elsewhere: Live['elsewhere'] = [];
      const here = new Map(scene.boxes.map((b) => [b.id, b] as const));
      for (const f of Object.values(focus)) {
        const agent = agents.find((a) => a.id === f.agentId);
        const mark: LiveMark = {
          sessionId: f.sessionId,
          agentId: f.agentId,
          name: agent?.name ?? 'Agent',
          color: agentColor(agents, f.agentId),
          ink: agentInk(agents, f.agentId),
          doing: f.doing,
        };
        const path = f.path ?? f.symbolId?.split('#')[0];
        if (!path) continue;
        const box = placesOf(f, path, atlas).find((id) => here.has(id));
        if (!box) {
          elsewhere.push({
            ...mark,
            target: f.symbolId && atlas.box(f.symbolId) ? f.symbolId : path,
            what: path.split('/').pop() ?? path,
          });
          continue;
        }
        boxes.set(box, [...(boxes.get(box) ?? []), mark]);
        const row = here.get(box)?.rows.find((r) => r.id === f.symbolId || r.id === path);
        if (row) rows.set(row.id, mark);
      }
      return { boxes, rows, elsewhere };
    }
  }, [focus, agents, scene, atlas]);
}
/** From the exact function outwards: the thing itself, what it's in, its file, folder and area. */
export function placesOf(focus: Pick<Focus, 'symbolId'>, path: string, atlas: Atlas): string[] {
  const ids: string[] = [];
  let at: SymbolId | undefined = focus.symbolId;
  for (let i = 0; at && i < 20; i++) {
    ids.push(at);
    at = atlas.box(at)?.parentId;
  }
  ids.push(path);
  for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
    ids.push(`folder:${path.slice(0, cut)}`);
  }
  const area = atlas.areaAround(path);
  if (area) ids.push(area.id);
  return ids;
}

const PAUSE = 260;
/**
 * Boxes in text an agent is typing, before it's saved. They show up as soon as their first line is
 * there, and turn into real boxes in the same spot when the file is saved.
 */
export function useDrafts(atlas: Atlas, active: boolean): SymbolNode[] {
  const focus = useAgents((s) => s.focus);
  const [drafts, setDrafts] = useState<Record<string, SymbolNode[]>>({});
  const waiting = useRef<Record<string, ReturnType<typeof setTimeout> | undefined>>({});
  const latest = useRef(focus);
  latest.current = focus;

  useEffect(() => {
    if (!active) return;
    for (const f of Object.values(focus)) {
      const { path, sessionId } = f;
      if (!path || f.draft === undefined || waiting.current[sessionId]) continue;
      waiting.current[sessionId] = setTimeout(async () => {
        waiting.current[sessionId] = undefined;
        const text = latest.current[sessionId]?.draft;
        if (text === undefined) return;
        const found = await api.graph.parseText(path, text).catch(() => []);
        const lines = text.split('\n');
        const finished = found.filter((s) => {
          const end = s.nameRange.end;
          return end.line < lines.length || end.column < (lines.at(-1)?.length ?? 0);
        });
        setDrafts((all) => ({ ...all, [sessionId]: finished }));
      }, PAUSE);
    }
  }, [focus, active]);

  // Done typing: leave its boxes for a moment, until the saved file brings the real ones.
  useEffect(() => {
    const over = Object.keys(drafts).filter((id) => !(id in focus));
    if (over.length === 0) return;
    const timer = setTimeout(() => {
      setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !over.includes(id))));
    }, 1500);
    return () => clearTimeout(timer);
  }, [focus, drafts]);
  useEffect(
    () => () => {
      for (const timer of Object.values(waiting.current)) clearTimeout(timer);
      waiting.current = {};
    },
    [],
  );

  const before = useRef<SymbolNode[]>([]);
  return useMemo(() => {
    const next = Object.values(drafts)
      .flat()
      .filter((s) => !atlas.graph.symbols[s.id] && s.kind !== 'type');
    const same =
      next.length === before.current.length &&
      next.every((s, i) => s.id === before.current[i]?.id && s.signature === before.current[i]?.signature);
    if (!same) before.current = next;
    return before.current;
  }, [drafts, atlas]);
}

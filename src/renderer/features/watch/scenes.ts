/** What the screens need to know about conversations, steps and boxes. */
import { useEffect, useMemo, useState } from 'react';
import type { AgentSession, ChatItem, ConnectedAgent, SymbolKind, SymbolNode, Wire } from '../../../shared';
import { api } from '../../api';
import { agentColor, useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { placeInProject, type Scene, useWatch } from './engine';
import { lineRange, locateFinished, type Place } from './locate';
import { lastTurn, type Step, type Turn } from './steps';
import { sayNow, sentence } from './words';

const NONE: ChatItem[] = [];
export const useItems = (sessionId: string | null): ChatItem[] =>
  useAgents((s) => (sessionId ? s.items[sessionId] : undefined)) ?? NONE;
export function useTurn(sessionId: string | null): Turn | null {
  const items = useItems(sessionId);
  return useMemo(() => lastTurn(items), [items]);
}
export const isBusy = (session: AgentSession | undefined) =>
  session?.status === 'working' || session?.status === 'asking';

/** The conversation on screen: the one being followed, or the last one that did something. */
export function useShownSession(): AgentSession | null {
  const follow = useWatch((s) => s.follow);
  const onScreen = useWatch((s) => s.scene?.sessionId);
  const sessions = useAgents((s) => s.sessions);
  const items = useAgents((s) => s.items);
  if (follow !== 'latest' && sessions[follow]) return sessions[follow];
  if (onScreen && sessions[onScreen]) return sessions[onScreen];
  const active = Object.values(sessions)
    .filter((s) => isBusy(s) || items[s.id]?.some((i) => i.type === 'tool'))
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  return active[0] ?? null;
}

export function useAgent(agentId: string | undefined): { name: string; color: string } {
  const connected: ConnectedAgent[] = useAgents((s) => s.connected);
  const agent = connected.find((a) => a.id === agentId);
  return { name: agent?.name ?? 'An agent', color: agentColor(connected, agentId ?? '') };
}

/** The place on screen, in words. */
export const sayScene = ({ doing, title, place }: Scene) =>
  sayNow({ doing, title, path: place?.path, name: place?.name, isNew: place?.isNew });

/** "Writing cupTimes in steep.ts", for the place an agent is at right now, on screen or not. */
export function useDoing(session: AgentSession): string {
  const focus = useAgents((s) => s.focus[session.id]);
  const line = useWatch((s) => {
    const at = s.at[session.id];
    if (!focus) return null;
    const place = at?.place?.path === focus.path ? at?.place : undefined;
    return sentence(sayNow({ ...focus, name: place?.name, isNew: place?.isNew }));
  });
  if (session.status === 'asking') return WAITING;
  if (!isBusy(session)) return 'Done';
  return line ?? 'Working out what’s next';
}
export const WAITING = 'Waiting for your answer';

export function boxColor(kind: SymbolKind | null | undefined): string {
  if (kind === 'component') return 'var(--box-component)';
  if (kind === 'hook') return 'var(--box-hook)';
  if (kind === 'class') return 'var(--box-class)';
  if (kind === 'value' || kind === 'type' || kind === 'style') return 'var(--box-value)';
  if (kind === 'function' || kind === 'method') return 'var(--box-function)';
  return 'var(--box-file)';
}

/** The wire between two boxes, whichever way it goes. */
export function wireBetween(a: string, b: string): Wire | null {
  const { out } = useGraph.getState();
  return out.get(a)?.find((w) => w.to === b) ?? out.get(b)?.find((w) => w.to === a) ?? null;
}
export const wireWord: Record<Wire['kind'], string> = {
  calls: 'calls',
  renders: 'shows',
  creates: 'makes',
  uses: 'uses',
  extends: 'extends',
};

export type StepPlace = { step: Step; place: Place | null; text?: string };
const parse = (path: string, text: string | null): Promise<SymbolNode[]> =>
  text ? api.graph.parseText(path, text).catch(() => []) : Promise.resolve([]);
const known = new Map<string, Promise<Place | null>>();

/** Where a finished step happened. Worked out once per edit. */
export function placeOf(step: Step): Promise<Place | null> {
  const { path, edit } = step;
  if (!path) return Promise.resolve(null);
  if (!edit) {
    return Promise.resolve(
      placeInProject({ path, range: step.line ? lineRange(step.line, step.line) : undefined }),
    );
  }
  const key = `${step.id}|${edit.after.length}|${step.status}`;
  const found = known.get(key);
  if (found) return found;
  const work = Promise.all([parse(path, edit.before), parse(path, edit.after)]).then(
    ([beforeBoxes, afterBoxes]) =>
      locateFinished({ path, before: edit.before, after: edit.after, beforeBoxes, afterBoxes }),
  );
  if (known.size > 400) known.clear();
  known.set(key, work);
  return work;
}
export function useStepPlace(step: Step | null): StepPlace | null {
  const [found, setFound] = useState<StepPlace | null>(null);
  useEffect(() => {
    if (!step) return;
    let current = true;
    void placeOf(step).then((place) => current && setFound({ step, place, text: step.edit?.after }));
    return () => {
      current = false;
    };
  }, [step]);
  return step && found?.step.id === step.id ? found : null;
}
/** Places for many steps at once, for the trail and the replay. */
export function useStepPlaces(steps: Step[]): Record<string, Place | null> {
  const [places, setPlaces] = useState<Record<string, Place | null>>({});
  const key = steps.map((s) => `${s.id}${s.status}`).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the steps
  useEffect(() => {
    let current = true;
    void Promise.all(steps.map(async (s) => [s.id, await placeOf(s)] as const)).then(
      (all) => current && setPlaces(Object.fromEntries(all)),
    );
    return () => {
      current = false;
    };
  }, [key]);
  return places;
}

/**
 * Boxes a draft already mentions, before it's saved and the project's own blueprint knows about it.
 * Matched by name among the same file, the files it imports, then the whole project.
 */
export function mentioned(text: string, place: Place, drafted: SymbolNode[] = []): SymbolNode[] {
  const { graph } = useGraph.getState();
  const code = text
    .split('\n')
    .slice(place.range.start.line - 1, place.range.end.line)
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join('\n');
  // Names on their own: not what comes after a dot, not a key, not words in a text.
  const bare = code.replace(/'[^'\n]*'|"[^"\n]*"/g, "''");
  const names = new Set<string>();
  for (const [name] of bare.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*(?![\w$]|:)/g)) names.add(name);
  names.delete(place.name);
  const near = new Set([place.path, ...(graph.files[place.path]?.imports ?? [])]);
  const found = new Map<string, SymbolNode>();
  for (const box of [...drafted, ...Object.values(graph.symbols)]) {
    if (box.parentId || box.kind === 'type' || box.kind === 'file' || !names.has(box.name)) continue;
    const other = found.get(box.name);
    if (!other || (near.has(box.path) && !near.has(other.path))) found.set(box.name, box);
  }
  return [...names].map((n) => found.get(n)).filter((b) => b !== undefined);
}

/** Which way the camera goes: along the wire, down the file, or nowhere. */
export function direction(from: Scene | null, to: Scene): 'left' | 'right' | 'up' | 'down' | 'none' {
  const a = from?.place;
  const b = to.place;
  if (!a || !b) return 'none';
  if (a.symbolId && b.symbolId) {
    const wire = wireBetween(a.symbolId, b.symbolId);
    if (wire) return wire.from === a.symbolId ? 'right' : 'left';
  }
  if (a.path !== b.path) return 'none';
  return b.range.start.line >= a.range.start.line ? 'down' : 'up';
}

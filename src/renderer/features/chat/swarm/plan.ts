/** The swarm the person is putting together. Kept while they look at other tabs. */
import { create } from 'zustand';
import type { ConnectedAgent, ProjectPath, Swarm } from '../../../../shared';
import { newId } from '../../../../shared';

export interface PlannedMember {
  id: string;
  agentId: string;
  brief: string;
  /** As typed: "src/lib, src/App.tsx". */
  area: string;
}
interface PlanState {
  planning: boolean;
  goal: string;
  members: PlannedMember[];
  /** Null follows the setting. */
  workspace: Swarm['workspace'] | null;
  alsoCopy: ProjectPath[];
}
const blank = (): PlanState => ({ planning: false, goal: '', members: [], workspace: null, alsoCopy: [] });
export const usePlan = create<PlanState>(blank);

const lane = (agentId: string): PlannedMember => ({ id: newId('lane'), agentId, brief: '', area: '' });
/**
 * Who a plan starts with. Someone with a second account keeps work and personal apart, so of one program
 * only one account joins by itself: the one used first. The others are there to pick in a lane.
 */
export function whoJoins(connected: ConnectedAgent[], firstId: string | null): string[] {
  const apart = new Set(connected.filter((a) => a.profileFolder).map((a) => a.kind));
  const taken = new Set<string>();
  const inOrder = [...connected].sort((a, b) => Number(b.id === firstId) - Number(a.id === firstId));
  for (const a of inOrder) {
    if (!apart.has(a.kind) || !connected.some((o) => taken.has(o.id) && o.kind === a.kind)) taken.add(a.id);
  }
  return connected.filter((a) => taken.has(a.id)).map((a) => a.id);
}
/** Starts with one lane per connected agent, and at least two. */
export function startPlanning(agentIds: string[]) {
  usePlan.setState((s) => {
    if (s.members.length > 0) return { planning: true };
    const [first] = agentIds;
    const ids = agentIds.length === 1 && first ? [first, first] : agentIds.slice(0, 4);
    return { planning: true, members: ids.map(lane) };
  });
}
export const addLane = (agentId: string) =>
  usePlan.setState((s) => ({ members: [...s.members, lane(agentId)] }));
export const removeLane = (id: string) =>
  usePlan.setState((s) => ({ members: s.members.filter((m) => m.id !== id) }));
export const editLane = (id: string, patch: Partial<PlannedMember>) =>
  usePlan.setState((s) => ({ members: s.members.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
export const clearPlan = () => usePlan.setState(blank());

export const readArea = (text: string): ProjectPath[] =>
  text
    .split(/[,\n]/)
    .map((p) =>
      p
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\.?\//, '')
        .replace(/\/+$/, ''),
    )
    .filter((p) => p !== '' && !p.split('/').includes('..'));

/** Puts suggested parts into the lanes, adding lanes when there are more parts. */
export function takeSuggestion(parts: Array<{ brief: string; area: ProjectPath[] }>) {
  usePlan.setState((s) => {
    const members = [...s.members];
    for (const [index, part] of parts.entries()) {
      const now = members[index] ?? lane(members[index % Math.max(1, s.members.length)]?.agentId ?? '');
      members[index] = { ...now, brief: part.brief, area: part.area.join(', ') };
    }
    return { members };
  });
}
export const partsProblem = (s: Pick<PlanState, 'goal' | 'members'>): string | null => {
  if (!s.goal.trim()) return 'Write the goal first.';
  if (s.members.length === 0) return 'Add at least one agent.';
  const missing = s.members.filter((m) => !m.brief.trim()).length;
  if (missing > 0)
    return missing === 1 ? 'One agent has no part yet.' : `${missing} agents have no part yet.`;
  return null;
};

import type { Actor, ProjectPath } from '../shared';
import type { Attribution } from './ports';

/** How long an announced change may take to show up on disk. */
const PATIENCE = 4000;

export class ChangeAttribution implements Attribution {
  private expected = new Map<ProjectPath, { actor: Actor; until: number }>();
  /** Agents that said they'd change a path, by conversation. */
  private agents = new Map<ProjectPath, Map<string, number>>();
  private working = new Map<string, Actor>();

  expect(path: ProjectPath, actor: Actor) {
    const until = Date.now() + PATIENCE;
    this.expected.set(path, { actor, until });
    if (actor.kind !== 'agent') return;
    const agents = this.agents.get(path) ?? new Map<string, number>();
    this.agents.set(path, agents.set(actor.sessionId, until));
  }
  /** Two agents said they'd change this just now, so only they can tell whose change it is. */
  isContested(path: ProjectPath): boolean {
    const agents = this.agents.get(path);
    if (!agents) return false;
    for (const [sessionId, until] of agents) if (until < Date.now()) agents.delete(sessionId);
    if (agents.size === 0) this.agents.delete(path);
    return agents.size > 1;
  }
  setWorking(sessionId: string, actor: Actor | null) {
    if (actor) this.working.set(sessionId, actor);
    else this.working.delete(sessionId);
  }
  actorFor(path: ProjectPath): Actor {
    const entry = this.expected.get(path);
    if (entry && entry.until >= Date.now()) return entry.actor;
    this.expected.delete(path);
    // An agent's shell command can change files it never announced.
    if (this.working.size === 1) return [...this.working.values()][0] as Actor;
    return { kind: 'outside' };
  }
}

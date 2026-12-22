import type { Actor, ProjectPath } from '../shared';
import { sameActor } from './history/journal';
import type { Attribution } from './ports';

/** How long an announced change may take to show up on disk. */
const PATIENCE = 4000;
/** How long after a command ended the folder watcher may still come with what it did. */
const AFTERMATH = 700;

interface Expected {
  actor: Actor;
  until: number;
  /** The change is on the timeline. Another one to the same file is somebody else's. */
  happened: boolean;
}

export class ChangeAttribution implements Attribution {
  private expected = new Map<ProjectPath, Expected>();
  /** Agents that said they'd change a path, by conversation. */
  private agents = new Map<ProjectPath, Map<string, number>>();
  private working = new Map<string, Actor>();
  private running = new Map<string, { actor: Actor; until: number }>();
  private writing = new Map<string, { actor: Actor; paths: Set<ProjectPath> }>();

  expect(path: ProjectPath, actor: Actor) {
    const until = Date.now() + PATIENCE;
    this.expected.set(path, { actor, until, happened: false });
    if (actor.kind !== 'agent') return;
    const agents = this.agents.get(path) ?? new Map<string, number>();
    this.agents.set(path, agents.set(actor.sessionId, until));
  }
  /** Two agents said they'd change this just now, so only they can tell whose change it is. */
  isContested(path: ProjectPath): boolean {
    const agents = this.agents.get(path) ?? new Map<string, number>();
    for (const [sessionId, until] of agents) if (until < Date.now()) agents.delete(sessionId);
    if (agents.size === 0) this.agents.delete(path);
    const all = new Set(agents.keys());
    for (const [sessionId, { paths }] of this.writing) if (paths.has(path)) all.add(sessionId);
    return all.size > 1;
  }
  forget(path: ProjectPath, actor?: Actor) {
    const entry = this.expected.get(path);
    if (entry && (!actor || sameActor(entry.actor, actor))) this.expected.delete(path);
  }
  /** What the person did here is done in one go, so the announcement is used up. */
  happened(path: ProjectPath) {
    const entry = this.expected.get(path);
    if (entry?.actor.kind === 'you') entry.happened = true;
  }
  /** The person, when a change of theirs to this file was put on the timeline moments ago. */
  justSaved(path: ProjectPath): Actor | null {
    const entry = this.entry(path);
    return entry?.happened ? entry.actor : null;
  }
  setWorking(sessionId: string, actor: Actor | null) {
    if (actor) this.working.set(sessionId, actor);
    else {
      this.working.delete(sessionId);
      this.writing.delete(sessionId);
    }
  }
  setWriting(sessionId: string, actor: Actor, paths: Iterable<ProjectPath>) {
    const all = new Set(paths);
    if (all.size > 0) this.writing.set(sessionId, { actor, paths: all });
    else this.writing.delete(sessionId);
  }
  setRunning(sessionId: string, actor: Actor | null) {
    const entry = this.running.get(sessionId);
    if (actor) this.running.set(sessionId, { actor, until: Number.POSITIVE_INFINITY });
    else if (entry) entry.until = Math.min(entry.until, Date.now() + AFTERMATH);
  }
  actorFor(path: ProjectPath): Actor {
    const entry = this.entry(path);
    if (entry && !entry.happened) return entry.actor;
    // Between "I'll change this" and the change, a person may think about it, or a hook may run.
    const writers = [...this.writing.values()].filter(({ paths }) => paths.has(path));
    if (writers.length === 1) return writers[0]?.actor as Actor;
    // An agent's shell command can change files it never announced.
    for (const [id, { until }] of this.running) if (until < Date.now()) this.running.delete(id);
    if (this.running.size === 1) return [...this.running.values()][0]?.actor as Actor;
    const names = new Map<string, string>();
    for (const actor of this.working.values())
      if (actor.kind === 'agent') names.set(actor.agentId, actor.name);
    if (names.size === 0) return { kind: 'outside' };
    return { kind: 'outside', while: [...names].map(([agentId, name]) => ({ agentId, name })) };
  }
  private entry(path: ProjectPath): Expected | undefined {
    const entry = this.expected.get(path);
    if (!entry || entry.until >= Date.now()) return entry;
    this.expected.delete(path);
    return undefined;
  }
}

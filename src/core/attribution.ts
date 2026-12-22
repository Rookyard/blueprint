import type { Actor, ProjectPath } from '../shared';
import type { Attribution } from './ports';

/** How long an announced change may take to show up on disk. */
const PATIENCE = 4000;

export class ChangeAttribution implements Attribution {
  private expected = new Map<ProjectPath, { actor: Actor; until: number }>();
  private working = new Map<string, Actor>();

  expect(path: ProjectPath, actor: Actor) {
    this.expected.set(path, { actor, until: Date.now() + PATIENCE });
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

import type { Actor, ProjectPath } from '../shared';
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
  private working = new Map<string, Actor>();
  private running = new Map<string, { actor: Actor; until: number }>();

  expect(path: ProjectPath, actor: Actor) {
    this.expected.set(path, { actor, until: Date.now() + PATIENCE, happened: false });
  }
  forget(path: ProjectPath) {
    this.expected.delete(path);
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
    else this.working.delete(sessionId);
  }
  setRunning(sessionId: string, actor: Actor | null) {
    const entry = this.running.get(sessionId);
    if (actor) this.running.set(sessionId, { actor, until: Number.POSITIVE_INFINITY });
    else if (entry) entry.until = Math.min(entry.until, Date.now() + AFTERMATH);
  }
  actorFor(path: ProjectPath, certain = false): Actor {
    const entry = this.entry(path);
    if (entry && !entry.happened) return entry.actor;
    // An agent's shell command can change files it never announced.
    for (const [id, { until }] of this.running) if (until < Date.now()) this.running.delete(id);
    if (this.running.size === 1) return [...this.running.values()][0]?.actor as Actor;
    if (this.working.size === 1 && !certain) return [...this.working.values()][0] as Actor;
    return { kind: 'outside' };
  }
  private entry(path: ProjectPath): Expected | undefined {
    const entry = this.expected.get(path);
    if (!entry || entry.until >= Date.now()) return entry;
    this.expected.delete(path);
    return undefined;
  }
}

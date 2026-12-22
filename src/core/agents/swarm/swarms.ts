/** Several agents on one goal: who starts when, who got in whose way, and bringing work back. */
import type { FileChange, ProjectPath, Settings, Swarm, SwarmMember, SymbolId } from '../../../shared';
import { AppError, nameOfSymbol, newId, toProjectPath } from '../../../shared';
import type { Emitter } from '../../emitter';
import { looksBinary, toBytes, toText } from '../../platform';
import type { TurnResult } from '../../ports';
import type { OpenProject } from '../../project';
import type { Talk } from '../talk/talk';
import { memberBrief, type OverlapNews, overlapMessage } from './brief';
import { type CopyHost, OwnCopy } from './copies';
import { OverlapWatch } from './overlaps';

export interface SwarmHome {
  project: OpenProject;
  emitter: Emitter;
  copies?: CopyHost;
  settings(): Settings;
  agentName(id: string): Promise<string>;
  /** Makes a conversation without starting its program. */
  create(input: {
    id: string;
    agentId: string;
    title: string;
    swarmId: string;
    copy?: OwnCopy;
  }): Promise<Talk>;
  talk(id: string): Talk | undefined;
  /** Conversations outside swarms that are busy right now. */
  othersWorking(): number;
}

type StartInput = {
  goal: string;
  members: SwarmMember[];
  workspace: Swarm['workspace'];
  alsoCopy?: ProjectPath[];
};
const FILE = 'chats/swarms.json';
const resting = (m: SwarmMember) => m.state !== 'waiting' && m.state !== 'working';
const short = (text: string) => {
  const line = text.split('\n')[0]?.trim() ?? '';
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};

export class Swarms {
  private list = new Map<string, Swarm>();
  private copies = new Map<string, OwnCopy>();
  private watches = new Map<string, OverlapWatch>();
  private alsoCopy = new Map<string, ProjectPath[]>();
  private names = new Map<string, string>();
  /** Overlaps to tell a session about when its turn ends. */
  private news = new Map<string, Map<string, OverlapNews & { symbolId?: SymbolId }>>();
  /** Overlaps a session has been told about and is checking now. */
  private checking = new Map<string, Array<{ path: ProjectPath; symbolId?: SymbolId }>>();
  private order: Promise<unknown> = Promise.resolve();
  private merging: Promise<unknown> = Promise.resolve();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private home: SwarmHome) {}

  all(): Swarm[] {
    return [...this.list.values()];
  }
  private need(id: string): Swarm {
    const swarm = this.list.get(id);
    if (!swarm) throw new AppError('no-swarm', "That swarm isn't there anymore.");
    return swarm;
  }
  private member(swarm: Swarm, sessionId: string): SwarmMember {
    const member = swarm.members.find((m) => m.sessionId === sessionId);
    if (!member) throw new AppError('no-member', "That agent isn't part of this swarm.");
    return member;
  }
  private of(sessionId: string): { swarm: Swarm; member: SwarmMember } | null {
    for (const swarm of this.list.values()) {
      const member = swarm.members.find((m) => m.sessionId === sessionId);
      if (member) return { swarm, member };
    }
    return null;
  }
  /** Replaces what changed, so everyone who holds the old one can tell. */
  private update(id: string, patch: Partial<Swarm>): Swarm {
    const next = { ...this.need(id), ...patch };
    this.list.set(id, next);
    this.home.emitter.emit('agents:swarm', next);
    this.saveTimer ??= setTimeout(() => void this.saveNow(), 300);
    return next;
  }
  private updateMember(
    id: string,
    match: (m: SwarmMember, i: number) => boolean,
    patch: Partial<SwarmMember>,
  ) {
    const swarm = this.list.get(id);
    if (!swarm) return;
    this.update(id, { members: swarm.members.map((m, i) => (match(m, i) ? { ...m, ...patch } : m)) });
  }

  // ---- saving ------------------------------------------------------------------------------

  async saveNow() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await this.home.project.data
      .write(FILE, toBytes(JSON.stringify(this.all())))
      .catch((error) => console.error('[swarm]', error));
  }
  async load() {
    const { data } = this.home.project;
    const bytes = await data.read(FILE);
    let saved: Swarm[] = [];
    try {
      const raw: unknown = bytes ? JSON.parse(toText(bytes)) : [];
      if (Array.isArray(raw)) saved = raw.filter((s) => s?.id && Array.isArray(s.members));
    } catch {
      // Damaged. The conversations and the timeline still have everything the agents did.
    }
    const used = new Set<string>();
    for (const swarm of saved) {
      const cut = swarm.members.some((m) => !resting(m));
      const members: SwarmMember[] = [];
      for (const member of swarm.members) {
        let next = member;
        if (!resting(member)) {
          next = { ...member, state: 'stopped' };
          if (member.sessionId) next.problem = 'The app was closed while this was going on.';
        }
        if (swarm.workspace === 'own-copy' && member.sessionId) {
          const copy = this.copyOf(member.sessionId);
          if (await copy.load()) {
            this.copies.set(member.sessionId, copy);
            used.add(member.sessionId);
            if (cut) next = { ...next, changed: await copy.changed() };
          }
        }
        members.push(next);
      }
      this.list.set(swarm.id, { ...swarm, members, status: cut ? 'stopped' : swarm.status });
    }
    for (const folder of await data.list('copies')) {
      if (folder.kind === 'folder' && !used.has(folder.name)) {
        await this.copyOf(folder.name)
          .remove()
          .catch((error) => console.error('[swarm] An old copy could not be cleared.', error));
      }
    }
  }
  private copyOf(sessionId: string) {
    const { project, settings, copies } = this.home;
    return new OwnCopy(project, sessionId, settings().files.hide, copies);
  }
  /** The copy a saved conversation works in, if it has one. */
  copy(sessionId: string) {
    return this.copies.get(sessionId);
  }

  // ---- starting ----------------------------------------------------------------------------

  async start(input: StartInput): Promise<Swarm> {
    const goal = input.goal.trim();
    if (!goal) throw new AppError('no-goal', 'Say what the agents should work on first.');
    if (input.members.length === 0) throw new AppError('no-members', 'Pick at least one agent.');
    if (input.members.some((m) => !m.brief.trim())) {
      throw new AppError('no-brief', 'Every agent needs its own part.', 'Write one line for each of them.');
    }
    for (const { agentId } of input.members) {
      this.names.set(agentId, await this.home.agentName(agentId));
    }
    const id = newId('swarm');
    const moment = await this.home.project.history.checkpoint(`Before the swarm: ${short(goal)}`);
    const swarm: Swarm = {
      id,
      goal,
      workspace: input.workspace,
      status: 'working',
      startedAt: new Date().toISOString(),
      momentId: moment.id,
      overlaps: [],
      members: input.members.map((m) => ({
        agentId: m.agentId,
        brief: m.brief.trim(),
        area: m.area.map(toProjectPath).filter(Boolean),
        state: 'waiting',
        changed: [],
      })),
    };
    this.list.set(id, swarm);
    this.alsoCopy.set(id, input.alsoCopy ?? []);
    if (input.workspace === 'shared') this.watches.set(id, this.watchFor(moment.id));
    this.update(id, {});
    this.fill();
    return this.need(id);
  }

  private busy() {
    let count = this.home.othersWorking();
    for (const swarm of this.list.values()) {
      count += swarm.members.filter((m) => m.state === 'working').length;
    }
    return count;
  }
  /** Starts as many waiting agents as the settings allow. */
  fill() {
    const { maxAtOnce } = this.home.settings().agents;
    for (const swarm of [...this.list.values()]) {
      if (swarm.status !== 'working') continue;
      for (const [index, member] of swarm.members.entries()) {
        if (member.state !== 'waiting') continue;
        if (this.busy() >= maxAtOnce) return;
        const sessionId = newId('s');
        this.updateMember(swarm.id, (_m, i) => i === index, { state: 'working', sessionId });
        void this.launch(swarm.id, sessionId);
      }
    }
  }
  private async launch(id: string, sessionId: string) {
    const swarm = this.need(id);
    const member = this.member(swarm, sessionId);
    try {
      let copy: OwnCopy | undefined;
      if (swarm.workspace === 'own-copy') {
        copy = this.copyOf(sessionId);
        this.copies.set(sessionId, copy);
        await copy.make(swarm.momentId ?? null, this.alsoCopy.get(id));
      }
      if (this.list.get(id)?.status !== 'working') {
        this.updateMember(id, (m) => m.sessionId === sessionId, { state: 'stopped' });
        return;
      }
      const talk = await this.home.create({
        id: sessionId,
        agentId: member.agentId,
        title: short(member.brief),
        swarmId: id,
        copy,
      });
      const nameOf = (m: SwarmMember) => this.names.get(m.agentId) ?? 'Another agent';
      await talk.send({ text: member.brief }, { told: memberBrief(swarm, member, nameOf) });
      if (this.list.get(id)?.status !== 'working') await talk.stop();
    } catch (error) {
      this.updateMember(id, (m) => m.sessionId === sessionId, {
        state: 'failed',
        problem: error instanceof Error ? error.message : String(error),
      });
      // Half a copy is no use to anyone.
      if (!this.home.talk(sessionId)) await this.dropCopy(sessionId);
      this.wrapUp(id);
    }
  }

  // ---- while they work -----------------------------------------------------------------------

  /** A member got a new message, from the person or from Blueprint. */
  turnBegan(sessionId: string) {
    const found = this.of(sessionId);
    if (!found || found.member.state === 'working') return;
    const { id, status, workspace, momentId } = found.swarm;
    // Going on after the app was closed: from here on its files are watched again.
    if (workspace === 'shared' && momentId && !this.watches.has(id)) {
      this.watches.set(id, this.watchFor(momentId));
    }
    this.updateMember(id, (m) => m.sessionId === sessionId, { state: 'working', problem: undefined });
    // Also one that was stopped: going on with one agent doesn't start those who never began.
    if (status !== 'working') this.update(id, { status: 'working' });
  }

  async turnEnded(talk: Talk, result: TurnResult, momentId?: string): Promise<void> {
    const found = this.of(talk.id);
    if (!found) {
      this.fill();
      return;
    }
    const { swarm } = found;
    const mine = (m: SwarmMember) => m.sessionId === talk.id;
    await this.order;
    const checked = this.checking.get(talk.id);
    this.checking.delete(talk.id);
    if (checked && result.reason === 'done') {
      for (const { path, symbolId } of checked) this.settleOverlap(swarm.id, path, symbolId);
    }
    if (swarm.workspace === 'own-copy') {
      const changed = await this.copies.get(talk.id)?.changed();
      this.updateMember(swarm.id, mine, { changed });
    }
    // Also when another turn follows right away, to check an overlap for example.
    if (momentId) this.updateMember(swarm.id, mine, { momentId });
    const news = [...(this.news.get(talk.id)?.values() ?? [])];
    this.news.delete(talk.id);
    if (result.reason === 'done' && news.length > 0 && this.list.get(swarm.id)?.status === 'working') {
      this.checking.set(talk.id, news);
      await talk.send({ text: overlapMessage(news) }, { from: 'app' });
      return;
    }
    if (result.reason === 'done' && talk.waitingMessages > 0) return;
    const state = {
      done: 'done',
      limit: 'limit',
      stopped: 'stopped',
      failed: 'failed',
      refused: 'failed',
    } as const;
    this.updateMember(swarm.id, mine, {
      state: state[result.reason],
      problem:
        result.reason === 'done' || result.reason === 'stopped'
          ? undefined
          : [result.message, result.hint].filter(Boolean).join(' ') || undefined,
    });
    this.wrapUp(swarm.id);
    this.fill();
  }
  private wrapUp(id: string) {
    const swarm = this.list.get(id);
    if (!swarm || swarm.status === 'stopped' || !swarm.members.every(resting)) return;
    const left = swarm.workspace === 'own-copy' && swarm.members.some((m) => (m.changed?.length ?? 0) > 0);
    this.update(id, { status: left ? 'merging' : 'done' });
  }

  private watchFor(momentId: string) {
    const { project } = this.home;
    return new OverlapWatch(
      (path, text) => project.graph.parseText(path, text),
      async (path) => (await project.history.fileAt(momentId, path, 'after')).text,
    );
  }
  /** Every change on disk comes through here, whoever made it. */
  filesChanged(changes: FileChange[]) {
    for (const change of changes) {
      if (change.kind !== 'file' || change.actor.kind !== 'agent') continue;
      // Build output and the like isn't anyone's work.
      if ('ignored' in change && change.ignored) continue;
      const { sessionId } = change.actor;
      const found = this.of(sessionId);
      const watch = found && this.watches.get(found.swarm.id);
      if (!found || !watch) continue;
      const { id } = found.swarm;
      if (!found.member.changed?.includes(change.path)) {
        this.updateMember(id, (m) => m.sessionId === sessionId, {
          changed: [...(found.member.changed ?? []), change.path].sort(),
        });
      }
      this.order = this.order
        .then(() => this.look(id, watch, sessionId, change.path))
        .catch((error) => console.error('[swarm]', error));
    }
  }
  private async look(id: string, watch: OverlapWatch, sessionId: string, path: ProjectPath) {
    const bytes = await this.home.project.folder.read(path);
    const text = bytes && !looksBinary(bytes) ? toText(bytes) : null;
    for (const overlap of await watch.changed(sessionId, path, text)) {
      const swarm = this.list.get(id);
      if (!swarm) return;
      if (overlap.harmless && swarm.overlaps.some((o) => o.path === path && o.symbolId)) continue;
      const same = (o: Swarm['overlaps'][number]) => o.path === path && o.symbolId === overlap.symbolId;
      const old = swarm.overlaps.find(same);
      const sessionIds = [...new Set([...(old?.sessionIds ?? []), ...overlap.sessionIds])];
      const known = old && old.sessionIds.length === sessionIds.length;
      if (known) continue;
      const rest = swarm.overlaps.filter(
        (o) => !same(o) && !(overlap.symbolId && o.path === path && !o.symbolId),
      );
      this.update(id, {
        overlaps: [...rest, { path, symbolId: overlap.symbolId, sessionIds, settled: overlap.harmless }],
      });
      if (overlap.harmless) continue;
      const news = this.news.get(sessionId) ?? new Map();
      this.news.set(sessionId, news);
      news.set(`${path}\n${overlap.symbolId ?? ''}`, {
        path,
        symbolId: overlap.symbolId,
        name: overlap.symbolId ? nameOfSymbol(overlap.symbolId) : undefined,
        who: overlap.sessionIds
          .filter((s) => s !== sessionId)
          .map((s) => this.names.get(this.of(s)?.member.agentId ?? '') ?? 'another agent'),
      });
    }
  }
  settleOverlap(id: string, path: ProjectPath, symbolId?: SymbolId) {
    const swarm = this.list.get(id);
    if (!swarm) return;
    this.update(id, {
      overlaps: swarm.overlaps.map((o) =>
        o.path === path && o.symbolId === symbolId ? { ...o, settled: true } : o,
      ),
    });
  }

  // ---- ending --------------------------------------------------------------------------------

  async stop(id: string) {
    const swarm = this.need(id);
    if (swarm.status === 'working') {
      this.update(id, {
        status: 'stopped',
        members: swarm.members.map((m) => (m.state === 'waiting' ? { ...m, state: 'stopped' } : m)),
      });
    }
    await Promise.all(swarm.members.map((m) => (m.sessionId ? this.home.talk(m.sessionId)?.stop() : null)));
    this.fill();
  }
  async clear(id: string) {
    await this.stop(id);
    const swarm = this.need(id);
    for (const { sessionId } of swarm.members) {
      if (!sessionId) continue;
      await this.home.talk(sessionId)?.leaveSwarm();
      await this.dropCopy(sessionId);
    }
    this.list.delete(id);
    this.watches.delete(id);
    this.home.emitter.emit('agents:swarm-cleared', { id });
    await this.saveNow();
  }
  private async dropCopy(sessionId: string) {
    const copy = this.copies.get(sessionId);
    this.copies.delete(sessionId);
    await copy?.remove().catch((error) => console.error('[swarm] A copy could not be cleared.', error));
  }
  /** The person removed this conversation. */
  async forget(sessionId: string) {
    const found = this.of(sessionId);
    if (!found) return;
    await this.dropCopy(sessionId);
    this.updateMember(found.swarm.id, (m) => m.sessionId === sessionId, {
      state: 'stopped',
      changed: [],
      conflicts: [],
      sessionId: undefined,
    });
    this.wrapUp(found.swarm.id);
  }

  // ---- own copies ----------------------------------------------------------------------------

  private copyFor(id: string, sessionId: string) {
    const swarm = this.need(id);
    const member = this.member(swarm, sessionId);
    const copy = this.copies.get(sessionId);
    if (!copy) throw new AppError('no-copy', "That agent's copy isn't there anymore.");
    if (member.state === 'working') {
      throw new AppError('still-working', 'That agent is still working.', 'Wait for it, or stop it first.');
    }
    const talk = this.home.talk(sessionId);
    if (!talk) throw new AppError('no-session', 'That conversation has ended.');
    return { swarm, member, copy, talk };
  }
  /** One at a time, so two agents' work never crosses on its way in. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.merging.then(work);
    this.merging = next.catch(() => {});
    return next;
  }
  merge(id: string, sessionId: string) {
    return this.inTurn(async () => {
      const { swarm, member, copy, talk } = this.copyFor(id, sessionId);
      const outcome = await copy.merge(
        talk.actor,
        `Brought in: ${short(member.brief)}`,
        `${member.brief}\n\nPart of: ${swarm.goal}`,
      );
      await this.after(id, sessionId, copy, {
        conflicts: outcome.conflicts,
        merged: [...new Set([...(member.merged ?? []), ...outcome.merged])].sort(),
        ...(outcome.momentId ? { momentId: outcome.momentId } : {}),
      });
      return { merged: outcome.merged, conflicts: outcome.conflicts };
    });
  }
  private async after(id: string, sessionId: string, copy: OwnCopy, patch: Partial<SwarmMember>) {
    this.updateMember(id, (m) => m.sessionId === sessionId, { ...patch, changed: await copy.changed() });
    const swarm = this.need(id);
    if (swarm.members.every(resting) && swarm.members.every((m) => !m.changed?.length)) {
      this.update(id, { status: 'done' });
    }
  }
  async conflict(id: string, sessionId: string, path: ProjectPath) {
    return this.copyFor(id, sessionId).copy.conflict(toProjectPath(path));
  }
  settleConflict(id: string, sessionId: string, input: ProjectPath, keep: 'project' | 'agent' | 'ask') {
    return this.inTurn(async () => {
      const path = toProjectPath(input);
      const { member, copy, talk } = this.copyFor(id, sessionId);
      const conflicts = (member.conflicts ?? []).filter((c) => c !== path);
      if (keep === 'ask') {
        const how = await copy.handBack(path, this.names.get(member.agentId) ?? talk.actor.name);
        await this.after(id, sessionId, copy, { conflicts });
        const what =
          how === 'marked'
            ? `${path} changed in the project while you worked on it. Your copy now has both versions, with the places that clash between <<<<<<< and >>>>>>>. Put them together so both changes work, and remove the marks.`
            : `${path} changed in the project while you worked on it. Your copy now has both changes together. Check that they fit.`;
        await talk.send({ text: what }, { from: 'app' });
        return;
      }
      const momentId = await copy.settle(path, keep, talk.actor, `Used ${talk.actor.name}'s ${path}`);
      const merged = keep === 'agent' ? [...new Set([...(member.merged ?? []), path])].sort() : member.merged;
      await this.after(id, sessionId, copy, { conflicts, merged, ...(momentId ? { momentId } : {}) });
    });
  }
}

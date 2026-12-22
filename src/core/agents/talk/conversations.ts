/** Every conversation and swarm of one open project. */
import type { AgentSession, ChatHit, ChatItem, ConnectedAgent, Settings } from '../../../shared';
import { AppError, newId } from '../../../shared';
import type { Emitter } from '../../emitter';
import type { AgentDriver } from '../../ports';
import type { OpenProject } from '../../project';
import type { CopyHost, OwnCopy } from '../swarm/copies';
import { Swarms } from '../swarm/swarms';
import { Talk, type TalkHome } from './talk';
import { Allowances, Transcripts } from './transcripts';

export interface ConversationsHome {
  project: OpenProject;
  emitter: Emitter;
  copies?: CopyHost;
  settings(): Settings;
  agent(id: string): Promise<ConnectedAgent>;
  driverFor(agent: ConnectedAgent): AgentDriver;
  key(agentId: string): Promise<string | null>;
}

export class Conversations {
  readonly swarms: Swarms;
  readonly allowances: Allowances;
  /** Settles when everything saved earlier has been read. */
  readonly loaded: Promise<void>;
  private transcripts: Transcripts;
  private talks = new Map<string, Talk>();
  private talkHome: TalkHome;
  private stopListening: Array<() => void> = [];

  constructor(private home: ConversationsHome) {
    const { project, emitter } = home;
    this.transcripts = new Transcripts(project.data);
    this.allowances = new Allowances(project.data);
    this.talkHome = {
      project,
      emitter,
      transcripts: this.transcripts,
      allowances: this.allowances,
      settings: home.settings,
      agent: home.agent,
      driverFor: home.driverFor,
      key: home.key,
      turnBegan: (talk) => this.swarms.turnBegan(talk.id),
      turnEnded: (talk, result, momentId) => {
        void this.swarms.turnEnded(talk, result, momentId).catch((error) => console.error('[swarm]', error));
      },
      keepNote: (talk, draft) => void this.swarms.copy(talk.id)?.keepNote(draft),
    };
    this.swarms = new Swarms({
      project,
      emitter,
      copies: home.copies,
      settings: home.settings,
      agentName: async (id) => (await home.agent(id)).name,
      create: (input) => this.create(input),
      talk: (id) => this.talks.get(id),
      othersWorking: () => [...this.talks.values()].filter((t) => t.working && !t.session.swarmId).length,
    });
    this.stopListening.push(
      emitter.on('files:changed', (changes) => {
        for (const change of changes) {
          if (change.actor.kind === 'agent') this.talks.get(change.actor.sessionId)?.noticed(change.path);
        }
        this.swarms.filesChanged(changes);
      }),
      emitter.on('settings:changed', () => this.swarms.fill()),
    );
    this.loaded = this.load().catch((error) => console.error('[chats] Could not read saved ones.', error));
    project.beforeStop(() => this.close());
  }

  private async load() {
    const saved = await this.transcripts.list();
    await this.swarms.load();
    for (const { session, resume } of saved) {
      if (this.talks.has(session.id)) continue;
      const agent = await this.home.agent(session.agentId).catch(() => null);
      const copy = this.swarms.copy(session.id);
      const cut =
        session.status === 'working' || session.status === 'asking' || session.status === 'starting';
      const next: AgentSession = {
        ...session,
        projectId: this.home.project.id,
        status: session.status === 'failed' ? 'failed' : 'ready',
        ...(session.workspace === 'own-copy' && !copy ? { workspace: 'shared', swarmId: undefined } : {}),
      };
      const talk = new Talk(this.talkHome, next, agent?.name ?? 'An agent', { resume, copy });
      this.talks.set(session.id, talk);
      if (cut) await this.closeCutTurn(talk);
    }
  }
  /** The app went away in the middle of a turn. Say so, instead of leaving it hanging. */
  private async closeCutTurn(talk: Talk) {
    const items = await talk.transcript();
    const last = items.at(-1);
    if (!last || last.type === 'turn-end') return;
    talk.noteInterruption('The app was closed while this was going on.');
  }

  sessions(): AgentSession[] {
    return [...this.talks.values()].map((t) => t.session);
  }
  need(id: string): Talk {
    const talk = this.talks.get(id);
    if (!talk) throw new AppError('no-session', 'That conversation has ended.');
    return talk;
  }

  async find(text: string): Promise<ChatHit[]> {
    const words = text.trim().toLowerCase();
    if (words.length < 2) return [];
    const hits: ChatHit[] = [];
    const newest = [...this.talks.values()].sort((a, b) =>
      b.session.lastActiveAt.localeCompare(a.session.lastActiveAt),
    );
    for (const talk of newest) {
      let here = 0;
      for (const item of (await talk.peek()).toReversed()) {
        const said = item.type === 'you' ? item.input.text : item.type === 'agent' ? item.text : '';
        const at = said.toLowerCase().indexOf(words);
        if (at === -1) continue;
        hits.push({ sessionId: talk.id, itemId: item.id, at: item.at, ...around(said, at, words.length) });
        if (++here === 12) break;
      }
      if (hits.length >= 40) break;
    }
    return hits;
  }

  async create(input: {
    id?: string;
    agentId: string;
    title?: string;
    model?: string;
    mode?: string;
    swarmId?: string;
    copy?: OwnCopy;
  }): Promise<Talk> {
    const agent = await this.home.agent(input.agentId);
    this.home.driverFor(agent);
    const id = input.id ?? newId('s');
    const now = new Date().toISOString();
    const talk = new Talk(
      this.talkHome,
      {
        id,
        agentId: agent.id,
        projectId: this.home.project.id,
        title: input.title?.trim() || 'New conversation',
        status: 'ready',
        startedAt: now,
        lastActiveAt: now,
        workspace: input.copy ? 'own-copy' : 'shared',
        swarmId: input.swarmId,
        model: input.model,
        mode: input.mode,
      },
      agent.name,
      { items: [] as ChatItem[], copy: input.copy },
    );
    this.talks.set(id, talk);
    talk.set({});
    return talk;
  }

  async end(id: string) {
    const talk = this.need(id);
    await talk.close();
    this.talks.delete(id);
    await this.swarms.forget(id);
    await this.transcripts.remove(id);
    this.home.emitter.emit('agents:session-ended', { id });
  }
  /** The agent was disconnected. Its conversations stay readable. */
  async letGoOf(agentId: string) {
    await Promise.all(
      [...this.talks.values()]
        .filter((t) => t.session.agentId === agentId)
        .map((t) => t.release({ evenWorking: true })),
    );
    await this.allowances.change((list) => list.filter((a) => a.agentId !== agentId));
  }

  /** Its key, model or address changed: idle programs start again with the new one. */
  async refresh(agentId: string) {
    const idle = [...this.talks.values()].filter((t) => t.session.agentId === agentId);
    await Promise.all(idle.map((t) => t.release({ evenWorking: false })));
  }

  async close() {
    for (const stop of this.stopListening) stop();
    this.stopListening = [];
    await this.loaded;
    for (const swarm of this.swarms.all()) {
      if (swarm.status === 'working') await this.swarms.stop(swarm.id);
    }
    await Promise.all([...this.talks.values()].map((talk) => talk.close()));
    await this.swarms.saveNow();
    await this.transcripts.settled();
  }
}

/** One line with the match near its start, so it shows in a narrow list. */
export function around(text: string, at: number, length: number) {
  const start = Math.max(0, at - 24);
  const flat = (part: string) => part.replace(/\s+/g, ' ');
  const before = `${start > 0 ? '…' : ''}${flat(text.slice(start, at))}`;
  const match = flat(text.slice(at, at + length));
  const after = flat(text.slice(at + length, at + length + 90));
  return { line: before + match + after, from: before.length, to: before.length + match.length };
}

/** v0 of conversations with agents. Owned by the `chat` area, swarms included. */
import type {
  AgentKind,
  AgentSession,
  AgentsApi,
  ChatItem,
  ConnectedAgent,
  ConnectInput,
  Detected,
  PromptInput,
  Settings,
  Swarm,
  SwarmMember,
} from '../../shared';
import { AppError, newId } from '../../shared';
import type { Emitter } from '../emitter';
import { toBytes } from '../platform';
import type { AgentDriver, DriverSession } from '../ports';
import type { OpenProject } from '../project';
import { agentCatalog } from './catalog';

/** The desktop part: programs on this computer, keys and saved agents. */
export interface AgentHost {
  drivers: AgentDriver[];
  detect(kind?: AgentKind): Promise<Detected[]>;
  load(): Promise<ConnectedAgent[]>;
  save(agents: ConnectedAgent[]): Promise<void>;
  setKey(agentId: string, key: string | null): Promise<void>;
  key(agentId: string): Promise<string | null>;
  makeProfile(agentId: string, kind: AgentKind): Promise<string | undefined>;
  signIn(agent: ConnectedAgent): Promise<{ terminalId: string }>;
}

interface Live {
  session: AgentSession;
  items: ChatItem[];
  driver?: DriverSession;
  asks: Map<string, (optionId: string) => void>;
}

export class AgentsService implements AgentsApi {
  private agents: ConnectedAgent[] | null = null;
  private live = new Map<string, Live>();

  constructor(
    private host: AgentHost,
    private emitter: Emitter,
    private settings: () => Settings,
    private project: () => OpenProject | null,
  ) {}

  async catalog() {
    return agentCatalog;
  }
  detect(kind?: AgentKind) {
    return this.host.detect(kind);
  }
  async connected() {
    this.agents ??= await this.host.load();
    return this.agents;
  }
  private async setAgents(agents: ConnectedAgent[]) {
    this.agents = agents;
    await this.host.save(agents);
    this.emitter.emit('agents:connected-changed', agents);
  }
  async connect(input: ConnectInput) {
    const info = agentCatalog.find((a) => a.kind === input.kind);
    if (!info) throw new AppError('no-agent', "Blueprint doesn't know that agent.");
    const agents = await this.connected();
    const id = newId('agent');
    const used = new Set(agents.map((a) => a.color));
    const agent: ConnectedAgent = {
      id,
      kind: input.kind,
      name: input.name?.trim() || info.name,
      color: [0, 1, 2, 3, 4, 5, 6, 7].find((c) => !used.has(c)) ?? agents.length % 8,
      auth: input.auth,
      profileFolder: input.separateProfile ? await this.host.makeProfile(id, input.kind) : undefined,
      provider: input.provider,
      address: input.address,
      model: input.model,
      hasKey: Boolean(input.key),
      addedAt: new Date().toISOString(),
    };
    if (input.key) await this.host.setKey(id, input.key);
    await this.setAgents([...agents, agent]);
    return agent;
  }
  private async agent(id: string) {
    const agent = (await this.connected()).find((a) => a.id === id);
    if (!agent) throw new AppError('no-agent', "That agent isn't connected anymore.");
    return agent;
  }
  private driverFor(agent: ConnectedAgent) {
    const driver = this.host.drivers.find((d) => d.handles(agent));
    if (!driver) throw new AppError('no-driver', `Blueprint can't talk to ${agent.name} yet.`);
    return driver;
  }
  async check(agentId: string) {
    const agent = await this.agent(agentId);
    return this.driverFor(agent).check(agent, () => this.host.key(agentId));
  }
  async update(agentId: string, { key, ...patch }: Parameters<AgentsApi['update']>[1]) {
    const agent = { ...(await this.agent(agentId)), ...patch };
    if (key !== undefined) {
      await this.host.setKey(agentId, key || null);
      agent.hasKey = Boolean(key);
    }
    await this.setAgents((await this.connected()).map((a) => (a.id === agentId ? agent : a)));
    return agent;
  }
  async disconnect(agentId: string) {
    for (const { session } of this.live.values()) if (session.agentId === agentId) await this.end(session.id);
    await this.host.setKey(agentId, null);
    await this.setAgents((await this.connected()).filter((a) => a.id !== agentId));
  }
  async models(agentId: string) {
    const agent = await this.agent(agentId);
    return (await this.driverFor(agent).models?.(agent, () => this.host.key(agentId))) ?? [];
  }
  async signIn(agentId: string) {
    return this.host.signIn(await this.agent(agentId));
  }

  async sessions() {
    return [...this.live.values()].map((l) => l.session);
  }
  private need(id: string) {
    const live = this.live.get(id);
    if (!live) throw new AppError('no-session', 'That conversation has ended.');
    return live;
  }
  private set(live: Live, patch: Partial<AgentSession>) {
    live.session = { ...live.session, ...patch, lastActiveAt: new Date().toISOString() };
    this.emitter.emit('agents:session', live.session);
  }
  private say(live: Live, item: ChatItem) {
    const index = live.items.findIndex((i) => i.id === item.id);
    if (index === -1) live.items.push(item);
    else live.items[index] = item;
    this.emitter.emit('agents:items', { sessionId: live.session.id, items: [item] });
  }

  async start({ agentId, title }: { agentId: string; title?: string }) {
    const agent = await this.agent(agentId);
    const project = this.project();
    if (!project) throw new AppError('no-project', 'Open a project first.');
    const now = new Date().toISOString();
    const id = newId('s');
    const live: Live = {
      session: {
        id,
        agentId,
        title: title ?? 'New conversation',
        status: 'starting',
        startedAt: now,
        lastActiveAt: now,
        workspace: 'shared',
      },
      items: [],
      asks: new Map(),
    };
    this.live.set(id, live);
    const actor = { kind: 'agent' as const, agentId, sessionId: id, name: agent.name };
    live.driver = await this.driverFor(agent).start({
      sessionId: id,
      agent,
      actor,
      folder: project.folder,
      root: project.root,
      isSample: project.isSample,
      key: () => this.host.key(agentId),
      say: (item) => this.say(live, item),
      focus: (focus) =>
        this.emitter.emit(
          'agents:focus',
          focus
            ? { ...focus, sessionId: id, agentId, at: new Date().toISOString() }
            : { sessionId: id, agentId, idle: true },
        ),
      ask: (input) =>
        new Promise((resolve) => {
          const askId = newId('i');
          const item: ChatItem = { id: askId, at: new Date().toISOString(), type: 'ask', ...input };
          this.say(live, item);
          this.set(live, { status: 'asking' });
          live.asks.set(askId, (optionId) => {
            live.asks.delete(askId);
            this.say(live, { ...item, answer: optionId });
            this.set(live, { status: 'working' });
            resolve(optionId);
          });
        }),
      writeFile: async (path, text) => {
        project.attribution.expect(path, actor);
        await project.folder.write(path, toBytes(text));
        await project.changed([{ path, type: 'changed', kind: 'file', actor }]);
      },
      removeFile: async (path) => {
        project.attribution.expect(path, actor);
        await project.folder.remove(path);
        await project.changed([{ path, type: 'removed', kind: 'file', actor }]);
      },
      willChange: (path) => project.attribution.expect(path, actor),
      addNote: (draft) => project.notes.add(draft, actor),
      graph: () => project.graph.get(),
      wantsNotes: () => this.settings().agents.notes,
    });
    this.set(live, { status: 'ready' });
    return live.session;
  }
  async transcript(id: string) {
    return this.need(id).items;
  }
  async send(id: string, input: PromptInput) {
    const live = this.need(id);
    const project = this.project();
    if (!live.driver || !project) return;
    const agent = await this.agent(live.session.agentId);
    const actor = { kind: 'agent' as const, agentId: agent.id, sessionId: id, name: agent.name };
    this.say(live, { id: newId('i'), at: new Date().toISOString(), type: 'you', input });
    const title = input.text.split('\n')[0]?.slice(0, 80) ?? '';
    this.set(live, live.items.length === 1 ? { status: 'working', title } : { status: 'working' });
    project.attribution.setWorking(id, actor);
    await project.history.beginTurn({ sessionId: id, actor, title, detail: input.text });
    const finish = async (reason: Extract<ChatItem, { type: 'turn-end' }>['reason'], message?: string) => {
      project.attribution.setWorking(id, null);
      const moment = await project.history.endTurn(id);
      this.say(live, {
        id: newId('i'),
        at: new Date().toISOString(),
        type: 'turn-end',
        reason,
        message,
        momentId: moment?.id,
      });
      this.set(live, { status: reason === 'failed' ? 'failed' : 'ready' });
      this.emitter.emit('agents:focus', { sessionId: id, agentId: agent.id, idle: true });
    };
    void live.driver.send(input).then(
      (result) => finish(result.reason, result.message),
      (error: Error) => finish('failed', error.message),
    );
  }
  async stop(id: string) {
    await this.need(id).driver?.stop();
  }
  async answer(id: string, askId: string, optionId: string) {
    this.need(id).asks.get(askId)?.(optionId);
  }
  async setMode(id: string, mode: string) {
    const live = this.need(id);
    await live.driver?.setMode?.(mode);
    this.set(live, { mode });
  }
  async setModel(id: string, model: string) {
    const live = this.need(id);
    await live.driver?.setModel?.(model);
    this.set(live, { model });
  }
  async rename(id: string, title: string) {
    this.set(this.need(id), { title });
  }
  async end(id: string) {
    await this.need(id).driver?.close();
    this.live.delete(id);
    this.emitter.emit('agents:session-ended', { id });
  }

  async swarms(): Promise<Swarm[]> {
    return [];
  }
  async startSwarm(_input: {
    goal: string;
    members: SwarmMember[];
    workspace: Swarm['workspace'];
  }): Promise<Swarm> {
    throw new AppError('not-built', "Swarms aren't built yet.");
  }
  async stopSwarm() {}
  async mergeMember() {
    return { merged: [], conflicts: [] };
  }
}

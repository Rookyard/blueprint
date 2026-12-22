/**
 * Agents the person connected, and what's said to them. Conversations live in `talk`, several
 * agents on one goal in `swarm`. Nothing here knows how any one provider works.
 */
import { z } from 'zod';
import type {
  AgentKind,
  AgentsApi,
  Conflict,
  ConnectedAgent,
  ConnectInput,
  Detected,
  PromptInput,
  Settings,
  SymbolId,
} from '../../shared';
import { AppError, newId, PRODUCT } from '../../shared';
import type { Emitter } from '../emitter';
import type { AgentDriver } from '../ports';
import type { OpenProject } from '../project';
import { agentCatalog } from './catalog';
import { isElsewhere } from './drivers/key/providers';
import { askOnce } from './once';
import { type CopyHost, planCopy } from './swarm/copies';
import { suggestSplit } from './swarm/split';
import { Conversations } from './talk/conversations';

const words = (most: number) => z.string().max(most);
const connectShape = z.object({
  kind: words(80),
  name: words(200).optional(),
  auth: z.enum(['own-sign-in', 'api-key', 'none']),
  provider: words(80).optional(),
  address: words(4000).optional(),
  model: words(400).optional(),
  key: words(8000).optional(),
  separateProfile: z.boolean().optional(),
});
/** Only these can change later. Where a sign-in is kept, for example, is never the window's to say. */
const updateShape = z.object({
  name: words(200).optional(),
  color: z.number().int().min(0).max(7).optional(),
  model: words(400).optional(),
  address: words(4000).optional(),
  key: words(8000).optional(),
});
function checked<T extends z.ZodType>(shape: T, given: unknown): z.output<T> {
  const result = shape.safeParse(given);
  // Never says what was given: it can be a key.
  if (!result.success) throw new AppError('bad-call', "Something about that agent doesn't fit.");
  return result.data;
}
/**
 * The order agents get their colors in. Coral comes last: next to added and removed lines, the only
 * agent someone has would look like a mistake.
 */
export const AGENT_COLORS = [5, 6, 7, 4, 3, 2, 1, 0] as const;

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
  install(kind: AgentKind): Promise<{ terminalId: string }>;
  pickProgram(kind: AgentKind): Promise<Detected | null>;
  forgetProgram(kind: AgentKind): Promise<Detected>;
}

export class AgentsService implements AgentsApi {
  private agents: ConnectedAgent[] | null = null;
  private open: { project: OpenProject; talks: Conversations } | null = null;

  constructor(
    private host: AgentHost,
    private emitter: Emitter,
    private settings: () => Settings,
    private project: () => OpenProject | null,
    /** Makes own copies quick on the desktop. They work without it, only slower. */
    private copies?: CopyHost,
  ) {
    emitter.on('projects:opened', () => void this.talks());
    emitter.on('projects:closed', () => {
      if (this.open && this.open.project !== this.project()) this.open = null;
    });
  }

  /** The conversations of the project that's open now. Null when none is. */
  private talks(): Conversations | null {
    const project = this.project();
    if (!project) return null;
    if (this.open?.project !== project) {
      this.open = {
        project,
        talks: new Conversations({
          project,
          emitter: this.emitter,
          copies: this.copies,
          settings: this.settings,
          agent: (id) => this.agent(id),
          driverFor: (agent) => this.driverFor(agent),
          key: (id) => this.host.key(id),
        }),
      };
    }
    return this.open.talks;
  }
  private async need(): Promise<Conversations> {
    const talks = this.talks();
    if (!talks) throw new AppError('no-project', 'Open a project first.');
    await talks.loaded;
    return talks;
  }
  private async talk(id: string) {
    return (await this.need()).need(id);
  }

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
  async connect(given: ConnectInput) {
    const input = checked(connectShape, given);
    const info = agentCatalog.find((a) => a.kind === input.kind);
    if (!info) throw new AppError('no-agent', `${PRODUCT.name} doesn't know that agent.`);
    const agents = await this.connected();
    const id = newId('agent');
    const used = new Set(agents.map((a) => a.color));
    const agent: ConnectedAgent = {
      id,
      kind: input.kind,
      name: input.name?.trim() || info.name,
      color: AGENT_COLORS.find((c) => !used.has(c)) ?? agents.length % 8,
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
    if (!driver) throw new AppError('no-driver', `${PRODUCT.name} can't talk to ${agent.name} yet.`);
    return driver;
  }
  async check(agentId: string) {
    const agent = await this.agent(agentId);
    return this.driverFor(agent).check(agent, () => this.host.key(agentId));
  }
  async update(agentId: string, given: Parameters<AgentsApi['update']>[1]) {
    const { key, ...patch } = checked(updateShape, given);
    const before = await this.agent(agentId);
    if (patch.address !== undefined && !key && before.hasKey && isElsewhere(before.address, patch.address)) {
      throw new AppError(
        'key-is-for-another',
        'The saved key belongs to the old address, so it stays there.',
        'Type the key for the new address too.',
      );
    }
    const agent = { ...before, ...patch };
    if (key !== undefined) {
      await this.host.setKey(agentId, key || null);
      agent.hasKey = Boolean(key);
    }
    await this.setAgents((await this.connected()).map((a) => (a.id === agentId ? agent : a)));
    if (key !== undefined || patch.model !== undefined || patch.address !== undefined) {
      await this.talks()?.refresh(agentId);
    }
    return agent;
  }
  async disconnect(agentId: string) {
    await this.talks()?.letGoOf(agentId);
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
  install(kind: AgentKind) {
    return this.host.install(kind);
  }
  pickProgram(kind: AgentKind) {
    return this.host.pickProgram(kind);
  }
  forgetProgram(kind: AgentKind) {
    return this.host.forgetProgram(kind);
  }

  async sessions() {
    const talks = this.talks();
    await talks?.loaded;
    return talks?.sessions() ?? [];
  }
  async start(input: Parameters<AgentsApi['start']>[0]) {
    const talk = await (await this.need()).create(input);
    talk.set({ status: 'starting' });
    // The program may take a while. The conversation is there right away, and says how it goes.
    void talk.warmUp();
    return talk.session;
  }
  async transcript(id: string) {
    return (await this.talk(id)).transcript();
  }
  async find(text: string) {
    return (await this.need()).find(text);
  }
  async output(id: string, itemId: string) {
    return (await this.talk(id)).output(itemId);
  }
  async send(id: string, input: PromptInput) {
    if (!input.text.trim() && !input.attach?.length && !input.pictures?.length) return;
    await (await this.talk(id)).send(input);
  }
  async stop(id: string) {
    await (await this.talk(id)).stop();
  }
  async retry(id: string) {
    await (await this.talk(id)).retry();
  }
  async unqueue(id: string, queuedId: string) {
    (await this.talk(id)).unqueue(queuedId);
  }
  async sendQueued(id: string) {
    await (await this.talk(id)).sendQueued();
  }
  async answer(id: string, askId: string, optionId: string) {
    (await this.talk(id)).answer(askId, optionId);
  }
  async allowances() {
    const list = await (await this.need()).allowances.all();
    return list.map(({ id, agentId, label, at }) => ({ id, agentId, label, at }));
  }
  async takeBack(allowanceId: string) {
    await (await this.need()).allowances.change((list) => list.filter((a) => a.id !== allowanceId));
  }
  async setMode(id: string, mode: string) {
    await (await this.talk(id)).setMode(mode);
  }
  async setModel(id: string, model: string) {
    await (await this.talk(id)).setModel(model);
  }
  async rename(id: string, title: string) {
    const clean = title.trim().slice(0, 120);
    if (clean) (await this.talk(id)).set({ title: clean });
  }
  async end(id: string) {
    await (await this.need()).end(id);
  }

  async swarms() {
    const talks = this.talks();
    await talks?.loaded;
    return talks?.swarms.all() ?? [];
  }
  async startSwarm(input: Parameters<AgentsApi['startSwarm']>[0]) {
    return (await this.need()).swarms.start(input);
  }
  async stopSwarm(id: string) {
    await (await this.need()).swarms.stop(id);
  }
  async clearSwarm(id: string) {
    await (await this.need()).swarms.clear(id);
  }
  async mergeMember(swarmId: string, sessionId: string) {
    return (await this.need()).swarms.merge(swarmId, sessionId);
  }
  async settleOverlap(swarmId: string, path: string, symbolId?: SymbolId) {
    (await this.need()).swarms.settleOverlap(swarmId, path, symbolId);
  }
  async conflict(swarmId: string, sessionId: string, path: string): Promise<Conflict> {
    return (await this.need()).swarms.conflict(swarmId, sessionId, path);
  }
  async settleConflict(
    swarmId: string,
    sessionId: string,
    path: string,
    keep: Parameters<AgentsApi['settleConflict']>[3],
  ) {
    await (await this.need()).swarms.settleConflict(swarmId, sessionId, path, keep);
  }
  async planCopy() {
    await this.need();
    const project = this.project();
    if (!project) throw new AppError('no-project', 'Open a project first.');
    return planCopy(project, this.settings().files.hide);
  }
  async suggestSplit({ agentId, goal, parts }: Parameters<AgentsApi['suggestSplit']>[0]) {
    const project = this.project();
    if (!project) throw new AppError('no-project', 'Open a project first.');
    const agent = await this.agent(agentId);
    return suggestSplit({
      project,
      agent,
      driver: this.driverFor(agent),
      key: () => this.host.key(agentId),
      goal,
      parts: Math.max(2, Math.min(16, Math.round(parts))),
    });
  }
  /** One answer for another part of the app, outside of every conversation. Not for the window. */
  async askOnce(input: { agentId?: string; text: string; otherwise: string }): Promise<string> {
    const project = this.project();
    if (!project) throw new AppError('no-project', 'Open a project first.');
    const id = input.agentId ?? (await this.connected()).find((one) => one.kind !== 'practice')?.id;
    if (!id)
      throw new AppError('no-agent', 'No agent is connected yet.', `Connect one, or ${input.otherwise}.`);
    const agent = await this.agent(id);
    return askOnce({
      project,
      agent,
      driver: this.driverFor(agent),
      key: () => this.host.key(agent.id),
      text: input.text,
      otherwise: input.otherwise,
    });
  }
}

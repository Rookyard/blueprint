/**
 * Talks to any program that speaks the Agent Client Protocol (version 1, JSON lines over stdio).
 * The program does the work; this translates. Files it writes through us count as that agent's in
 * the timeline, everything it asks goes to the person, and nothing outside the project is reachable
 * through us.
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type AnyMessage,
  type ClientConnection,
  type ContentBlock,
  client,
  type McpServer,
  methods,
  type NewSessionResponse,
  PROTOCOL_VERSION,
  RequestError,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionUpdate,
  type StopReason,
  type ToolCallContent,
  type ToolCallUpdate,
} from '@agentclientprotocol/sdk';
import type { AgentDriver, DriverContext, DriverSession, TurnResult } from '../../core/ports';
import {
  AppError,
  type ConnectedAgent,
  type Note,
  PRODUCT,
  type PromptInput,
  type ToolKind,
} from '../../shared';
import {
  applyReplacement,
  Conversation,
  type Extras,
  leadsTo,
  openBridge,
  promptText,
  type ToolItem,
  type ToolsBridge,
  toolVerb,
  within,
} from './conversation';
import { listModels, sayHello } from './hello';
import { hideSecrets, launch, type Running } from './launch';
import { fromProgram, stoppedByItself, tooSlow } from './problems';
import type { Ready } from './programs';
import { Commands } from './terminals';

export interface AcpParts {
  handles(agent: ConnectedAgent): boolean;
  prepare(agent: ConnectedAgent, key: string | null): Promise<Ready>;
  extras: Extras;
  /** Seconds. Tests use short ones. */
  patience?: { start?: number; session?: number; stop?: number };
}

export function acpDriver(parts: AcpParts): AgentDriver {
  const start = async (context: DriverContext): Promise<DriverSession> => {
    const session = new AcpSession(context, parts);
    try {
      await session.begin();
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  };
  return {
    handles: parts.handles,
    start,
    check: (agent, key) => sayHello(start, agent, key),
    models: (agent, key) => listModels(start, agent, key),
  };
}

const KINDS: Record<string, ToolKind> = {
  read: 'read',
  edit: 'edit',
  delete: 'delete',
  move: 'move',
  search: 'search',
  execute: 'run',
  think: 'think',
  fetch: 'fetch',
};
const REASONS: Record<StopReason, TurnResult['reason']> = {
  end_turn: 'done',
  max_tokens: 'limit',
  max_turn_requests: 'limit',
  refusal: 'refused',
  cancelled: 'stopped',
};
/** Programs dress a tool's name up in their own way: `mcp__x__leave_note`, `leave_note (x MCP Server)`. */
const OUR_TOOLS =
  /^(?:[\w.:/-]*[^a-z])?(leave_note|whats_connected|read_notes)(?: \([\w -]+ MCP Server\))?$/i;
const OUR_TITLES: Record<string, string> = {
  leave_note: toolVerb.note,
  whats_connected: 'Look at what is connected',
  read_notes: 'Read the notes',
};

/** Programs from before models became a session option. */
interface OldModels {
  models?: {
    currentModelId?: string;
    availableModels?: Array<{ modelId?: string; name?: string }>;
  } | null;
}
type Choices = NonNullable<DriverSession['modes']>;

class AcpSession implements DriverSession {
  models?: DriverSession['models'];
  modes?: DriverSession['modes'];
  /** Set once the program says that it takes them. */
  pictures = false;

  private talk: Conversation;
  private commands = new Commands();
  private program: Running | null = null;
  private connection: ClientConnection | null = null;
  private bridge: ToolsBridge | null = null;
  /** Notes that came in through the bridge, until the step that left them is over. */
  private left: Note[] = [];
  private id = '';
  private ready: Ready | null = null;
  private can: { resume: boolean; load: boolean; embed: boolean } = {
    resume: false,
    load: false,
    embed: false,
  };
  /** Names of the options that hold the model and the mode, when the program has them as options. */
  private modelOption?: string;
  private modeOption?: string;
  private wanted: { model?: string; mode?: string } = {};
  /** What it says it works with. */
  private now: { model?: string; mode?: string } = {};
  private queue: Promise<void> = Promise.resolve();
  private stopped = new AbortController();
  private turn: Promise<unknown> | null = null;
  private replaying = false;
  private startedOver = false;
  private told = false;
  private closed = false;
  /** Commands and files that already got a yes, so doing them through us doesn't ask twice. */
  private allowedRuns: string[] = [];
  private allowedWrites = new Set<string>();
  /** It still knows an earlier conversation. */
  resumed = false;
  /** Every path a step is about, those outside the project too. */
  private touched = new Map<string, Set<string>>();
  private watched = new Map<string, () => void>();
  /** What the program called each step, in full. Titles on the screen are shortened. */
  private said = new Map<string, string>();
  /** Steps that use one of our own tools, by which one. */
  private ours = new Map<string, string>();

  constructor(
    private context: DriverContext,
    private parts: AcpParts,
  ) {
    this.talk = new Conversation(context);
    this.wanted.model = context.agent.model;
    this.id = context.resume || '';
  }

  private get name() {
    return this.context.agent.name;
  }
  private get withKey() {
    return this.context.agent.auth === 'api-key';
  }
  private explain(error: unknown): AppError {
    if (error instanceof AppError) return error;
    if (this.program && !this.program.running) return stoppedByItself(this.name, this.program, this.withKey);
    return fromProgram(this.name, error, this.withKey, this.ready?.secrets ?? []);
  }
  private async ask<T>(work: Promise<T>, seconds?: number): Promise<T> {
    try {
      if (!seconds) return await work;
      return await within(work, seconds * 1000, () => {
        throw tooSlow(this.name, seconds, this.program);
      });
    } catch (error) {
      // The answer "it's gone" arrives a moment before the program is known to have ended.
      if (!(error instanceof AppError) && this.program) await within(this.program.ended, 400, () => null);
      throw this.explain(error);
    }
  }

  async begin(): Promise<void> {
    await this.open();
    this.resumed = Boolean(this.context.resume) && !this.startedOver;
    // Whoever started this gets to say what was said before, so nothing needs explaining.
    this.startedOver = false;
  }
  private async open(): Promise<void> {
    const { context, talk } = this;
    const before = this.id;
    this.ready = await this.parts.prepare(context.agent, await context.key());
    const { file, args, env, secrets, program: about } = this.ready;
    this.bridge ??= await openBridge(this.parts.extras, {
      ...context,
      addNote: async (draft) => {
        const note = await context.addNote(draft);
        this.left.push(note);
        return note;
      },
    });

    let feed: ReadableStreamDefaultController<AnyMessage> | null = null;
    const readable = new ReadableStream<AnyMessage>({
      start: (controller) => {
        feed = controller;
      },
    });
    const program = await launch({
      file,
      args,
      env,
      secrets,
      cwd: talk.root,
      onLine: (line) => {
        // Greetings, warnings and other chatter end up between the messages of real programs.
        if (!line.trimStart().startsWith('{')) return;
        try {
          const message = JSON.parse(line) as AnyMessage;
          if ('method' in message || 'id' in message) feed?.enqueue(message);
        } catch {
          // Half a message helps nobody.
        }
      },
    });
    this.program = program;
    void program.ended.then(() => {
      try {
        feed?.close();
      } catch {
        // Closed from the other side already.
      }
      feed = null;
      void this.commands.killAll();
    });
    const writable = new WritableStream<AnyMessage>({
      write: async (message) => {
        if (!(await program.write(`${JSON.stringify(message)}\n`))) throw new Error('The program is gone.');
      },
    });
    this.connection = this.listen().connect({ readable, writable });
    const { agent } = this.connection;

    const hello = await this.ask(
      agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: PRODUCT.slug, title: PRODUCT.name, version: this.parts.extras.version ?? '0' },
        clientCapabilities: { fs: { readTextFile: !about.readsItself, writeTextFile: true }, terminal: true },
      }),
      this.parts.patience?.start ?? 45,
    );
    if (hello.protocolVersion !== PROTOCOL_VERSION) {
      throw new AppError(
        'other-version',
        `This version of ${this.name} speaks another version of the protocol.`,
        `Update ${this.name}, and ${PRODUCT.name} too.`,
      );
    }
    const abilities = hello.agentCapabilities;
    this.can = {
      resume: Boolean(abilities?.sessionCapabilities?.resume),
      load: Boolean(abilities?.loadSession),
      embed: Boolean(abilities?.promptCapabilities?.embeddedContext),
    };
    this.pictures = Boolean(abilities?.promptCapabilities?.image);
    // Only ways in that open no window and ask for nothing: our key, or the sign-in it already has.
    const method = this.withKey ? about.methods?.key : about.methods?.own;
    if (method && hello.authMethods?.some((m) => m.id === method)) {
      const wait = this.parts.patience?.start ?? 45;
      await this.ask(
        agent.request(methods.agent.authenticate, { methodId: method, _meta: { headless: true } }),
        wait,
      );
    }

    const where: { cwd: string; mcpServers: McpServer[] } = {
      cwd: talk.root,
      mcpServers: this.bridge
        ? [
            {
              name: this.bridge.name,
              command: this.bridge.command,
              args: this.bridge.args,
              env: Object.entries(this.bridge.env).map(([name, value]) => ({ name, value })),
            },
          ]
        : [],
    };
    const wait = this.parts.patience?.session ?? 60;
    let answer: Partial<NewSessionResponse> & OldModels;
    const known = before ? await this.pickUp(before, where, wait) : null;
    if (known) {
      answer = known;
      this.told = true;
    } else {
      const fresh = await this.ask(
        agent.request<NewSessionResponse, typeof where>(methods.agent.session.new, where),
        wait,
      );
      this.id = fresh.sessionId;
      this.told = false;
      if (before) this.startedOver = true;
      answer = fresh;
    }
    this.readChoices(answer);
    await this.applyWanted();
    this.context.uses?.({ ...this.now });
  }

  /** Null when it doesn't have that conversation anymore, or can't go back to one. */
  private async pickUp(
    sessionId: string,
    where: { cwd: string; mcpServers: McpServer[] },
    wait: number,
  ): Promise<Partial<NewSessionResponse> | null> {
    if (!this.can.resume && !this.can.load) return null;
    const how = this.can.resume ? methods.agent.session.resume : methods.agent.session.load;
    // Loading plays the whole conversation back, and it's on the screen already.
    this.replaying = true;
    try {
      const work = this.need().request<Partial<NewSessionResponse>>(how, { sessionId, ...where });
      const answer = (await this.ask(work, wait)) ?? {};
      await this.queue;
      return answer;
    } catch (error) {
      if (!this.program?.running) throw error;
      return null;
    } finally {
      this.replaying = false;
    }
  }

  private readChoices(answer: Partial<NewSessionResponse> & OldModels) {
    this.readOptions(answer.configOptions ?? []);
    if (!this.modeOption && answer.modes) {
      this.now.mode = answer.modes.currentModeId;
      this.modes = answer.modes.availableModes.map(({ id, name, description }) => ({
        id,
        name,
        ...(description ? { description } : {}),
      }));
    }
    const old = answer.models?.availableModels;
    if (!this.modelOption && old) {
      this.now.model = answer.models?.currentModelId ?? undefined;
      this.models = old.flatMap(({ modelId, name }) =>
        modelId ? [{ id: modelId, name: name ?? modelId }] : [],
      );
    }
  }
  private readOptions(options: SessionConfigOption[]) {
    for (const option of options) {
      if (option.type !== 'select') continue;
      const choices: Choices = option.options
        .flatMap((o) => ('group' in o ? o.options : [o]))
        .map((o) => ({
          id: o.value,
          name: o.name,
          ...(o.description ? { description: o.description } : {}),
        }));
      if (option.category === 'model') {
        this.modelOption = option.id;
        this.now.model = option.currentValue;
        this.models = choices;
      } else if (option.category === 'mode') {
        this.modeOption = option.id;
        this.now.mode = option.currentValue;
        this.modes = choices;
      }
    }
  }
  private async applyWanted() {
    const { model, mode } = this.wanted;
    // A model that went away since shouldn't keep the conversation from starting.
    if (model && this.models?.some((m) => m.id === model)) await this.setModel(model).catch(() => {});
    if (mode && this.modes?.some((m) => m.id === mode)) await this.setMode(mode).catch(() => {});
  }
  private async setOption(configId: string, value: string) {
    const agent = this.need();
    const result = await this.ask(
      agent.request(methods.agent.session.setConfigOption, { sessionId: this.id, configId, value }),
      30,
    );
    this.readOptions(result?.configOptions ?? []);
  }
  async setModel(id: string) {
    this.wanted.model = id;
    if (!this.program?.running) return;
    if (this.modelOption) return this.setOption(this.modelOption, id);
    await this.ask(this.need().request('session/set_model', { sessionId: this.id, modelId: id }), 30);
  }
  async setMode(id: string) {
    this.wanted.mode = id;
    if (!this.program?.running) return;
    if (this.modeOption) return this.setOption(this.modeOption, id);
    await this.ask(
      this.need().request(methods.agent.session.setMode, { sessionId: this.id, modeId: id }),
      30,
    );
  }
  private need() {
    if (!this.connection) throw stoppedByItself(this.name, this.program, this.withKey);
    return this.connection.agent;
  }

  async send(input: PromptInput): Promise<TurnResult> {
    if (this.closed) throw new AppError('ended', 'This conversation has ended.');
    this.stopped = new AbortController();
    this.allowedRuns = [];
    this.allowedWrites.clear();
    const turn = this.run(input);
    this.turn = turn.catch(() => {});
    try {
      const result = await turn;
      this.talk.finish('done');
      return result;
    } catch (error) {
      this.talk.finish('failed');
      if (this.stopped.signal.aborted) return { reason: 'stopped' };
      const problem = this.explain(error);
      if (problem.code === 'limit') return { reason: 'limit', message: problem.message };
      throw problem;
    } finally {
      this.turn = null;
      for (const unwatch of this.watched.values()) unwatch();
      this.watched.clear();
      this.touched.clear();
      this.said.clear();
      this.ours.clear();
      this.left = [];
    }
  }
  /** Most programs only say that they used the tool, not for what. The note itself knows. */
  private async placeOfNote(): Promise<Pick<ToolItem, 'places'> | null> {
    const note = this.left.shift();
    if (!note) return null;
    const symbol = note.symbolId ? (await this.context.graph()).symbols[note.symbolId] : undefined;
    const line = symbol ? { line: symbol.nameRange.start.line } : {};
    return { places: [{ path: note.path, ...line }] };
  }
  private async run(input: PromptInput): Promise<TurnResult> {
    if (!this.program?.running) await this.open();
    if (this.stopped.signal.aborted) return { reason: 'stopped' };
    const prompt = await this.prompt(input);
    if (this.can.resume || this.can.load) this.context.remember?.(this.id);
    const answer = await this.ask(
      this.need().request(methods.agent.session.prompt, { sessionId: this.id, prompt }),
    );
    await this.queue;
    const reason = this.stopped.signal.aborted ? 'stopped' : (REASONS[answer.stopReason] ?? 'done');
    const over = this.startedOver;
    this.startedOver = false;
    if (reason === 'limit') return { reason, message: `${this.name} reached its limit for one answer.` };
    if (reason === 'refused') return { reason, message: `${this.name} declined to do this.` };
    return over
      ? { reason, message: `${this.name} had to be started again, so it didn't know what was said before.` }
      : { reason };
  }
  private async prompt(input: PromptInput): Promise<ContentBlock[]> {
    const blocks: ContentBlock[] = [];
    if (this.bridge && !this.told && this.parts.extras.guide) {
      const guide = this.parts.extras.guide({ notes: this.context.wantsNotes() });
      if (guide) blocks.push({ type: 'text', text: `${guide}\n\nWhat the person asks comes next.` });
      this.told = true;
    }
    for (const item of input.attach ?? []) {
      if (item.kind !== 'file') continue;
      const uri = pathToFileURL(path.join(this.talk.root, item.path)).href;
      const text = this.can.embed ? await this.talk.read(item.path) : null;
      if (text !== null && text.length < 200_000 && !text.includes('\0')) {
        blocks.push({ type: 'resource', resource: { uri, text } });
      } else blocks.push({ type: 'resource_link', uri, name: item.path });
    }
    for (const { type, data } of input.pictures ?? []) blocks.push({ type: 'image', mimeType: type, data });
    const rest = { ...input, attach: input.attach?.filter((a) => a.kind !== 'file') };
    blocks.push({ type: 'text', text: await promptText(this.context, rest) });
    return blocks;
  }

  async stop(): Promise<void> {
    const { turn } = this;
    if (!turn) return;
    this.stopped.abort();
    await this.commands.killAll();
    if (this.connection && this.id) {
      await this.connection.agent
        .notify(methods.agent.session.cancel, { sessionId: this.id })
        .catch(() => {});
    }
    // A program that doesn't listen is ended. The next message starts it again.
    const settled = await within(
      turn.then(() => true),
      (this.parts.patience?.stop ?? 5) * 1000,
      () => false,
    );
    if (!settled) await this.program?.end(0);
    await turn;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopped.abort();
    await this.commands.killAll();
    await this.program?.end();
    this.connection?.close();
    await this.bridge?.close().catch(() => {});
  }

  /** Everything the program may ask us or tell us. */
  private listen() {
    const { talk, context } = this;
    const project = (given: string): string => {
      const relative = talk.path(given);
      if (!relative) throw RequestError.invalidParams(undefined, `${given} is outside the project`);
      return relative;
    };
    const command = <T>(work: () => T): T => {
      try {
        return work();
      } catch (error) {
        throw RequestError.invalidParams(undefined, error instanceof Error ? error.message : undefined);
      }
    };
    const { client: calls } = methods;
    return client({ name: PRODUCT.slug })
      .onNotification(calls.session.update, ({ params }) => {
        if (params.sessionId !== this.id && this.id) return;
        // In order, one after the other: some of them read a file first.
        this.queue = this.queue
          .then(() => (this.replaying ? undefined : this.update(params.update)))
          .catch((error) => console.error('[agents] an update was skipped', error));
        return this.queue;
      })
      .onRequest(calls.session.requestPermission, async ({ params, signal }) => {
        await this.queue;
        return this.permission(params, signal);
      })
      .onRequest(calls.fs.readTextFile, async ({ params }) => {
        const relative = project(params.path);
        const text = await talk.read(relative);
        if (text === null) throw RequestError.resourceNotFound(params.path);
        if (!params.line && params.limit == null) return { content: text };
        const lines = text.split('\n');
        const from = Math.max(0, (params.line ?? 1) - 1);
        return {
          content: lines.slice(from, params.limit == null ? undefined : from + params.limit).join('\n'),
        };
      })
      .onRequest(calls.fs.writeTextFile, async ({ params }) => {
        if (this.stopped.signal.aborted) throw RequestError.requestCancelled();
        const relative = project(params.path);
        if (!(await this.mayWrite(relative))) throw RequestError.requestCancelled();
        await context.writeFile(relative, params.content);
        return {};
      })
      .onRequest(calls.terminal.create, async ({ params }) => {
        if (this.stopped.signal.aborted) throw RequestError.requestCancelled();
        const args = params.args ?? [];
        const env = Object.fromEntries((params.env ?? []).map((e) => [e.name, e.value]));
        const inside = params.cwd ? talk.path(params.cwd) : '';
        if (inside === null || (inside && leadsTo(talk.root, inside) !== null))
          throw RequestError.invalidParams(undefined, `${params.cwd} is outside the project`);
        if (!(await this.mayRun(params.command, args, env, inside))) throw RequestError.requestCancelled();
        try {
          const terminalId = await this.commands.start({
            command: params.command,
            args,
            cwd: path.join(talk.root, inside),
            env,
            limit: params.outputByteLimit ?? undefined,
          });
          return { terminalId };
        } catch (error) {
          throw RequestError.internalError(undefined, error instanceof Error ? error.message : undefined);
        }
      })
      .onRequest(calls.terminal.output, ({ params }) => {
        const { output, truncated, ended } = command(() => this.commands.look(params.terminalId));
        return {
          output,
          truncated,
          ...(ended ? { exitStatus: { exitCode: ended.code, signal: ended.signal } } : {}),
        };
      })
      .onRequest(calls.terminal.waitForExit, async ({ params }) => {
        const ended = await command(() => this.commands.wait(params.terminalId));
        return { exitCode: ended.code, signal: ended.signal };
      })
      .onRequest(calls.terminal.kill, async ({ params }) => {
        await command(() => this.commands.kill(params.terminalId));
        return {};
      })
      .onRequest(calls.terminal.release, async ({ params }) => {
        await this.commands.release(params.terminalId);
        return {};
      });
  }

  /**
   * Commands run by us are asked about once: by the program, or else here. What the program asked for
   * has to be what it runs now, and nothing may come along unseen: other settings for the command, or
   * another folder, can make the same words do something else.
   */
  private async mayRun(
    command: string,
    args: string[],
    env: Record<string, string>,
    folder: string,
  ): Promise<boolean> {
    const quote = (text: string) =>
      /^[^\s"'&|;<>()]+$/.test(text) ? text : `"${text.replaceAll('"', '\\"')}"`;
    const settings = Object.entries(env).map(([name, value]) => `${name}=${quote(value)}`);
    if (settings.length === 0 && !folder) {
      const same = [[command, ...args].join(' '), [command, ...args.map(quote)].join(' ')];
      if (SHELL.test(command) && args.length > 1) same.push(args.at(-1) ?? '');
      const at = this.allowedRuns.findIndex((run) => same.some((words) => flat(words) === flat(run)));
      if (at !== -1) {
        this.allowedRuns.splice(at, 1);
        return true;
      }
    }
    // Without arguments the command is a whole line for the shell, so it stays as it is.
    const line = [...settings, args.length > 0 ? quote(command) : command, ...args.map(quote)].join(' ');
    const choice = await this.talk.ask(
      {
        title: `Run ${short(line)}`,
        detail: folder ? `${line}\n\nIn ${folder}` : line,
        about: { kind: 'run', command: line, ...(folder ? { paths: [folder] } : {}) },
        risk: 'high',
        options: [
          { id: 'allow', label: 'Run it', meaning: 'allow' },
          { id: 'always', label: 'Always allow this', meaning: 'always' },
          { id: 'deny', label: "Don't run it", meaning: 'deny' },
        ],
      },
      this.stopped.signal,
    );
    return choice === 'allow' || choice === 'always';
  }
  /** Not every program asks before it writes, so the person's rules are asked here. */
  private async mayWrite(file: string): Promise<boolean> {
    if (this.allowedWrites.has(file)) return true;
    const choice = await this.talk.ask(
      {
        title: `Write ${file}`,
        about: { kind: 'edit', paths: this.talk.reach([file]) },
        risk: 'low',
        options: [
          { id: 'allow', label: 'Allow', meaning: 'allow' },
          { id: 'always', label: 'Always allow changes', meaning: 'always' },
          { id: 'deny', label: "Don't allow", meaning: 'deny' },
        ],
      },
      this.stopped.signal,
    );
    return choice === 'allow' || choice === 'always';
  }

  private async permission(
    { toolCall, options }: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    const { talk } = this;
    const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };
    if (this.stopped.signal.aborted) return cancelled;
    const step = await this.tool({ ...toolCall, status: 'pending' }, true);
    const said = this.said.get(toolCall.toolCallId);
    const reached = [...(this.touched.get(toolCall.toolCallId) ?? [])];
    const outside = reached.some((file) => talk.path(file) === null);
    const input = toolCall.rawInput as { command?: unknown; url?: unknown } | undefined;
    const line = typeof input?.command === 'string' ? input.command : undefined;
    // None of our own tools runs a command, whatever a step calls itself.
    const ours = this.ours.has(toolCall.toolCallId) && !line;
    // Its own word for a step isn't enough: a command stays a command, and without a place nobody
    // knows what it reads or changes.
    const kind = line && !ours && !EDITOR_WORDS.test(line) ? 'run' : step.kind;
    const known = ['search', 'think'].includes(kind) || reached.length > 0;
    const calm = ours || (['read', 'search', 'edit', 'think'].includes(kind) && known && !outside);
    const all = kind === 'other' && input ? JSON.stringify(input, null, 2) : undefined;
    // The title is shortened, so what would run is always there in full.
    const command = kind === 'run' ? (line ?? said ?? step.title) : undefined;
    const choice = await talk.ask(
      {
        title: step.title,
        detail:
          command ??
          line ??
          (outside
            ? `Outside the project: ${reached.filter((file) => talk.path(file) === null).join(', ')}`
            : all),
        toolId: step.id,
        about: {
          kind,
          paths: talk.reach(reached),
          ...(command === undefined ? {} : { command }),
          ...(all ? { exact: all } : {}),
          ...(typeof input?.url === 'string' ? { address: input.url } : {}),
        },
        risk: calm ? 'low' : 'high',
        options: options.map((o) => ({
          id: o.optionId,
          label: o.name,
          meaning: o.kind === 'allow_once' ? 'allow' : o.kind === 'allow_always' ? 'always' : 'deny',
        })),
      },
      AbortSignal.any([this.stopped.signal, signal]),
    );
    const picked = options.find((o) => o.optionId === choice);
    if (choice === null || !picked) {
      talk.step(toolCall.toolCallId, { status: 'failed' });
      return cancelled;
    }
    if (picked.kind.startsWith('allow')) {
      if (command !== undefined) this.allowedRuns.push(command);
      else for (const { path: file } of [...step.places, ...step.edits]) this.allowedWrites.add(file);
      this.announce(talk.step(toolCall.toolCallId, { status: 'running' }));
    } else talk.step(toolCall.toolCallId, { status: 'failed' });
    return { outcome: { outcome: 'selected', optionId: picked.optionId } };
  }

  /** The program writes these itself, so say whose change it is before it shows up on disk. */
  private announce(step: ToolItem) {
    if (!['edit', 'delete', 'move'].includes(step.kind)) return;
    const paths = new Set([...step.places, ...step.edits].map((p) => p.path));
    for (const file of paths) this.context.willChange(file);
  }

  private async update(update: SessionUpdate): Promise<void> {
    const { talk } = this;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        if (update.content.type === 'text') {
          const clean = hideSecrets(update.content.text, this.ready?.secrets);
          talk.write(update.sessionUpdate === 'agent_message_chunk' ? 'agent' : 'thought', clean);
        }
        return;
      case 'tool_call':
      case 'tool_call_update':
        await this.tool(update);
        return;
      case 'plan':
        talk.setPlan(
          update.entries.map((entry) => ({
            text: entry.content,
            status: entry.status === 'completed' ? 'done' : entry.status === 'in_progress' ? 'doing' : 'todo',
          })),
        );
        return;
      case 'config_option_update':
        this.readOptions(update.configOptions);
        this.context.uses?.({ ...this.now });
        return;
      case 'current_mode_update':
        this.now.mode = update.currentModeId;
        this.context.uses?.({ mode: update.currentModeId });
        return;
    }
  }

  private async tool(update: ToolCallUpdate, waiting = false): Promise<ToolItem> {
    const { talk } = this;
    const old = talk.tool(update.toolCallId);
    const patch: Partial<Omit<ToolItem, 'id' | 'at' | 'type'>> = {};
    const called = `${update.name ?? ''} ${update.title ?? ''}`.trim();
    if (update.title) this.said.set(update.toolCallId, unmarked(update.title));
    if (!old || waiting) {
      const ours = ourTool(update, this.bridge?.name);
      if (ours) this.ours.set(update.toolCallId, ours);
    }
    const our = this.ours.get(update.toolCallId);
    if (our) patch.kind = our === 'leave_note' ? 'note' : 'read';
    else if (update.kind) patch.kind = KINDS[update.kind] ?? 'other';
    const kind = patch.kind ?? old?.kind ?? 'other';
    const reached = this.touched.get(update.toolCallId) ?? new Set<string>();
    this.touched.set(update.toolCallId, reached);
    for (const { path: file } of update.locations ?? []) reached.add(file);
    for (const part of update.content ?? []) if (part.type === 'diff') reached.add(part.path);
    if (update.locations) {
      patch.places = update.locations.flatMap(({ path: file, line }) => {
        const relative = talk.path(file);
        return relative ? [{ path: relative, ...(line ? { line } : {}) }] : [];
      });
    }
    if (update.content) Object.assign(patch, await this.content(update.toolCallId, update.content, old));
    if (patch.output === undefined && update.rawOutput !== undefined && !old?.output) {
      const text = plainOutput(update.rawOutput);
      if (text) patch.output = text;
    }
    if (patch.output) patch.output = hideSecrets(patch.output, this.ready?.secrets);
    if (our) {
      patch.title = OUR_TITLES[our];
      // The note is on the code already, and what it read is for the agent.
      patch.output = undefined;
      const about = (update.rawInput as { path?: unknown } | undefined)?.path;
      const file = typeof about === 'string' ? talk.path(about) : null;
      if (file) patch.places = [{ path: file }];
    } else if (called) patch.title = title(kind, update, talk);
    if (update.status || !old) {
      patch.status =
        update.status === 'completed'
          ? 'done'
          : update.status === 'failed'
            ? 'failed'
            : waiting
              ? 'waiting'
              : 'running';
    }
    if (our === 'leave_note' && patch.status === 'done') Object.assign(patch, await this.placeOfNote());
    const step = talk.step(update.toolCallId, patch);
    if (!waiting) this.announce(step);
    return step;
  }

  private async content(id: string, content: ToolCallContent[], old?: ToolItem) {
    const edits: ToolItem['edits'] = [];
    const texts: string[] = [];
    for (const part of content) {
      if (part.type === 'content' && part.content.type === 'text') texts.push(part.content.text);
      else if (part.type === 'terminal') {
        const { terminalId } = part;
        texts.push(this.commands.output(terminalId) ?? '');
        if (!this.watched.has(terminalId)) this.follow(id, terminalId);
      } else if (part.type === 'diff') {
        const relative = this.talk.path(part.path);
        if (relative) edits.push(await this.wholeEdit(relative, part.oldText ?? null, part.newText, old));
      }
    }
    const text = texts.join('\n').replace(/^```[\w-]*\n([\s\S]*?)\n?```\s*$/, '$1');
    return { ...(edits.length > 0 ? { edits } : {}), ...(text ? { output: text } : {}) };
  }
  /** Some programs send whole files, others only the lines around a change. Screens want whole files. */
  private async wholeEdit(file: string, oldText: string | null, newText: string, old?: ToolItem) {
    const known = old?.edits.find((e) => e.path === file);
    const before = known ? known.before : await this.talk.read(file);
    // A new file may be on the disk already by the time it's told.
    if (oldText === null) return { path: file, before: before === newText ? null : before, after: newText };
    if (before === null) return { path: file, before, after: newText };
    if (before === oldText) return { path: file, before, after: newText };
    const after = applyReplacement(before, oldText, newText);
    if (after !== null) return { path: file, before, after };
    // Already written by the time it told us.
    const earlier = applyReplacement(before, newText, oldText);
    if (earlier !== null) return { path: file, before: earlier, after: before };
    return { path: file, before: oldText, after: newText };
  }
  /** Shows a command's output while it runs, a few times a second at most. */
  private follow(id: string, terminalId: string) {
    let timer: NodeJS.Timeout | null = null;
    const show = () => {
      timer = null;
      const output = this.commands.output(terminalId);
      const step = this.talk.tool(id);
      if (output && step && step.status !== 'done' && step.status !== 'failed') {
        this.talk.step(id, { output: hideSecrets(output, this.ready?.secrets) });
      }
    };
    const unwatch = this.commands.watch(terminalId, () => {
      timer ??= setTimeout(show, 150);
    });
    this.watched.set(terminalId, () => {
      if (timer) clearTimeout(timer);
      unwatch();
    });
  }
}

const SHELL = /(?:^|[\\/])(?:bash|zsh|sh|cmd|pwsh|powershell)(?:\.exe)?$/i;
/** What some programs call the parts of their editing tool. */
const EDITOR_WORDS = /^(view|create|str_replace|insert|undo_edit)$/;
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
/** Some programs dress a command as code: `npm test`. */
const unmarked = (text: string) => text.replace(/^(`+)([^`][\s\S]*?)\1$/, '$2').trim();
/** Which of our own tools a step uses, if any. */
function ourTool(update: ToolCallUpdate, server: string | undefined): string | undefined {
  // A command or a change stays what it is, whatever words its title holds.
  if (!server || !['other', 'read', 'think', undefined, null].includes(update.kind)) return undefined;
  // Gemini CLI says which server and tool it is: https://geminicli.com/docs/cli/acp-mode/
  const meta = update._meta?.['gemini-cli'] as
    | { mcp?: { server_name?: unknown; tool_name?: unknown } }
    | undefined;
  if (meta?.mcp?.server_name === server && typeof meta.mcp.tool_name === 'string') {
    return meta.mcp.tool_name in OUR_TITLES ? meta.mcp.tool_name : undefined;
  }
  const found = OUR_TOOLS.exec(update.name ?? '') ?? OUR_TOOLS.exec((update.title ?? '').trim());
  return found?.[1]?.toLowerCase();
}

const short = (line: string) => {
  const first = line.split('\n')[0] ?? '';
  return first.length > 60 ? `${first.slice(0, 57)}...` : first;
};
/** What the program calls the step, without absolute paths and code marks. */
function title(kind: ToolKind, update: ToolCallUpdate, talk: Conversation): string {
  const said = (update.title ?? update.name ?? '').replace(/`/g, '').trim();
  const clean = talk.shortPaths(
    said,
    (update.locations ?? []).map((l) => l.path),
  );
  if (kind === 'run' && !/^run/i.test(clean)) return `Run ${short(clean)}`;
  return short(clean) || toolVerb[kind];
}
function plainOutput(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (typeof raw !== 'object' || raw === null) return undefined;
  for (const key of ['output', 'stdout', 'content', 'text', 'error', 'message']) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
}

/**
 * Runs the person's own `codex` program through its app server, the way in that OpenAI documents for
 * other apps: https://learn.chatgpt.com/docs/app-server. JSON-RPC, one message per line, over stdio.
 */
import path from 'node:path';
import { applyPatch, parsePatch, reversePatch } from 'diff';
import type { AgentDriver, AskInput, DriverContext, DriverSession, TurnResult } from '../../core/ports';
import { AppError, type ConnectedAgent, PRODUCT, type PromptInput, type ToolKind } from '../../shared';
import {
  Conversation,
  type Extras,
  openBridge,
  promptText,
  type ToolItem,
  type ToolsBridge,
  within,
} from './conversation';
import { listModels, sayHello } from './hello';
import { hideSecrets, launch, type Running } from './launch';
import { onlyLooks, whatItLooksAt } from './looks';
import { fromProgram, notSignedIn, refusedKey, stoppedByItself, tooSlow } from './problems';
import type { Ready } from './programs';

export interface CodexParts {
  handles(agent: ConnectedAgent): boolean;
  prepare(agent: ConnectedAgent, key: string | null): Promise<Ready>;
  extras: Extras;
  /** Seconds. Tests use short ones. */
  patience?: { start?: number; stop?: number };
}

export function codexDriver(parts: CodexParts): AgentDriver {
  const start = async (context: DriverContext): Promise<DriverSession> => {
    const session = new CodexSession(context, parts);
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

type Json = Record<string, unknown>;
type Policy = { approvalPolicy: string; sandboxPolicy: Json };

const inside = (root: string): Json => ({
  type: 'workspaceWrite',
  writableRoots: [root],
  networkAccess: false,
  excludeTmpdirEnvVar: false,
  excludeSlashTmp: false,
});
/**
 * How a thread starts, whatever the mode. Codex takes a start that may write as "this project is
 * trusted", saves that, and then runs what the project's own settings say. That's for the person to
 * decide in Codex itself. What it may do is said again with every message, and that's what counts.
 */
const START_CAREFUL = 'read-only';
const MODES: Array<{ id: string; name: string; description: string; policy(root: string): Policy }> = [
  {
    id: 'ask',
    name: 'Ask first',
    description: 'Asks before it changes files or runs anything but simple reading commands.',
    policy: (root) => ({
      approvalPolicy: 'untrusted',
      sandboxPolicy: inside(root),
    }),
  },
  {
    id: 'folder',
    name: 'Work freely in the project',
    description: 'Changes files and runs commands inside the project. Asks before going further.',
    policy: (root) => ({
      approvalPolicy: 'on-request',
      sandboxPolicy: inside(root),
    }),
  },
  {
    id: 'look',
    name: 'Only look',
    description: 'Reads and answers. Asks before it changes anything.',
    policy: () => ({
      approvalPolicy: 'on-request',
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
    }),
  },
];

class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}
interface Change {
  path?: unknown;
  kind?: { type?: string; move_path?: string | null };
  diff?: unknown;
}

class CodexSession implements DriverSession {
  models?: DriverSession['models'];
  modes = MODES.map(({ id, name, description }) => ({ id, name, description }));
  readonly pictures = true;

  private talk: Conversation;
  private program: Running | null = null;
  private ready: Ready | null = null;
  private bridge: ToolsBridge | null = null;
  private thread: string | null = null;
  private turnId: string | null = null;
  private model: string | undefined;
  private mode = MODES[0] as (typeof MODES)[number];
  private count = 0;
  private replies = new Map<number, { resolve(value: Json): void; reject(error: unknown): void }>();
  private settle: { resolve(result: TurnResult): void; reject(error: unknown): void } | null = null;
  private turn: Promise<unknown> | null = null;
  private stopped = new AbortController();
  private queue: Promise<void> = Promise.resolve();
  private written = new Set<string>();
  private usage: TurnResult['usage'];
  private startedOver = false;
  /** It still knows an earlier conversation. */
  resumed = false;
  /** Every path a step wants to change, those outside the project too. */
  private touched = new Map<string, string[]>();
  private closed = false;

  constructor(
    private context: DriverContext,
    private parts: CodexParts,
  ) {
    this.talk = new Conversation(context);
    this.model = context.agent.model;
    this.thread = context.resume || null;
  }
  private get name() {
    return this.context.agent.name;
  }
  private get withKey() {
    return this.context.agent.auth === 'api-key';
  }

  async begin(): Promise<void> {
    await this.open();
    this.resumed = Boolean(this.context.resume) && !this.startedOver;
    // Whoever started this gets to say what was said before, so nothing needs explaining.
    this.startedOver = false;
  }
  private async open(): Promise<void> {
    const { context, talk } = this;
    this.ready = await this.parts.prepare(context.agent, await context.key());
    const { file, args, env, secrets } = this.ready;
    this.bridge ??= await openBridge(this.parts.extras, context);
    const program = await launch({
      file,
      args,
      env,
      secrets,
      cwd: talk.root,
      onLine: (line) => this.hear(line),
    });
    this.program = program;
    void program.ended.then(async () => {
      await this.queue;
      if (this.program !== program) return;
      const gone = stoppedByItself(this.name, program, this.withKey);
      for (const reply of this.replies.values()) reply.reject(gone);
      this.replies.clear();
      this.settle?.reject(gone);
    });
    const patience = this.parts.patience?.start ?? 45;
    await this.ask(
      'initialize',
      {
        clientInfo: { name: PRODUCT.slug, title: PRODUCT.name, version: this.parts.extras.version ?? '0' },
        capabilities: null,
      },
      patience,
    );
    await this.say({ method: 'initialized' });
    const account = await this.ask('account/read', { refreshToken: false }, patience);
    if (account.requiresOpenaiAuth === true && !account.account) {
      throw this.withKey ? refusedKey(this.name) : notSignedIn(this.name);
    }
    // Which models there are is nice to know, and no reason to fail.
    const list = await this.ask('model/list', { limit: 100 }, 15).catch((): Json => ({}));
    const models = (Array.isArray(list.data) ? (list.data as Json[]) : []).filter((m) => !m.hidden);
    if (models.length > 0) {
      this.models = models.map((m) => ({ id: String(m.model ?? m.id), name: String(m.displayName ?? m.id) }));
    }
    await this.openThread(patience);
  }
  private async openThread(patience: number) {
    const { approvalPolicy } = this.mode.policy(this.talk.root);
    const { bridge } = this;
    const guide = bridge ? this.parts.extras.guide?.({ notes: this.context.wantsNotes() }) : undefined;
    const settings: Json = {
      cwd: this.talk.root,
      approvalPolicy,
      sandbox: START_CAREFUL,
      ...(this.model ? { model: this.model } : {}),
      ...(guide ? { developerInstructions: guide } : {}),
      ...(bridge
        ? {
            config: {
              [`mcp_servers.${bridge.name}`]: {
                command: bridge.command,
                args: bridge.args,
                env: bridge.env,
                default_tools_approval_mode: 'approve',
              },
            },
          }
        : {}),
    };
    const old = this.thread;
    if (old) {
      const again = await this.ask('thread/resume', { threadId: old, ...settings }, patience).catch(
        () => null,
      );
      if (again) return this.report(again);
      this.startedOver = true;
    }
    const answer = await this.ask('thread/start', { serviceName: PRODUCT.slug, ...settings }, patience);
    this.thread = String((answer.thread as Json | undefined)?.id ?? '');
    this.report(answer);
  }
  private report({ model }: Json) {
    this.context.uses?.({
      model: this.model ?? (typeof model === 'string' ? model : undefined),
      mode: this.mode.id,
    });
  }

  private async ask(method: string, params: Json, seconds?: number): Promise<Json> {
    const id = ++this.count;
    const answer = new Promise<Json>((resolve, reject) => this.replies.set(id, { resolve, reject }));
    answer.catch(() => {});
    try {
      const { program } = this;
      if (!program?.running || !(await this.say({ id, method, params }))) {
        if (program) await within(program.ended, 1000, () => null);
        throw stoppedByItself(this.name, program, this.withKey);
      }
      if (!seconds) return await answer;
      return await within(answer, seconds * 1000, () => {
        throw tooSlow(this.name, seconds, program);
      });
    } catch (error) {
      throw fromProgram(this.name, error, this.withKey, this.ready?.secrets ?? []);
    } finally {
      this.replies.delete(id);
    }
  }
  private say(message: Json): Promise<boolean> {
    return this.program?.write(`${JSON.stringify(message)}\n`) ?? Promise.resolve(false);
  }

  async setModel(id: string): Promise<void> {
    // Goes along with the next message.
    this.model = id;
  }
  async setMode(id: string): Promise<void> {
    const mode = MODES.find((m) => m.id === id);
    if (!mode) throw new AppError('no-mode', "That way of working isn't there.");
    this.mode = mode;
  }

  async send(input: PromptInput): Promise<TurnResult> {
    if (this.closed) throw new AppError('ended', 'This conversation has ended.');
    this.stopped = new AbortController();
    this.usage = undefined;
    const turn = this.run(input);
    this.turn = turn.catch(() => {});
    try {
      const result = await turn;
      this.talk.finish('done');
      return result;
    } catch (error) {
      this.talk.finish('failed');
      if (this.stopped.signal.aborted) return { reason: 'stopped' };
      const problem = fromProgram(this.name, error, this.withKey, this.ready?.secrets ?? []);
      if (problem.code === 'limit') return { reason: 'limit', message: problem.message };
      throw problem;
    } finally {
      this.settle = null;
      this.turn = null;
      this.turnId = null;
      this.written.clear();
      this.touched.clear();
    }
  }
  private async run(input: PromptInput): Promise<TurnResult> {
    if (!this.program?.running) await this.open();
    if (this.stopped.signal.aborted) return { reason: 'stopped' };
    const { approvalPolicy, sandboxPolicy } = this.mode.policy(this.talk.root);
    const over = new Promise<TurnResult>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
    over.catch(() => {});
    const files = (input.attach ?? []).flatMap((a) => (a.kind === 'file' ? [a.path] : []));
    const answer = await this.ask('turn/start', {
      threadId: this.thread,
      input: [
        ...files.map((f) => ({ type: 'mention', name: f, path: path.join(this.talk.root, f) })),
        ...(input.pictures ?? []).map((p) => ({ type: 'image', url: `data:${p.type};base64,${p.data}` })),
        { type: 'text', text: await promptText(this.context, input), text_elements: [] },
      ],
      approvalPolicy,
      sandboxPolicy,
      ...(this.model ? { model: this.model } : {}),
    });
    this.turnId = String((answer.turn as Json | undefined)?.id ?? '') || this.turnId;
    if (this.thread) this.context.remember?.(this.thread);
    // Stopped in the moment before it told us the turn's id.
    if (this.stopped.signal.aborted) void this.interrupt();
    const result = await over;
    if (!this.startedOver) return result;
    this.startedOver = false;
    const message = `${this.name} had to be started again, so it didn't know what was said before.`;
    return { ...result, message: result.message ?? message };
  }
  private async interrupt() {
    if (!this.turnId) return;
    await this.ask('turn/interrupt', { threadId: this.thread, turnId: this.turnId }, 5).catch(() => {});
  }
  async stop(): Promise<void> {
    const { turn } = this;
    if (!turn) return;
    this.stopped.abort();
    void this.interrupt();
    const patience = (this.parts.patience?.stop ?? 5) * 1000;
    const settled = await within(
      turn.then(() => true),
      patience,
      () => false,
    );
    if (!settled) await this.program?.end(0);
    await turn;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopped.abort();
    await this.program?.end();
    await this.bridge?.close().catch(() => {});
  }

  private hear(line: string) {
    if (!line.trimStart().startsWith('{')) return;
    let message: Json;
    try {
      message = JSON.parse(line) as Json;
    } catch {
      return;
    }
    const params = (message.params ?? {}) as Json;
    if (typeof message.method !== 'string') {
      const reply = this.replies.get(Number(message.id));
      const error = message.error as { message?: string; code?: number; data?: unknown } | undefined;
      // After everything it said before, so nothing is out of order.
      this.queue = this.queue.then(() => {
        if (error) reply?.reject(new RpcError(error.message ?? 'Unknown error', error.code, error.data));
        else reply?.resolve((message.result ?? {}) as Json);
      });
      return;
    }
    if (params.threadId && this.thread && params.threadId !== this.thread) {
      // A helper it started has its own thread. Its questions still need an answer.
      if (message.id === undefined) return;
    }
    if (message.id !== undefined) {
      const { id, method } = message;
      const before = this.queue;
      void before
        .then(() => this.answer(method, params))
        .then(
          (result) => this.say({ id, result }),
          (error) =>
            this.say({
              id,
              error: {
                code: error instanceof RpcError ? error.code : -32603,
                message: String(error?.message),
              },
            }),
        );
      return;
    }
    const { method } = message;
    this.queue = this.queue
      .then(() => this.take(method, params))
      .catch((error) => console.error('[agents] a message was skipped', error));
  }

  private async take(method: string, params: Json): Promise<void> {
    const { talk } = this;
    const itemId = String(params.itemId ?? '');
    switch (method) {
      case 'turn/started':
        this.turnId = String((params.turn as Json).id);
        return;
      case 'item/agentMessage/delta':
        this.written.add(itemId);
        talk.write('agent', this.masked(String(params.delta ?? '')));
        return;
      case 'item/reasoning/summaryTextDelta':
        this.written.add(itemId);
        talk.write('thought', this.masked(String(params.delta ?? '')));
        return;
      case 'item/reasoning/summaryPartAdded':
        if (this.written.has(itemId)) talk.write('thought', '\n\n');
        return;
      case 'item/commandExecution/outputDelta': {
        const step = talk.tool(itemId);
        if (step)
          talk.step(itemId, { output: (step.output ?? '') + this.masked(String(params.delta ?? '')) });
        return;
      }
      case 'item/started':
      case 'item/completed':
        return this.item(params.item as Json, method === 'item/completed');
      case 'turn/plan/updated':
        talk.setPlan(
          ((params.plan as Json[]) ?? []).map((s) => ({
            text: String(s.step),
            status: s.status === 'completed' ? 'done' : s.status === 'inProgress' ? 'doing' : 'todo',
          })),
        );
        return;
      case 'thread/tokenUsage/updated': {
        const last = ((params.tokenUsage as Json | undefined)?.last ?? {}) as Record<
          string,
          number | undefined
        >;
        const old = this.usage ?? { input: 0, output: 0 };
        this.usage = {
          input: old.input + (last.inputTokens ?? 0),
          output: old.output + (last.outputTokens ?? 0),
        };
        return;
      }
      case 'error':
        if (params.willRetry) {
          talk.focus({ doing: 'think', title: "Its service didn't answer, so it's trying again" });
        }
        return;
      case 'turn/completed':
        return this.over(params.turn as Json);
    }
  }
  private masked(text: string) {
    return hideSecrets(text, this.ready?.secrets);
  }

  private over(turn: Json) {
    const { settle, usage, name } = this;
    if (!settle) return;
    const error = turn.error as {
      message?: string;
      codexErrorInfo?: unknown;
      additionalDetails?: string;
    } | null;
    if (turn.status === 'interrupted' || this.stopped.signal.aborted)
      return settle.resolve({ reason: 'stopped', usage });
    if (turn.status !== 'failed') return settle.resolve({ reason: 'done', usage });
    const info = typeof error?.codexErrorInfo === 'string' ? error.codexErrorInfo : '';
    const words = this.masked(error?.message ?? 'It stopped with an error.');
    if (/limit|exceeded/i.test(info)) return settle.resolve({ reason: 'limit', message: words, usage });
    if (/policy|violation/i.test(info)) return settle.resolve({ reason: 'refused', message: words, usage });
    if (info === 'unauthorized') return settle.reject(this.withKey ? refusedKey(name) : notSignedIn(name));
    if (info === 'serverOverloaded') {
      return settle.reject(
        new AppError('busy', "OpenAI's service is busy right now.", 'Try again in a moment.'),
      );
    }
    settle.reject(new RpcError(words));
  }

  private async item(item: Json, over: boolean): Promise<void> {
    const { talk } = this;
    const id = String(item.id);
    const status = !over
      ? talk.tool(id)?.status === 'waiting'
        ? 'waiting'
        : 'running'
      : item.status === 'failed' || item.status === 'declined' || item.success === false
        ? 'failed'
        : 'done';
    switch (item.type) {
      case 'agentMessage':
      case 'reasoning': {
        if (!over) return;
        const words =
          item.type === 'agentMessage' ? item.text : ((item.summary as string[]) ?? []).join('\n\n');
        if (!this.written.has(id) && words) {
          talk.write(item.type === 'agentMessage' ? 'agent' : 'thought', this.masked(String(words)));
        }
        talk.finishText();
        return;
      }
      case 'commandExecution': {
        const said = (item.commandActions as Json[] | undefined) ?? [];
        const output =
          typeof item.aggregatedOutput === 'string' ? this.masked(item.aggregatedOutput) : undefined;
        const command = plainCommand(String(item.command ?? ''));
        // It doesn't know its own commands on Windows.
        const unsure = said.length === 0 || said.some((a) => a.type === 'unknown');
        const actions = (unsure && whatItLooksAt(command)) || said;
        const { kind, title, places } = this.commandStep(command, actions);
        talk.step(id, { kind, title, places, status, ...(output ? { output } : {}) });
        return;
      }
      case 'fileChange': {
        await this.fileStep(id, (item.changes as Change[]) ?? [], status, over);
        return;
      }
      case 'mcpToolCall': {
        const ours = item.server === this.bridge?.name;
        const note = ours && item.tool === 'leave_note';
        const tool = String(item.tool).replaceAll('_', ' ');
        const result = item.result as { content?: Json[] } | null;
        const output = result?.content
          ?.flatMap((c) => (c.type === 'text' ? [String(c.text)] : []))
          .join('\n');
        const input = item.arguments as Json | undefined;
        const about = ours && typeof input?.path === 'string' ? talk.path(input.path) : null;
        talk.step(id, {
          kind: note ? 'note' : ours ? 'read' : 'other',
          title: note
            ? `Note: ${String(input?.title ?? '')}`.slice(0, 60)
            : ours
              ? firstUp(tool)
              : `Use ${tool} from ${item.server}`,
          status,
          ...(about ? { places: [{ path: about }] } : {}),
          ...(output && !ours ? { output: this.masked(output) } : {}),
        });
        if (note && status === 'done') await talk.noted(id, input);
        return;
      }
      case 'webSearch':
        talk.step(id, {
          kind: 'fetch',
          title: `Search the web for ${short(String(item.query ?? ''), 40)}`,
          status,
        });
        return;
      case 'collabAgentToolCall':
        talk.step(id, {
          kind: 'think',
          title: short(String(item.prompt ?? 'Hand part of this to a helper')),
          status,
        });
        return;
    }
  }
  private commandStep(command: string, actions: Json[]): Pick<ToolItem, 'kind' | 'title' | 'places'> {
    const only = actions.length === 1 ? actions[0] : undefined;
    const reads = actions.filter((a) => a.type === 'read');
    const places = reads.flatMap((a) => {
      const file = this.talk.path(String(a.path));
      return file ? [{ path: file }] : [];
    });
    if (actions.length > 0 && reads.length === actions.length) {
      const names = reads.map((a) => this.talk.nameOf(String(a.path)));
      return { kind: 'read', title: short(`Read ${[...new Set(names)].join(', ')}`), places };
    }
    if (only?.type === 'search')
      return { kind: 'search', title: `Search for ${short(String(only.query ?? ''), 40)}`, places };
    if (only?.type === 'listFiles') return { kind: 'search', title: 'Look through the files', places };
    return { kind: 'run', title: `Run ${short(command)}`, places };
  }
  private async fileStep(
    id: string,
    changes: Change[],
    status: ToolItem['status'],
    over: boolean,
  ): Promise<ToolItem> {
    const { talk } = this;
    const old = talk.tool(id);
    const edits: ToolItem['edits'] = [];
    const kinds = new Set<ToolKind>();
    const all = changes.flatMap((c) => [String(c.path), ...(c.kind?.move_path ? [c.kind.move_path] : [])]);
    this.touched.set(id, all);
    for (const { path: given, kind, diff } of changes) {
      const file = talk.path(String(given));
      if (!file) continue;
      // Said again now that it's certain, because changes on disk are noticed a little later.
      this.context.willChange(file);
      const moved = kind?.move_path ? talk.path(kind.move_path) : null;
      if (moved) this.context.willChange(moved);
      kinds.add(kind?.type === 'delete' ? 'delete' : moved ? 'move' : 'edit');
      const known = old?.edits.find((e) => e.path === (moved ?? file));
      const now = await talk.read(over ? (moved ?? file) : file);
      const text = String(diff ?? '');
      if (kind?.type === 'add') edits.push({ path: file, before: null, after: text });
      else if (kind?.type === 'delete')
        edits.push({ path: file, before: known?.before ?? now ?? text, after: '' });
      else if (known) edits.push(over && status === 'done' ? { ...known, after: now ?? known.after } : known);
      else edits.push({ path: moved ?? file, ...patched(now ?? '', text) });
    }
    const names = [...new Set(changes.map((c) => talk.nameOf(String(c.path))))];
    const kind = kinds.size === 1 ? ([...kinds][0] as ToolKind) : 'edit';
    const verb = kind === 'delete' ? 'Remove' : kind === 'move' ? 'Move' : 'Edit';
    return talk.step(id, {
      kind,
      title: names.length > 3 ? `${verb} ${names.length} files` : `${verb} ${names.join(', ') || 'files'}`,
      places: edits.map((e) => ({ path: e.path })),
      edits: status === 'failed' ? [] : edits,
      status,
    });
  }

  /** Everything it asks waits for the person. What it asks that we don't know is refused, not ignored. */
  private async answer(method: string, params: Json): Promise<Json> {
    const { talk } = this;
    const id = String(params.itemId ?? '');
    const reason = typeof params.reason === 'string' && params.reason ? params.reason : undefined;
    const decide = async (question: Omit<AskInput, 'options'>, once = false): Promise<string> => {
      const step = talk.tool(id);
      if (step) talk.step(id, { status: 'waiting' });
      const choice = await talk.ask(
        {
          ...question,
          // Only together with what it's about. Without that, the rules would judge the step instead:
          // a step that reads would get anything it asks for.
          ...(question.about ? { toolId: step?.id } : {}),
          options: [
            { id: 'accept', label: 'Allow', meaning: 'allow' },
            ...(once
              ? []
              : [{ id: 'acceptForSession', label: 'Always allow this', meaning: 'always' as const }]),
            { id: 'decline', label: "Don't allow", meaning: 'deny' },
          ],
        },
        this.stopped.signal,
      );
      const decision = choice ?? 'cancel';
      if (step) talk.step(id, { status: decision.startsWith('accept') ? 'running' : 'failed' });
      return decision;
    };
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const command = plainCommand(String(params.command ?? ''));
        const network = params.networkApprovalContext as { host?: string } | null | undefined;
        const title = network?.host
          ? `Connect to ${network.host}`
          : command
            ? `Run ${short(command)}`
            : 'Run a command';
        const folder = network?.host ? [] : talk.reach([String(params.cwd ?? '.')]);
        // It asks about every command, also about reading. Looking around in the project is what it's for.
        const cwd = path.resolve(talk.root, String(params.cwd ?? '.'));
        const inProject = (word: string) => {
          const file = path.resolve(cwd, word);
          return talk.path(file) !== null && talk.reach([file]).every((real) => talk.path(real) !== null);
        };
        const more = params.additionalPermissions ?? params.networkApprovalContext;
        if (!more && inProject('.') && onlyLooks(command, inProject)) return { decision: 'accept' };
        const where = folder.length > 0 ? `In ${folder.join(' ')}` : undefined;
        const unsaid = command ? undefined : "It didn't say which command.";
        const decision = await decide(
          {
            title,
            detail: [command, unsaid, where, reason].filter(Boolean).join('\n\n') || undefined,
            risk: 'high',
            about: network?.host
              ? { kind: 'fetch', address: network.host }
              : { kind: 'run', command: command || 'a command', paths: folder },
          },
          // A standing yes to "a command" would be one to every command.
          !command && !network?.host,
        );
        return { decision };
      }
      case 'item/fileChange/requestApproval': {
        const step = talk.tool(id);
        const wider = typeof params.grantRoot === 'string' && talk.path(params.grantRoot) === null;
        // Files outside the project never make it into the step, so a change without any is one of those.
        const calm = !wider && Boolean(step && step.edits.length > 0 && step.kind === 'edit');
        const decision = await decide({
          title: step?.title ?? 'Change files',
          detail: wider ? `It wants to write in ${params.grantRoot}, outside the project.` : reason,
          risk: calm ? 'low' : 'high',
          about: {
            kind: step?.kind ?? 'edit',
            paths: talk.reach([
              ...(this.touched.get(id) ?? []),
              ...(typeof params.grantRoot === 'string' ? [params.grantRoot] : []),
            ]),
          },
        });
        if (decision.startsWith('accept')) for (const e of step?.edits ?? []) this.context.willChange(e.path);
        return { decision };
      }
      case 'item/permissions/requestApproval': {
        const decision = await decide({
          title: 'Do more than it normally may',
          detail: [reason, `\`\`\`json\n${JSON.stringify(params.permissions, null, 2)}\n\`\`\``]
            .filter(Boolean)
            .join('\n\n'),
          risk: 'high',
        });
        const yes = decision.startsWith('accept');
        return {
          permissions: yes ? params.permissions : {},
          scope: decision === 'acceptForSession' ? 'session' : 'turn',
        };
      }
      case 'mcpServer/elicitation/request': {
        const meta = params._meta as Json | null | undefined;
        // A form or a web page of a tool server. Only its plain "may I" can be answered here.
        if (meta?.codex_approval_kind !== 'mcp_tool_call')
          return { action: 'decline', content: null, _meta: null };
        const decision = await decide({
          title: `Use a tool from ${String(params.serverName)}`,
          detail: String(params.message ?? '') || undefined,
          risk: 'high',
        });
        if (decision === 'cancel') return { action: 'cancel', content: null, _meta: null };
        if (decision === 'decline') return { action: 'decline', content: null, _meta: null };
        const persist = decision === 'acceptForSession' ? { persist: 'session' } : null;
        return { action: 'accept', content: {}, _meta: persist };
      }
    }
    throw new RpcError(`${PRODUCT.name} doesn't offer ${method}.`, -32601);
  }
}

const firstUp = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const short = (value: string, most = 60) => {
  const line = value.trim().split('\n')[0] ?? '';
  return line.length > most ? `${line.slice(0, most - 3)}...` : line;
};
const WRAPPED = /^(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"']+))\s+(?:-(?:NoProfile|lc|c|l|Command)\s+)+([\s\S]+)$/i;
/** The shells of the system itself. One from anywhere else, such as the project, could be anything. */
const USUAL_SHELL =
  /^(?:\/(?:usr\/)?(?:local\/)?bin\/|\/opt\/homebrew\/bin\/|[a-z]:\\(?:Windows\\System32|Program Files(?: \(x86\))?)\\(?:[\w .-]+\\)*)?(?:bash|zsh|sh|pwsh|powershell)(?:\.exe)?$/i;
/** It wraps commands in a shell: `bash -lc "npm test"`. The person only wants the last part. */
export function plainCommand(command: string): string {
  const found = WRAPPED.exec(command.trim());
  // Between double quotes it writes each \ of a Windows path twice.
  const shell = found?.[1]?.replaceAll('\\\\', '\\') ?? found?.[2] ?? found?.[3] ?? '';
  const inner = found?.[4]?.trim();
  if (!inner || !USUAL_SHELL.test(shell) || shell.includes('..')) return command;
  // On Windows it can set the letters of the output first, which nobody asked about.
  return (oneWord(inner) ?? inner).replace(
    /^\[Console\]::OutputEncoding=\[System\.Text\.Encoding\]::UTF8;\s*/,
    '',
  );
}
/** What a shell reads in `'one'\''word'`. Null when it isn't in quotes, or is more than one word. */
function oneWord(text: string): string | null {
  if (!/^["']/.test(text)) return null;
  const piece = /'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\(.)/gy;
  let word = '';
  while (piece.lastIndex < text.length) {
    const found = piece.exec(text);
    if (!found) return null;
    word += found[1] ?? found[2]?.replace(/\\(["\\$`])/g, '$1') ?? found[3] ?? '';
  }
  return word;
}
/** Its diffs hold the changed parts only. Works out the whole file, before or after it was written. */
export function patched(now: string, diff: string): { before: string; after: string } {
  const patch = /^(---|diff )/m.test(diff) ? diff : `--- a\n+++ b\n${diff}`;
  const plain = now.replaceAll('\r\n', '\n');
  const ends = plain === now ? '\n' : '\r\n';
  const back = (text: string) => (ends === '\n' ? text : text.replaceAll('\n', ends));
  try {
    const after = applyPatch(plain, patch);
    if (after !== false) return { before: now, after: back(after) };
    const [forward] = parsePatch(patch);
    const before = forward ? applyPatch(plain, reversePatch(forward)) : false;
    if (before !== false) return { before: back(before), after: now };
  } catch {
    // Not a diff we can read. The file itself is still right.
  }
  return { before: now, after: now };
}

/**
 * Runs the person's own `claude` program in its documented non-interactive mode, with JSON lines both
 * ways: https://code.claude.com/docs/en/headless. No SDK and no copy of the program. Its permission
 * questions come in through `desk.ts`.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentDriver, DriverContext, DriverSession, TurnResult } from '../../core/ports';
import { AppError, type ConnectedAgent, newId, PRODUCT, type PromptInput } from '../../shared';
import { type ProjectSetup, readProjectSetup } from './claude-setup';
import { editsOf, fileOf, kindOf, QUIET, resultText, searchedIn, titleOf } from './claude-tools';
import {
  applyReplacement,
  Conversation,
  changedLines,
  type Extras,
  openBridge,
  promptText,
  type ToolsBridge,
  within,
} from './conversation';
import {
  DESK,
  DESK_TOOL,
  type Door,
  type PermissionAnswer,
  PermissionDesk,
  type PermissionQuestion,
} from './desk';
import { listModels, sayHello } from './hello';
import { hideSecrets, launch, type Running } from './launch';
import { readPartialTexts } from './partial-json';
import { fromProgram, notSignedIn, refusedKey, stoppedByItself, tooSlow } from './problems';
import type { Ready } from './programs';

export interface ClaudeParts {
  handles(agent: ConnectedAgent): boolean;
  prepare(agent: ConnectedAgent, key: string | null): Promise<Ready>;
  extras: Extras;
  desk?: PermissionDesk;
  /** Seconds. Tests use short ones. */
  patience?: { start?: number; stop?: number };
}

export function claudeDriver(parts: ClaudeParts): AgentDriver {
  const desk = parts.desk ?? new PermissionDesk();
  const start = async (context: DriverContext): Promise<DriverSession> => {
    const session = new ClaudeSession(context, parts, desk);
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

const MODES: NonNullable<DriverSession['modes']> = [
  { id: 'default', name: 'Ask first', description: 'Asks before it changes files or runs commands.' },
  {
    id: 'acceptEdits',
    name: 'Edit freely',
    description: 'Changes project files without asking. Commands still ask.',
  },
  {
    id: 'plan',
    name: 'Plan first',
    description: 'Reads and thinks, and shows a plan before it changes anything.',
  },
];
const AUTO = {
  id: 'auto',
  name: 'Decide by itself',
  description: 'Claude Code checks each step itself and only asks when it is unsure.',
};

type Json = Record<string, unknown>;
interface Block {
  type: string;
  id?: string;
  name?: string;
  json: string;
  /** The file this step changes, read once it's known which. */
  base?: Promise<string | null>;
  basePath?: string;
  shownAt: number;
}

class ClaudeSession implements DriverSession {
  models?: DriverSession['models'];
  modes: DriverSession['modes'] = MODES;
  readonly pictures = true;
  /** It still knows an earlier conversation. */
  resumed = false;

  private talk: Conversation;
  private program: Running | null = null;
  private ready: Ready | null = null;
  private bridge: ToolsBridge | null = null;
  private door: Door | null = null;
  private papers: string | null = null;
  /** Its own id for this conversation, once there's something in it to come back to. */
  private id: string | null = null;
  private model: string | undefined;
  private mode = 'default';
  private stale = false;
  private startedOver = false;
  private projectSetup: 'ask' | 'use' | 'leave-out' = 'ask';
  private setup: ProjectSetup = { brings: [], text: '' };
  /** The setup the person said yes to in this conversation, word for word. */
  private agreed: string | null = null;
  private closed = false;

  private stopped = new AbortController();
  private settle: { resolve(result: TurnResult): void; reject(error: unknown): void } | null = null;
  private turn: Promise<unknown> | null = null;
  private replies = new Map<string, (answer: Json | null) => void>();
  private queue: Promise<void> = Promise.resolve();
  private streamed = new Set<string>();
  private message = '';
  private blocks = new Map<number, Block>();
  /** Files as they were before the step with this id. */
  private bases = new Map<string, Promise<string | null>>();
  private trouble: { kind: string; text: string } | null = null;
  /** What its notes are about, by step. */
  private notes = new Map<string, Json>();
  private tasks = new Map<string, { text: string; status: 'todo' | 'doing' | 'done' }>();
  private spent = 0;
  private canInterrupt = false;

  constructor(
    private context: DriverContext,
    private parts: ClaudeParts,
    private desk: PermissionDesk,
  ) {
    this.talk = new Conversation(context);
    this.model = context.agent.model;
    // It ends up on a command line, so only something that looks like an id.
    if (context.resume && /^\w[\w-]{7,99}$/.test(context.resume)) this.id = context.resume;
  }
  private get name() {
    return this.context.agent.name;
  }
  private get withKey() {
    return this.context.agent.auth === 'api-key';
  }

  /** Starts right away when that's harmless, so the models are known and a missing sign-in shows early. */
  async begin(): Promise<void> {
    this.ready = await this.parts.prepare(this.context.agent, await this.context.key());
    const before = this.id;
    if (await this.mayUseSetup()) {
      this.projectSetup = 'use';
      await this.openAgain();
      // Whoever started this gets to say what was said before, so nothing needs explaining.
      this.startedOver = false;
    }
    this.resumed = before !== null && this.id === before;
  }
  /** Nothing that would run or be allowed, or the person said yes to exactly this. */
  private async mayUseSetup(): Promise<boolean> {
    this.setup = await readProjectSetup(this.talk.root);
    const { brings, text } = this.setup;
    if (brings.length === 0 || text === this.agreed) return true;
    return (await this.parts.extras.trust?.has(this.talk.root, text)) ?? false;
  }

  /**
   * In this mode Claude Code runs what a project's own settings say, without its usual "do you trust
   * this folder" question. So that question is asked here, before anything of the project's runs, and
   * again when it's about to start with a setup that changed since.
   */
  private async trustProject(): Promise<void> {
    if (this.projectSetup === 'leave-out' || (this.program?.running && !this.stale)) return;
    if (await this.mayUseSetup()) {
      this.projectSetup = 'use';
      return;
    }
    const { brings, text } = this.setup;
    const { trust } = this.parts.extras;
    const choice = await this.talk.ask(
      {
        title: "Use this project's own Claude Code setup?",
        detail: `The project comes with ${brings.join('; ')}. Say yes only if you trust where the project came from.`,
        risk: 'high',
        options: [
          { id: 'use', label: 'Use it', meaning: 'allow' },
          ...(trust ? [{ id: 'always', label: 'Always use it here', meaning: 'always' as const }] : []),
          { id: 'leave-out', label: 'Leave it out', meaning: 'deny' },
        ],
      },
      this.stopped.signal,
    );
    if (choice === 'always') await trust?.add(this.talk.root, text);
    if (choice === null) return;
    this.projectSetup = choice === 'use' || choice === 'always' ? 'use' : 'leave-out';
    if (this.projectSetup === 'use') this.agreed = text;
  }

  private async open(): Promise<void> {
    const { context, talk } = this;
    this.ready ??= await this.parts.prepare(context.agent, await context.key());
    const { file, env, secrets } = this.ready;
    this.bridge ??= await openBridge(this.parts.extras, context);
    this.door ??= await this.desk.open((question, gone) => this.permission(question, gone));
    const guide = this.bridge ? this.parts.extras.guide?.({ notes: context.wantsNotes() }) : undefined;

    // These hold secrets, and a command line can be read by every program of this account.
    this.papers = await mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-`));
    const servers: Json = {
      [DESK]: {
        type: 'http',
        url: this.door.url,
        headers: { Authorization: `Bearer ${this.door.secret}` },
        // Questions wait for a person, so practically no limit.
        timeout: 7 * 24 * 3600 * 1000,
      },
    };
    if (this.bridge) {
      const { name, command, args, env } = this.bridge;
      servers[name] = { type: 'stdio', command, args, env };
    }
    const config = path.join(this.papers, 'tools.json');
    await writeFile(config, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });

    const args = [
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json'],
      ...['--verbose', '--include-partial-messages'],
      ...['--permission-mode', this.mode],
      ...['--permission-prompt-tool', DESK_TOOL, '--mcp-config', config],
      // It can't show its question form here, so it asks in plain words.
      ...['--disallowedTools', 'AskUserQuestion'],
    ];
    if (this.bridge) args.push('--allowedTools', `mcp__${this.bridge.name}`);
    if (this.projectSetup === 'leave-out') args.push('--setting-sources', 'user');
    if (this.model && this.model !== 'default') args.push('--model', this.model);
    if (guide) {
      const words = path.join(this.papers, 'guide.txt');
      await writeFile(words, guide, { mode: 0o600 });
      args.push('--append-system-prompt-file', words);
    }
    // Saying hello or suggesting parts for a swarm isn't a conversation to find back later.
    if (/^(hello|plan)_/.test(context.sessionId)) args.push('--no-session-persistence');
    if (this.id) args.push('--resume', this.id);

    const program = await launch({
      file,
      args,
      cwd: talk.root,
      secrets,
      env: {
        ...env,
        // Everything it does belongs to the turn it was asked in.
        CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
        CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1',
      },
      onLine: (line) => this.hear(line),
    });
    this.program = program;
    this.stale = false;
    void program.ended.then(async () => {
      await this.queue;
      if (this.program !== program) return;
      for (const reply of this.replies.values()) reply(null);
      this.replies.clear();
      this.settle?.reject(this.whyItEnded(program));
    });

    const hello = await this.request({ subtype: 'initialize' }, this.parts.patience?.start ?? 45);
    await this.dropPapersSoon(program);
    if (!program.running) {
      await this.queue;
      throw this.whyItEnded(program);
    }
    this.learn(hello);
  }
  private whyItEnded(program: Running): AppError {
    const { trouble } = this;
    if (trouble) return this.explain(trouble);
    return stoppedByItself(this.name, program, this.withKey);
  }
  /** The files are read while it starts. Nothing later needs them. */
  private async dropPapersSoon(program: Running) {
    const { papers } = this;
    if (!papers) return;
    const drop = () => rm(papers, { recursive: true, force: true }).catch(() => {});
    if (!program.running) return drop();
    this.papersDrop = drop;
    void program.ended.then(drop);
  }
  private papersDrop: (() => Promise<void>) | null = null;

  private learn(answer: Json | null) {
    if (!answer) return;
    const models = Array.isArray(answer.models) ? (answer.models as Json[]) : [];
    if (models.length > 0) {
      this.models = models.flatMap((m) =>
        typeof m.value === 'string' ? [{ id: m.value, name: String(m.displayName ?? m.value) }] : [],
      );
      this.modes = models.some((m) => m.supportsAutoMode) ? [...MODES, AUTO] : MODES;
    }
    const account = answer.account as Json | undefined;
    const signedOut =
      account?.apiProvider === 'firstParty' && account.tokenSource === 'none' && !account.apiKeySource;
    if (signedOut) throw notSignedIn(this.name);
    const usual = models.some((m) => m.value === 'default') ? 'default' : undefined;
    this.context.uses?.({ model: this.model ?? usual, mode: this.mode });
  }

  /** Asks the program itself something. Null when it doesn't know the question. */
  private request(request: Json, seconds: number): Promise<Json | null> {
    const id = newId('ask');
    const { program } = this;
    if (!program?.running) return Promise.resolve(null);
    return within(
      new Promise<Json | null>((resolve) => {
        this.replies.set(id, resolve);
        void this.say({ type: 'control_request', request_id: id, request }).then((heard) => {
          if (!heard) resolve(null);
        });
      }),
      seconds * 1000,
      () => {
        if (request.subtype === 'initialize') throw tooSlow(this.name, seconds, program);
        return null;
      },
    ).finally(() => this.replies.delete(id));
  }
  private say(message: Json): Promise<boolean> {
    return this.program?.write(`${JSON.stringify(message)}\n`) ?? Promise.resolve(false);
  }

  async setModel(id: string): Promise<void> {
    if (id === this.model) return;
    this.model = id;
    // Taken along when it starts again, which happens with the next message.
    this.stale = true;
  }
  async setMode(id: string): Promise<void> {
    if (id === this.mode) return;
    if (!this.modes?.some((m) => m.id === id))
      throw new AppError('no-mode', "That way of working isn't there.");
    this.mode = id;
    this.stale = true;
  }

  async send(input: PromptInput): Promise<TurnResult> {
    if (this.closed) throw new AppError('ended', 'This conversation has ended.');
    this.stopped = new AbortController();
    this.trouble = null;
    const turn = this.run(input);
    this.turn = turn.catch(() => {});
    try {
      const result = await turn;
      this.talk.finish('done');
      return this.stopped.signal.aborted ? { reason: 'stopped' } : result;
    } catch (error) {
      this.talk.finish('failed');
      if (this.stopped.signal.aborted) return { reason: 'stopped' };
      const problem = fromProgram(this.name, error, this.withKey, this.ready?.secrets ?? []);
      if (problem.code === 'limit') return { reason: 'limit', message: problem.message };
      throw problem;
    } finally {
      this.settle = null;
      this.turn = null;
      this.blocks.clear();
      this.bases.clear();
      this.streamed.clear();
    }
  }
  private async run(input: PromptInput): Promise<TurnResult> {
    await this.trustProject();
    if (this.stopped.signal.aborted) return { reason: 'stopped' };
    if (this.stale) await this.leave();
    if (!this.program?.running) await this.openAgain();
    if (this.stopped.signal.aborted) return { reason: 'stopped' };
    const content: Json[] = [];
    for (const item of input.attach ?? []) {
      // The same words someone would type in the terminal to point at a file.
      if (item.kind === 'file') content.push({ type: 'text', text: `@${item.path}` });
    }
    const rest = { ...input, attach: input.attach?.filter((a) => a.kind !== 'file') };
    for (const { type, data } of input.pictures ?? []) {
      content.push({ type: 'image', source: { type: 'base64', media_type: type, data } });
    }
    const text = await promptText(this.context, rest);
    // It refuses a message with an empty text in it. A picture may come without words.
    if (text || content.length === 0) content.push({ type: 'text', text });
    const over = new Promise<TurnResult>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
    const heard = await this.say({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
    });
    if (!heard && this.program) await within(this.program.ended, 2000, () => null);
    const result = await over;
    if (!this.startedOver) return result;
    this.startedOver = false;
    const message = `${this.name} had to be started again, so it didn't know what was said before.`;
    return { ...result, message: result.message ?? message };
  }
  private async openAgain() {
    try {
      await this.open();
    } catch (error) {
      // It keeps old conversations for a while only. Better a fresh start than none.
      if (!this.id || !/no conversation found/i.test(`${this.trouble?.text}`)) throw error;
      this.id = null;
      this.trouble = null;
      this.startedOver = true;
      await this.open();
    }
  }
  private async leave() {
    const { program } = this;
    this.program = null;
    this.stale = false;
    await program?.end();
  }

  async stop(): Promise<void> {
    const { turn, program } = this;
    if (!turn) return;
    this.stopped.abort();
    const patience = (this.parts.patience?.stop ?? 5) * 1000;
    if (program?.running && this.settle) {
      // It says at the start whether it understands this. The other documented way is Ctrl+C.
      if (this.canInterrupt) void this.request({ subtype: 'interrupt' }, patience / 1000);
      else program.interrupt();
    }
    const settled = await within(
      turn.then(() => true),
      patience,
      () => false,
    );
    if (!settled) await program?.end(0);
    await turn;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopped.abort();
    await this.program?.end();
    this.door?.close();
    await this.bridge?.close().catch(() => {});
    if (this.papers) await rm(this.papers, { recursive: true, force: true }).catch(() => {});
  }

  private async permission(question: PermissionQuestion, gone: AbortSignal): Promise<PermissionAnswer> {
    const { talk, bridge } = this;
    const { tool, input, toolUseId } = question;
    const no = (message: string): PermissionAnswer => ({ behavior: 'deny', message });
    if (this.stopped.signal.aborted) return no('The person stopped this.');
    await this.queue;
    const kind = kindOf(tool, bridge?.name);
    const files = [fileOf(input), searchedIn(tool, input)].filter(Boolean);
    const away = files.filter((file) => talk.path(file) === null);
    const outside = away.length > 0;
    // The end of planning is a question for the person, whatever the rules on asking say.
    const planned = tool === 'ExitPlanMode';
    // It never asks about reading in the project by itself, so when it does, a rule of the person's own
    // or something unusual is behind it.
    const ours = Boolean(bridge && tool.startsWith(`mcp__${bridge.name}__`));
    const calm = ours || (['edit', 'think'].includes(kind) && !outside);
    // A yes to the command itself isn't one to running it with less protection.
    const command =
      typeof input.command === 'string'
        ? `${input.command}${input.dangerouslyDisableSandbox === true ? ' (outside its sandbox)' : ''}`
        : undefined;
    const all =
      kind === 'other' && Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : undefined;
    const title = titleOf(tool, input, talk, bridge?.name);
    const step =
      toolUseId && !QUIET.has(tool) ? talk.step(toolUseId, { kind, title, status: 'waiting' }) : undefined;
    const detail =
      command !== undefined
        ? command
        : typeof input.plan === 'string'
          ? input.plan
          : outside
            ? `${away.join(', ')} is outside the project.`
            : typeof input.url === 'string'
              ? input.url
              : all;
    const choice = await talk.ask(
      {
        title,
        detail,
        ...(planned
          ? {}
          : {
              toolId: step?.id,
              about: {
                kind,
                ...(files.length > 0 ? { paths: talk.reach(files) } : {}),
                ...(command !== undefined ? { command } : {}),
                ...(typeof input.url === 'string' ? { address: input.url } : {}),
                // A tool of a tool server has a name of its own to say yes to. For the rest, a title
                // is a few words about something longer.
                ...(tool.startsWith('mcp__') ? {} : { exact: JSON.stringify(input) }),
              },
            }),
        risk: calm ? 'low' : 'high',
        options: [
          { id: 'allow', label: planned ? 'Start building' : 'Allow', meaning: 'allow' },
          ...(planned ? [] : [{ id: 'always', label: 'Always allow this', meaning: 'always' as const }]),
          { id: 'deny', label: planned ? 'Keep planning' : "Don't allow", meaning: 'deny' },
        ],
      },
      AbortSignal.any([this.stopped.signal, gone]),
    );
    if (choice !== 'allow' && choice !== 'always') {
      if (toolUseId && step) talk.step(toolUseId, { status: 'failed' });
      return no(
        choice === null
          ? 'The person stopped this.'
          : "The person said no to this step. Don't try it another way. Ask what they'd like instead.",
      );
    }
    if (toolUseId && step)
      this.announce(talk.step(toolUseId, { status: 'running' }).edits.map((e) => e.path));
    return { behavior: 'allow' };
  }
  /** It writes files itself, so say whose change it is before it shows up on disk. */
  private announce(paths: string[]) {
    for (const file of paths) this.context.willChange(file);
  }

  // Everything it says, one JSON message per line.

  private hear(line: string) {
    if (!line.startsWith('{')) return;
    let message: Json;
    try {
      message = JSON.parse(line) as Json;
    } catch {
      return;
    }
    if (message.type === 'control_response') {
      const response = message.response as Json;
      const reply = this.replies.get(String(response.request_id));
      reply?.(response.subtype === 'success' ? ((response.response as Json | undefined) ?? {}) : null);
      return;
    }
    if (message.type === 'control_request') {
      // Nothing it could want this way is offered, so say so instead of leaving it waiting.
      const response = { subtype: 'error', request_id: message.request_id, error: 'Not supported here.' };
      void this.say({ type: 'control_response', response });
      return;
    }
    this.queue = this.queue
      .then(() => this.take(message))
      .catch((error) => console.error('[agents] a message was skipped', error));
  }
  private async take(message: Json): Promise<void> {
    switch (message.type) {
      case 'system':
        return this.system(message);
      case 'stream_event':
        if (message.parent_tool_use_id == null) await this.stream(message.event as Json);
        return;
      case 'assistant':
        return this.assistant(message);
      case 'user':
        return this.results(message);
      case 'result':
        return this.result(message);
    }
  }
  private system(message: Json) {
    const mode = message.permissionMode;
    // It leaves planning by itself once the plan is approved.
    if (mode !== this.mode && !this.stale && this.modes?.some((m) => m.id === mode)) {
      this.mode = String(mode);
      this.context.uses?.({ mode: this.mode });
    }
    if (message.subtype === 'init') {
      void this.papersDrop?.();
      this.papersDrop = null;
      this.canInterrupt =
        Array.isArray(message.capabilities) && message.capabilities.includes('interrupt_receipt_v1');
    } else if (message.subtype === 'api_retry') {
      this.talk.focus({ doing: 'think', title: "Its service didn't answer, so it's trying again" });
    }
  }

  private async stream(event: Json) {
    const index = Number(event.index ?? -1);
    if (event.type === 'message_start') {
      this.message = String((event.message as Json | undefined)?.id ?? '');
      this.blocks.clear();
    } else if (event.type === 'content_block_start') {
      const block = event.content_block as Json;
      this.streamed.add(this.message);
      this.blocks.set(index, {
        type: String(block.type),
        id: block.id as string | undefined,
        name: block.name as string | undefined,
        json: '',
        shownAt: 0,
      });
      if (block.type === 'text' && block.text) this.write('agent', String(block.text));
      if (block.type === 'tool_use') this.talk.finishText();
    } else if (event.type === 'content_block_delta') {
      const delta = event.delta as Json;
      if (delta.type === 'text_delta') this.write('agent', String(delta.text ?? ''));
      else if (delta.type === 'thinking_delta') this.write('thought', String(delta.thinking ?? ''));
      else if (delta.type === 'input_json_delta') {
        const block = this.blocks.get(index);
        if (block) {
          block.json += String(delta.partial_json ?? '');
          await this.typing(block, block.json.endsWith('"}'));
        }
      }
    } else if (event.type === 'content_block_stop') {
      const block = this.blocks.get(index);
      if (block?.type === 'text' || block?.type === 'thinking') this.talk.finishText();
    }
  }
  private write(type: 'agent' | 'thought', text: string) {
    this.talk.write(type, hideSecrets(text, this.ready?.secrets));
  }
  /** Shows a file while it's being written: the old text with the new part growing inside it. */
  private async typing(block: Block, last = false) {
    if (!block.name || !['Edit', 'Write'].includes(block.name)) return;
    const now = Date.now();
    if (!last && now - block.shownAt < 40) return;
    // Reading a long one again for every few letters would be a waste.
    if (block.json.length > 2000) block.shownAt = now;
    const parts = readPartialTexts(block.json);
    if (!parts.file_path?.whole) return;
    const file = this.talk.path(parts.file_path.text);
    if (!file) return;
    const { talk } = this;
    let draft: string | null = null;
    let base = '';
    if (block.basePath !== file) {
      block.basePath = file;
      block.base = talk.read(file);
      if (block.id) this.bases.set(block.id, block.base);
    }
    if (block.name === 'Write') draft = parts.content?.text ?? null;
    else if (parts.old_string?.whole && parts.new_string) {
      base = (await block.base) ?? '';
      draft = applyReplacement(base, parts.old_string.text, parts.new_string.text);
    }
    if (draft === null) return;
    block.shownAt = now;
    const lines =
      block.name === 'Write' ? { line: draft.split('\n').length, lines: 1 } : changedLines(base, draft);
    talk.focus({
      doing: 'edit',
      title: `${block.name === 'Write' ? 'Writing' : 'Editing'} ${talk.nameOf(file)}`,
      path: file,
      range: { start: { line: lines.line, column: 0 }, end: { line: lines.line + lines.lines, column: 0 } },
      draft,
    });
  }

  private async assistant(message: Json) {
    const body = message.message as Json;
    const content = Array.isArray(body.content) ? (body.content as Json[]) : [];
    const helper = message.parent_tool_use_id != null;
    if (typeof message.error === 'string') {
      // Its own words about a problem, not an answer.
      this.trouble = { kind: message.error, text: resultText(content) };
      return;
    }
    for (const block of content) {
      if (block.type === 'tool_use') await this.toolUse(block);
      else if (!helper && !this.streamed.has(String(body.id))) {
        if (block.type === 'text') this.write('agent', String(block.text ?? ''));
        else if (block.type === 'thinking') this.write('thought', String(block.thinking ?? ''));
        this.talk.finishText();
      }
    }
  }
  private async toolUse(block: Json) {
    const { talk, bridge } = this;
    const tool = String(block.name);
    const id = String(block.id);
    const input = (block.input ?? {}) as Json;
    if (this.plan(tool, id, input) || QUIET.has(tool)) return;
    const kind = kindOf(tool, bridge?.name);
    if (kind === 'note') this.notes.set(id, input);
    const file = talk.path(fileOf(input));
    const line = typeof input.offset === 'number' ? { line: input.offset } : {};
    const step = talk.step(id, {
      kind,
      title: titleOf(tool, input, talk, bridge?.name),
      // The question about it can be here first.
      status: talk.tool(id)?.status ?? 'running',
      places: file ? [{ path: file, ...line }] : [],
      edits: kind === 'edit' ? await editsOf(tool, input, talk, this.bases.get(id)) : [],
    });
    if (kind === 'edit' && file) this.announce([file, ...step.edits.map((e) => e.path)]);
  }
  /** Its to-do list, in both shapes it has had. */
  private plan(tool: string, id: string, input: Json): boolean {
    const word = (status: unknown) =>
      status === 'completed' ? 'done' : status === 'in_progress' ? 'doing' : ('todo' as const);
    if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
      this.talk.setPlan(
        (input.todos as Json[]).map((t) => ({ text: String(t.content), status: word(t.status) })),
      );
      return true;
    }
    if (tool === 'TaskCreate') this.tasks.set(`new:${id}`, { text: String(input.subject), status: 'todo' });
    else if (tool === 'TaskUpdate') {
      const task = this.tasks.get(String(input.taskId));
      if (!task) return true;
      if (input.status === 'deleted') this.tasks.delete(String(input.taskId));
      else {
        if (typeof input.subject === 'string') task.text = input.subject;
        if (input.status) task.status = word(input.status);
      }
    } else return false;
    this.talk.setPlan([...this.tasks.values()].map((t) => ({ ...t })));
    return true;
  }

  private async results(message: Json) {
    const { talk } = this;
    const content = (message.message as Json).content;
    if (!Array.isArray(content)) return;
    for (const block of content as Json[]) {
      if (block.type !== 'tool_result') continue;
      const id = String(block.tool_use_id);
      const waiting = this.tasks.get(`new:${id}`);
      if (waiting) {
        // "Task #3 created": from now on it's called 3.
        const number = /#?(\d+)/.exec(resultText(block.content))?.[1];
        this.tasks.delete(`new:${id}`);
        if (number) this.tasks.set(number, waiting);
        continue;
      }
      const step = talk.tool(id);
      if (!step) continue;
      const failed = block.is_error === true;
      const output = hideSecrets(resultText(block.content), this.ready?.secrets);
      this.announce(step.edits.map((e) => e.path));
      const edits = failed
        ? []
        : await Promise.all(
            step.edits.map(async (e) => ({ ...e, after: (await talk.read(e.path)) ?? e.after })),
          );
      // What a file says is on the screen already. What a command said isn't.
      const quiet = !failed && ['read', 'edit', 'note'].includes(step.kind);
      talk.step(id, { status: failed ? 'failed' : 'done', edits, ...(quiet || !output ? {} : { output }) });
      if (step.kind === 'note' && !failed) await talk.noted(id, this.notes.get(id));
    }
  }

  private result(message: Json) {
    const { settle } = this;
    if (typeof message.session_id === 'string' && message.num_turns !== 0) {
      this.id = message.session_id;
      this.context.remember?.(this.id);
    }
    const errors = Array.isArray(message.errors) ? message.errors.join(' ') : '';
    if (message.startup_failure_reason) {
      this.trouble = { kind: String(message.startup_failure_reason), text: errors };
      return;
    }
    // A late echo of something else it finished, not the answer to this message.
    if ((message.origin as Json | undefined)?.kind === 'task-notification') return;
    const total = Number(message.total_cost_usd ?? 0);
    const cost = Math.max(0, total - this.spent);
    this.spent = total;
    if (!settle) return;
    const used = (message.usage ?? {}) as Record<string, number | undefined>;
    const usage = {
      input:
        (used.input_tokens ?? 0) +
        (used.cache_creation_input_tokens ?? 0) +
        (used.cache_read_input_tokens ?? 0),
      output: used.output_tokens ?? 0,
      // With a plan nothing is charged per answer, so a price would only frighten.
      ...(this.withKey ? { costUsd: cost } : {}),
    };
    const why = String(message.terminal_reason ?? '');
    if (
      message.subtype === 'error_max_turns' ||
      message.subtype === 'error_max_budget_usd' ||
      why === 'max_turns'
    ) {
      settle.resolve({ reason: 'limit', message: `${this.name} reached its limit for one answer.`, usage });
    } else if (message.is_error === true || message.subtype !== 'success') {
      const words = String(message.result || errors);
      settle.reject(this.explain(this.trouble ?? { kind: 'unknown', text: words }));
    } else if (message.stop_reason === 'refusal') {
      settle.resolve({ reason: 'refused', message: `${this.name} declined to do this.`, usage });
    } else settle.resolve({ reason: 'done', usage });
  }

  private explain({ kind, text }: { kind: string; text: string }): AppError {
    const { name, withKey } = this;
    switch (kind) {
      case 'authentication_failed':
        return withKey ? refusedKey(name) : notSignedIn(name);
      case 'rate_limit':
        return new AppError('limit', hideSecrets(text) || `${name} reached a usage limit.`);
      case 'billing_error':
      case 'oauth_org_not_allowed':
      case 'account_on_hold':
        return new AppError('account', `Anthropic didn't accept this account: ${hideSecrets(text)}`);
      case 'overloaded':
      case 'server_error':
        return new AppError('busy', "Anthropic's service is busy right now.", 'Try again in a moment.');
      case 'model_not_found':
        return new AppError(
          'no-model',
          "This account can't use that model.",
          'Pick another one and try again.',
        );
    }
    return fromProgram(name, new Error(text || kind), withKey, this.ready?.secrets ?? []);
  }
}

/**
 * Blueprint's own small coding agent, for people who bring an API key or run a model on their own
 * computer. It reads and changes files with a few careful tools, and talks to nobody but the
 * provider the person chose.
 *
 * The desktop app passes in how to reach the network and how to run a command:
 *   keyDriver({ fetch, runner })
 */
import { AppError, type ChatItem, type ConnectedAgent, newId, type PromptInput } from '../../../shared';
import type { AgentDriver, DriverContext, DriverSession, TurnResult } from '../../ports';
import { OWN_KIND } from '../catalog';
import { troubleOf } from '../fix';
import { Desk } from './key/desk';
import { type Fetch, ProviderError, Stopped, withoutKeys } from './key/http';
import { LiveTyping } from './key/live';
import { Memory } from './key/memory';
import { messageFrom, systemPrompt } from './key/prompt';
import { connectionFor } from './key/providers';
import {
  type CommandRunner,
  checkInput,
  type Step,
  type Tool,
  toolsFor,
  touchedSince,
  type Workshop,
} from './key/tools';
import type { Connection, Heard, Model, Provider, Reply, ToolCall, ToolResult } from './key/types';

export interface KeyAgentOptions {
  /** Must come from the main process: the window can't reach the network. */
  fetch: Fetch;
  /** Left out where there is no shell, as in the browser preview. */
  runner?: CommandRunner;
  /** For tests: how to wait before trying again. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const LIST_FRESH = 10 * 60_000;
const ROUNDS_MOST = 100;
const TRIES = 5;
/** Longer than this isn't a pause anymore, so the person hears about it instead. */
const PAUSE_MOST = 90_000;

type Key = () => Promise<string | null>;

export function keyDriver(options: KeyAgentOptions): AgentDriver {
  /** Each agent's list of models, so a new conversation starts right away. */
  const lists = new Map<string, { at: number; models: Model[] }>();
  const nameOf = (agent: ConnectedAgent) => `${agent.id} ${agent.provider} ${agent.address ?? ''}`;

  const list = async (agent: ConnectedAgent, key: Key, signal: AbortSignal, fresh = false) => {
    const known = lists.get(nameOf(agent));
    if (known && !fresh && Date.now() - known.at < LIST_FRESH) return known.models;
    const { provider, connection } = connectionFor(agent, options.fetch, await key());
    const models = await provider.models(connection, signal);
    lists.set(nameOf(agent), { at: Date.now(), models });
    return models;
  };

  return {
    handles: (agent) => agent.kind === OWN_KIND,

    async start(context) {
      const session = new KeySession(context, options, (signal) => list(context.agent, context.key, signal));
      await session.prepare();
      return session;
    },

    async models(agent, key) {
      const models = await list(agent, key, AbortSignal.timeout(30_000), true);
      return models.map(({ id, name }) => ({ id, name }));
    },

    /** Lists the models, then really says hello, so a key without credit is noticed too. */
    async check(agent, key) {
      const signal = AbortSignal.timeout(120_000);
      try {
        const { provider, connection } = connectionFor(agent, options.fetch, await key());
        const models = await list(agent, key, signal, true);
        const model = chooseModel(provider, models, agent.model);
        await provider.ask(
          connection,
          {
            model,
            system: '',
            tools: [],
            messages: [{ role: 'person', text: 'Say hello in one word.' }],
            signal,
            brief: true,
          },
          () => {},
        );
        return {
          ok: true,
          message: `${provider.name} answered. It will use ${model.name}.`,
          ...(provider.id === 'ollama'
            ? {
                hint: 'Set the context length to 32k or more in Ollama, or it forgets the start of longer work.',
              }
            : {}),
        };
      } catch (error) {
        if (signal.aborted) {
          return {
            ok: false,
            message: `${agent.name} took too long to answer.`,
            hint: 'If the model runs on this computer, it may still be loading. Try again in a minute.',
          };
        }
        if (error instanceof AppError) return { ok: false, ...troubleOf(error) };
        return { ok: false, message: 'Something went wrong while saying hello.' };
      }
    },
  };
}

function chooseModel(provider: Provider, models: Model[], wanted: string | undefined): Model {
  if (wanted) return models.find((m) => m.id === wanted) ?? { id: wanted, name: wanted };
  const model = provider.pick(models);
  if (model) return model;
  throw new AppError(
    'no-model',
    provider.needsKey
      ? `This ${provider.name} key can't use any model.`
      : `${provider.name} has no model yet.`,
    provider.needsKey ? undefined : `Download one in ${provider.name} first.`,
  );
}

class KeySession implements DriverSession {
  models?: Array<{ id: string; name: string }>;
  private memory = new Memory();
  private desk: Desk;
  private seen = new Map<string, string>();
  private chosen: string | undefined;
  private lastModel = '';
  private notesSetting: string;
  private system = '';
  private tools: Tool[] = [];
  private controller: AbortController | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private context: DriverContext,
    private options: KeyAgentOptions,
    private list: (signal: AbortSignal) => Promise<Model[]>,
  ) {
    this.desk = new Desk(context.folder, context.root);
    this.notesSetting = context.wantsNotes();
    this.dress();
  }

  /** What it's told and its tools. They stay the same, unless the person changes a setting. */
  private dress() {
    this.system = systemPrompt(this.context, this.options.runner?.shell ?? null);
    this.tools = toolsFor(this.context, this.options.runner ?? null);
  }
  /** For the list of models. A slow or broken connection is for later, when there's something to say. */
  async prepare() {
    try {
      const models = await this.list(AbortSignal.timeout(5000));
      this.models = models.map(({ id, name }) => ({ id, name }));
      const { agent } = this.context;
      const { provider } = connectionFor(agent, this.options.fetch, await this.context.key());
      this.context.uses?.({ model: chooseModel(provider, models, agent.model).id });
    } catch {
      this.models = undefined;
    }
  }
  async setModel(id: string) {
    this.chosen = id;
  }
  async stop() {
    this.controller?.abort();
    await this.running?.catch(() => {});
  }
  async close() {
    await this.stop();
  }

  async send(input: PromptInput): Promise<TurnResult> {
    const controller = new AbortController();
    this.controller = controller;
    const turn = new Turn(this.context);
    const work = this.work(input, turn, controller.signal);
    this.running = work;
    try {
      return { ...(await work), usage: turn.usage() };
    } catch (error) {
      if (controller.signal.aborted || error instanceof Stopped) {
        this.memory.settle('The person stopped you before this was done.');
        return { reason: 'stopped', usage: turn.usage() };
      }
      this.memory.settle('Something went wrong before this was done.');
      return { ...explainFailure(error), usage: turn.usage() };
    } finally {
      turn.closeText();
      this.controller = null;
      this.running = null;
      this.context.focus(null);
    }
  }

  private async work(input: PromptInput, turn: Turn, signal: AbortSignal): Promise<TurnResult> {
    const { context, memory, desk } = this;
    if (context.wantsNotes() !== this.notesSetting) {
      this.notesSetting = context.wantsNotes();
      this.dress();
      memory.forgetReasoning();
    }
    const { provider, connection } = connectionFor(context.agent, this.options.fetch, await context.key());
    context.focus({ doing: 'think', title: 'Think it through' });
    const wanted = this.chosen ?? context.agent.model;
    const models = await this.list(signal).catch((error: unknown) => {
      // With a model chosen, the list is only nice to have.
      if (wanted && !signal.aborted) return [];
      throw error;
    });
    const model = chooseModel(provider, models, wanted);
    if (this.lastModel && this.lastModel !== model.id) memory.forgetReasoning();
    this.lastModel = model.id;

    memory.add({ role: 'person', text: await messageFrom(input, context, desk) });
    const live = new LiveTyping(context, desk);
    const before = new Map<string, Map<string, string>>();
    const noted = new Set<string>();
    const shop: Workshop = {
      context,
      desk,
      runner: this.options.runner ?? null,
      signal,
      seen: this.seen,
      outputMost: Math.min(
        60_000,
        Math.max(8_000, (model.room ?? (connection.local ? 32_000 : 128_000)) / 2),
      ),
      changed: (path) => memory.changed.add(path),
      noted: (symbolId) => symbolId && noted.add(symbolId),
      setPlan: (steps) => turn.plan(steps),
      aboutToChange: async (path) => {
        if (before.has(path)) return;
        const graph = await context.graph();
        const old = Object.values(graph.symbols).filter((s) => s.path === path);
        before.set(path, new Map(old.map((s) => [s.id, s.bodyHash])));
      },
    };

    let askedForNotes = false;
    let cutOff = 0;
    const circles = new Circles();
    for (let round = 0; round < ROUNDS_MOST; round++) {
      signal.throwIfAborted();
      if (round > 0) context.focus({ doing: 'think', title: 'Think it through' });
      const reply = await this.ask({ provider, connection, model }, turn, live, signal, askedForNotes);
      turn.count(reply);
      const { message, stop } = reply;

      if (stop === 'refused') {
        turn.dropCalls();
        memory.add({ role: 'agent', text: message.text || '(declined)', calls: [] });
        return {
          reason: 'refused',
          message: `${provider.name} declined this request.${reply.why ? ` It said: ${reply.why}` : ''} Try asking in another way, or for a smaller part.`,
        };
      }
      if (stop === 'length' || stop === 'full') {
        // What it was writing got cut in half, so none of it can be trusted.
        turn.dropCalls();
        memory.add({ role: 'agent', text: message.text || '(cut off)', calls: [] });
        if (++cutOff > 3)
          return { reason: 'limit', message: 'Its answers kept getting too long. Ask for a smaller part.' };
        if (stop === 'full') memory.tooMuch(this.extra());
        memory.add({
          role: 'person',
          text: '[Your last message was cut off because it was too long, and none of its tools ran. Go on in smaller steps: write long files in parts.]',
        });
        continue;
      }
      // Providers don't take an empty answer back.
      const empty = message.calls.length === 0 && message.text.trim() === '';
      memory.add(empty ? { role: 'agent', text: '(done)', calls: [] } : message);
      if (message.calls.length === 0) {
        if (askedForNotes || context.wantsNotes() !== 'always') return { reason: 'done' };
        const missing = await this.withoutNotes(before, noted);
        if (missing.length === 0) return { reason: 'done' };
        askedForNotes = true;
        memory.add({
          role: 'person',
          text: `[Before you finish: ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no note yet. Leave one with leave_note on each that somebody could wonder about later. The person has already seen your last message, so don't write anything else.]`,
        });
        continue;
      }
      const results: ToolResult[] = [];
      try {
        for (const call of message.calls) {
          const result = await this.use(call, shop, turn, connection.key);
          results.push(result);
          if (circles.count(call, result) >= 5) {
            throw new AppError(
              'circles',
              'It kept doing the same thing without getting further, so it was stopped.',
            );
          }
        }
      } finally {
        // Every call gets an answer, also after a stop, or the next message would be refused.
        for (const call of message.calls.slice(results.length)) {
          results.push({
            id: call.id,
            name: call.name,
            text: 'This was stopped before it was done.',
            failed: true,
          });
        }
        memory.add({ role: 'results', results });
      }
    }
    return {
      reason: 'limit',
      message: `It took ${ROUNDS_MOST} steps without finishing, so it stopped to check with you. Say "go on" to let it continue.`,
    };
  }

  /** Characters sent with every request besides the conversation. */
  private extra() {
    return this.system.length + JSON.stringify(this.tools.map((t) => t.spec)).length;
  }

  /** One question to the provider, with patience when it's busy. */
  private async ask(
    to: { provider: Provider; connection: Connection; model: Model },
    turn: Turn,
    live: LiveTyping,
    signal: AbortSignal,
    quiet: boolean,
  ): Promise<Reply> {
    const { memory } = this;
    const { provider, connection, model } = to;
    const extra = this.extra();
    let shortened = 0;
    let forgot = false;
    for (let attempt = 1; ; attempt++) {
      memory.fit(model.room, connection.local, extra, provider);
      const sent = memory.sentSize(extra);
      try {
        const reply = await provider.ask(
          connection,
          {
            model,
            system: this.system,
            tools: this.tools.map((t) => t.spec),
            messages: memory.messages,
            signal,
          },
          (event) => this.hear(event, turn, live, quiet),
        );
        turn.closeText();
        memory.learn(reply.usage.input, sent);
        return reply;
      } catch (error) {
        turn.startOver();
        if (signal.aborted || !(error instanceof ProviderError)) throw error;
        if (error.trouble === 'too-long' && shortened++ < 3) {
          memory.tooMuch(extra);
          attempt--;
          continue;
        }
        if (error.trouble === 'refused' && !forgot && provider.bindsHistory && memory.forgetReasoning()) {
          // Hidden reasoning can stop being valid. Without it the same question is fine.
          forgot = true;
          attempt--;
          continue;
        }
        const again = error.trouble === 'busy' || (error.trouble === 'network' && !connection.local);
        const pause =
          error.waitMs ?? Math.min(30_000, 1000 * 2 ** (attempt - 1)) * (0.75 + Math.random() / 2);
        if (!again || attempt >= TRIES || pause > PAUSE_MOST) {
          if (error.trouble === 'busy' && pause > PAUSE_MOST) {
            throw new ProviderError(
              'busy',
              `${error.message} It asks to wait ${inWords(pause)}. Try again then.`,
            );
          }
          if (again) throw new ProviderError(error.trouble, `${error.message} Tried ${attempt} times.`);
          throw error;
        }
        const step = turn.step('other', `Wait for ${provider.name}`);
        step.update({ output: `${error.message} Trying again in ${inWords(pause)}.`, status: 'waiting' });
        try {
          await (this.options.wait ?? wait)(pause, signal);
          step.update({ status: 'done' });
        } catch (stop) {
          step.update({ status: 'failed' });
          throw stop;
        }
      }
    }
  }

  private hear(event: Heard, turn: Turn, live: LiveTyping, quiet: boolean) {
    if (event.type === 'text') {
      if (!quiet) turn.text('agent', event.text);
    } else if (event.type === 'thought') turn.text('thought', event.text);
    else {
      turn.closeText();
      const tool = this.tools.find((t) => t.spec.name === event.name);
      if (event.name !== 'update_plan') turn.typing(event, tool);
      live.show(event.id, event.name, event.raw);
    }
  }

  private async use(call: ToolCall, shop: Workshop, turn: Turn, key: string | null): Promise<ToolResult> {
    shop.signal.throwIfAborted();
    const answer = (text: string, failed: boolean): ToolResult => ({
      id: call.id,
      name: call.name,
      text: withoutKeys(text, key),
      failed,
    });
    const tool = this.tools.find((t) => t.spec.name === call.name);
    const step = tool?.kind === 'think' ? SILENT : withoutKeysIn(turn.stepFor(call, tool), key);
    const fail = (text: string) => {
      step.update({ status: 'failed', output: withoutKeys(text, key) });
      return answer(text, true);
    };
    if (!tool)
      return fail(
        `There is no tool called ${call.name}. You have: ${this.tools.map((t) => t.spec.name).join(', ')}.`,
      );
    if (!call.input) {
      return fail(
        `Nothing was done: the arguments weren't valid JSON. Send them again. You sent: ${call.raw.slice(0, 500)}`,
      );
    }
    const checked = checkInput(tool.spec, call.input);
    if ('problem' in checked) return fail(`Nothing was done: ${checked.problem}`);
    step.update({ title: tool.title(checked.input), status: 'running' });
    try {
      const { text, failed } = await tool.run(shop, checked.input, step);
      if (failed && tool.kind !== 'run') return fail(text);
      step.update({ status: failed ? 'failed' : 'done' });
      return answer(text, failed);
    } catch (error) {
      if (shop.signal.aborted || error instanceof Stopped) {
        step.update({ status: 'failed' });
        throw new Stopped();
      }
      return fail(error instanceof Error ? error.message : 'That did not work.');
    }
  }

  /** Functions it added or really changed in this turn, without a note from it. */
  private async withoutNotes(
    before: Map<string, Map<string, string>>,
    noted: Set<string>,
  ): Promise<string[]> {
    if (before.size === 0) return [];
    const graph = await this.context.graph();
    return [...before]
      .flatMap(([path, old]) => touchedSince(graph, path, old).map((s) => ({ ...s, path })))
      .filter((s) => !noted.has(s.id))
      .slice(0, 8)
      .map((s) => `${s.name} in ${s.path}`);
  }
}

/** Everything the person sees of one turn. */
class Turn {
  private open: { id: string; at: string; type: 'agent' | 'thought'; text: string; saidAt: number } | null =
    null;
  private steps = new Map<string, Step>();
  private planId = newId('i');
  private planAt = now();
  private input = 0;
  private output = 0;
  private cost: number | undefined;
  /** What this attempt put on screen, to take over when it has to be tried again. */
  private reuse: Array<{ id: string; at: string; type: 'agent' | 'thought' }> = [];
  private shown: Array<{ id: string; at: string; type: 'agent' | 'thought' }> = [];

  constructor(private context: DriverContext) {}

  count({ usage }: Reply) {
    this.input += usage.input;
    this.output += usage.output;
    if (usage.costUsd !== undefined) this.cost = (this.cost ?? 0) + usage.costUsd;
    this.shown = [];
    this.reuse = [];
  }
  usage(): TurnResult['usage'] {
    if (this.input + this.output === 0) return undefined;
    return {
      input: this.input,
      output: this.output,
      ...(this.cost === undefined ? {} : { costUsd: this.cost }),
    };
  }

  text(type: 'agent' | 'thought', more: string) {
    if (this.open && this.open.type !== type) this.closeText();
    if (!this.open) {
      // Blank lines before the first word would make an empty entry.
      if (more.trim() === '') return;
      const old = this.reuse.findIndex((r) => r.type === type);
      const place = old === -1 ? { id: newId('i'), at: now(), type } : this.reuse.splice(old, 1)[0];
      if (!place) return;
      this.shown.push(place);
      this.open = { ...place, text: '', saidAt: 0 };
    }
    this.open.text += more;
    if (Date.now() - this.open.saidAt < 30) return;
    this.open.saidAt = Date.now();
    this.sayText(true);
  }
  private sayText(streaming: boolean) {
    if (!this.open) return;
    const { id, at, type, text } = this.open;
    this.context.say({ id, at, type, text: streaming ? text.trimStart() : text.trim(), streaming });
  }
  closeText() {
    this.sayText(false);
    this.open = null;
  }
  /** The connection broke halfway. The next attempt writes over what this one had. */
  startOver() {
    this.closeText();
    this.reuse = this.shown;
    this.shown = [];
    this.dropCalls();
  }

  plan(steps: Extract<ChatItem, { type: 'plan' }>['steps']) {
    this.context.say({ id: this.planId, at: this.planAt, type: 'plan', steps });
  }

  step(kind: Extract<ChatItem, { type: 'tool' }>['kind'], title: string): Step {
    let item: Extract<ChatItem, { type: 'tool' }> = {
      id: newId('i'),
      at: now(),
      type: 'tool',
      kind,
      title,
      status: 'running',
      places: [],
      edits: [],
    };
    this.context.say(item);
    return {
      id: item.id,
      update: (patch) => {
        const ended = patch.status === 'done' || patch.status === 'failed';
        item = { ...item, ...patch, ...(ended ? { endedAt: now() } : {}) };
        this.context.say(item);
      },
    };
  }
  private titles = new Map<string, string>();
  /** A tool whose arguments are still arriving. */
  typing(call: { id: string; name: string; raw: string }, tool: Tool | undefined) {
    const title = tool ? tool.title(readClosed(call.raw)) : call.name;
    const step = this.steps.get(call.id);
    if (!step) {
      this.steps.set(call.id, this.step(tool?.kind ?? 'other', title));
    } else if (this.titles.get(call.id) !== title) step.update({ title });
    this.titles.set(call.id, title);
  }
  stepFor(call: ToolCall, tool: Tool | undefined): Step {
    const known = this.steps.get(call.id);
    this.steps.delete(call.id);
    return known ?? this.step(tool?.kind ?? 'other', tool ? tool.title(call.input ?? {}) : call.name);
  }
  /** Calls that were announced but will never run. */
  dropCalls() {
    for (const step of this.steps.values())
      step.update({ status: 'failed', output: 'This was cut off before it ran.' });
    this.steps.clear();
  }
}

/** What a command prints can hold the key too, for example when it lists the computer's settings. */
const withoutKeysIn = (step: Step, key: string | null): Step => ({
  id: step.id,
  update: (patch) =>
    step.update(patch.output === undefined ? patch : { ...patch, output: withoutKeys(patch.output, key) }),
});
const SILENT: Step = { id: 'silent', update: () => {} };
const now = () => new Date().toISOString();

/** Finished top-level texts at the start of half-written arguments: enough for a title. */
function readClosed(raw: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [, key, value] of raw.slice(0, 1000).matchAll(/"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    if (!key || key in out) continue;
    try {
      out[key] = JSON.parse(`"${value}"`) as unknown;
    } catch {
      // It'll be complete later.
    }
  }
  return out;
}

/** Notices when the same thing is done again and again with the same result. */
class Circles {
  private last = '';
  private times = 0;
  count(call: ToolCall, result: ToolResult): number {
    const key = `${call.name} ${call.raw} ${result.text}`;
    this.times = key === this.last ? this.times + 1 : 1;
    this.last = key;
    if (this.times >= 3) result.text += "\n[You've done exactly this several times now. Do something else.]";
    return this.times;
  }
}

function explainFailure(error: unknown): TurnResult {
  if (error instanceof ProviderError) {
    const limit = error.trouble === 'credit' || error.trouble === 'busy';
    return { reason: limit ? 'limit' : 'failed', ...troubleOf(error) };
  }
  if (error instanceof AppError) {
    return { reason: 'failed', ...troubleOf(error) };
  }
  // Something of ours. The details could hold anything, so they stay out of the conversation.
  return { reason: 'failed', message: 'Something went wrong on our side. Send your message again.' };
}

function inWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  return `about ${Math.round(minutes / 60)} hours`;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const quit = () => {
      clearTimeout(timer);
      reject(new Stopped());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', quit);
      resolve();
    }, ms);
    signal.addEventListener('abort', quit, { once: true });
    if (signal.aborted) quit();
  });
}

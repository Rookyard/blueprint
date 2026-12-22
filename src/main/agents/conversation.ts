/**
 * What every driver needs to turn a program's own way of talking into Blueprint's: streamed text that
 * grows in place, one entry per tool step, paths inside the project, and what the agent is on now.
 */
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSymbol } from '../../core/agents/drivers/blueprint-tools';
import { textOf } from '../../core/files/text';
import { toText } from '../../core/platform';
import type { AskInput, DriverContext } from '../../core/ports';
import {
  AppError,
  baseName,
  type ChatItem,
  type Focus,
  nameOfSymbol,
  newId,
  type ProjectPath,
  type PromptInput,
  type Range,
  type SymbolId,
  type ToolKind,
  toProjectPath,
} from '../../shared';
import type { Trust } from './trust';

export type ToolItem = Extract<ChatItem, { type: 'tool' }>;
type TextItem = Extract<ChatItem, { type: 'agent' | 'thought' }>;
type PlanItem = Extract<ChatItem, { type: 'plan' }>;

/** The part of the tools bridge (`src/bridge`) that drivers need. */
export interface ToolsBridge {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  close(): Promise<void>;
}
/** What the app adds to the programs it runs. All of it can be missing. */
export interface Extras {
  /** Lets the agent leave notes and look at the blueprint. */
  bridge?: (context: DriverContext) => Promise<ToolsBridge>;
  /** A few words about those tools, for the start of a conversation. */
  guide?: (settings: { notes: 'always' | 'when-asked' | 'off' }) => string;
  version?: string;
  /** Remembers which projects' own setup may be used. Without it, that's asked every time. */
  trust?: Trust;
}
/** The bridge is a nice extra: a conversation goes on without it when it can't start. */
export async function openBridge(extras: Extras, context: DriverContext): Promise<ToolsBridge | null> {
  if (!extras.bridge || context.wantsNotes() === 'off') return null;
  try {
    return await extras.bridge(context);
  } catch (error) {
    console.error('[agents] the notes tool did not start', error);
    return null;
  }
}

const now = () => new Date().toISOString();
/** Longest output of one step that is kept. The end matters most, and the start says what it was. */
const OUTPUT_MOST = 200_000;
/** Nobody reads a longer file in a conversation, and it all has to fit in memory. */
const TEXT_MOST = 32 * 1024 * 1024;
export function trimOutput(text: string): string {
  if (text.length <= OUTPUT_MOST) return text;
  const part = OUTPUT_MOST / 2;
  return `${text.slice(0, part)}\n\n(${text.length - OUTPUT_MOST} characters left out)\n\n${text.slice(-part)}`;
}

/** An absolute path, or a `file:` address, as a project path. Null when it's outside the project. */
export function insideProject(root: string, given: string): ProjectPath | null {
  const inside = under(root, given);
  if (inside !== null) return inside;
  // Some programs say where the folder really is, when it was opened through a link or a short name.
  const real = realRoot(root);
  return real === root ? null : under(real, given);
}
const realRoots = new Map<string, string>();
function realRoot(root: string): string {
  let real = realRoots.get(root);
  if (real === undefined) {
    try {
      real = realpathSync.native(root);
    } catch {
      return root;
    }
    realRoots.set(root, real);
  }
  return real;
}
function under(root: string, given: string): ProjectPath | null {
  const flat = (text: string) =>
    text
      .replace(/^\\\\\?\\/, '')
      .replace(/\\/g, '/')
      .replace(/\/+$/, '');
  const windows = /^[a-z]:|^\/\//i.test(flat(root));
  let file = given;
  if (/^file:/i.test(file)) {
    try {
      file = fileURLToPath(file, { windows });
    } catch {
      return null;
    }
  }
  const fold = (text: string) => (windows ? text.toLowerCase() : text);
  const base = flat(root);
  let path = flat(file);
  // Git Bash writes C:\work as /c/work.
  if (windows && /^\/[a-z](\/|$)/i.test(path)) path = `${path[1]}:${path.slice(2)}`;
  const absolute = path.startsWith('/') || /^[a-z]:/i.test(path);
  let relative: string;
  if (!absolute) relative = path;
  else if (fold(path) === fold(base)) return '';
  else if (fold(path).startsWith(`${fold(base)}/`)) relative = path.slice(base.length + 1);
  else return null;
  try {
    return toProjectPath(relative);
  } catch {
    return null;
  }
}

/** Where a project path really is, when a link in it leads out of the project. Null when it stays. */
export function leadsTo(root: string, inside: ProjectPath): string | null {
  // A copy of the project shares its packages with the real one, through a link of ours.
  if (inside.split('/')[0] === 'node_modules') return null;
  const full = path.join(root, inside);
  for (let at = full; at.length >= root.length; at = path.dirname(at)) {
    try {
      const real = realpathSync.native(at);
      const stays = insideProject(realpathSync.native(root), real) !== null;
      return stays ? null : path.join(real, full.slice(at.length));
    } catch {
      // Not there yet. The folder it would go into decides.
    }
  }
  return null;
}

/** Replaces text the way the common edit tools do. Null when the old text isn't there. */
export function applyReplacement(text: string, old: string, next: string, all = false): string | null {
  if (old === '') return text === '' ? next : null;
  if (all) return text.includes(old) ? text.split(old).join(next) : null;
  let at = text.indexOf(old);
  let from = old;
  let to = next;
  if (at === -1 && text.includes('\r\n')) {
    // Agents see and send plain line breaks, also for files with Windows ones.
    from = old.replace(/\r?\n/g, '\r\n');
    to = next.replace(/\r?\n/g, '\r\n');
    at = text.indexOf(from);
  }
  return at === -1 ? null : text.slice(0, at) + to + text.slice(at + from.length);
}

/** Where two versions first differ, as a line, and how many lines are new there. */
export function changedLines(before: string, after: string): { line: number; lines: number } {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < b.length - start && end < a.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return { line: Math.min(start + 1, Math.max(b.length, 1)), lines: Math.max(1, b.length - start - end) };
}

export class Conversation {
  readonly root: string;
  private open: TextItem | null = null;
  private tools = new Map<string, ToolItem>();
  private plan: PlanItem | null = null;
  private looking = 0;

  constructor(readonly context: DriverContext) {
    if (!context.root) {
      throw new AppError(
        'preview',
        "The preview can't run programs.",
        'Use the installed app for this agent.',
      );
    }
    this.root = context.root;
  }

  /** Adds to the text that's being written. Another kind of entry in between starts a new one. */
  write(type: 'agent' | 'thought', text: string) {
    if (!text) return;
    if (this.open && this.open.type !== type) this.finishText();
    let item: TextItem;
    if (this.open) item = { ...this.open, text: this.open.text + text };
    else {
      // An entry that starts with empty lines looks broken.
      const first = text.replace(/^\s*\n/, '');
      if (!first) return;
      item = { id: newId('i'), at: now(), type, text: first, streaming: true };
    }
    this.open = item;
    this.context.say(item);
    if (type === 'thought') this.context.focus({ doing: 'think', title: 'Thinking' });
  }
  finishText() {
    if (!this.open) return;
    this.context.say({ ...this.open, text: this.open.text.trimEnd(), streaming: false });
    this.open = null;
  }

  tool(id: string): ToolItem | undefined {
    return this.tools.get(id);
  }
  /** Adds a step, or changes the one with this id. */
  step(id: string, patch: Partial<Omit<ToolItem, 'id' | 'at' | 'type'>>): ToolItem {
    this.finishText();
    const old = this.tools.get(id);
    const item: ToolItem = {
      ...(old ?? {
        id: newId('i'),
        at: now(),
        type: 'tool',
        kind: 'other',
        title: 'Working',
        status: 'running',
        places: [],
        edits: [],
      }),
      ...patch,
    };
    if (item.output !== undefined) item.output = trimOutput(item.output);
    const over = item.status === 'done' || item.status === 'failed';
    if (over && !item.endedAt) item.endedAt = now();
    this.tools.set(id, item);
    this.context.say(item);
    if (!over) this.focusOn(item);
    return item;
  }
  /** Notes name their function. Once one is written, its step can point there instead of at the file. */
  async noted(id: string, about: Record<string, unknown> | undefined): Promise<void> {
    const path = typeof about?.path === 'string' ? this.path(about.path) : null;
    if (!path || typeof about?.function !== 'string') return;
    try {
      const { nameRange } = findSymbol(await this.context.graph(), path, about.function);
      if (this.tools.has(id)) this.step(id, { places: [{ path, line: nameRange.start.line }] });
    } catch {
      // Not in the blueprint, so the file has to do.
    }
  }
  /** Steps that never reported back, because the turn was stopped or the program died. */
  finish(status: 'done' | 'failed') {
    this.finishText();
    for (const [id, item] of this.tools) {
      if (item.status === 'running' || item.status === 'waiting') this.step(id, { status });
    }
    this.tools.clear();
    this.plan = null;
    this.looking++;
    this.context.focus(null);
  }
  setPlan(steps: PlanItem['steps']) {
    if (steps.length === 0) return;
    this.finishText();
    this.plan = { id: this.plan?.id ?? newId('i'), at: this.plan?.at ?? now(), type: 'plan', steps };
    this.context.say(this.plan);
  }

  /** Points "watch your agent build" at the step, and at the function inside it when that's known. */
  private focusOn(item: ToolItem) {
    const edit = item.edits.at(-1);
    const place = edit ? undefined : item.places.at(-1);
    const path = edit?.path ?? place?.path;
    const change = edit ? changedLines(edit.before ?? '', edit.after) : undefined;
    const line = change?.line ?? place?.line;
    this.focus({
      doing: item.kind,
      title: item.title,
      path,
      range: line
        ? { start: { line, column: 0 }, end: { line: line + (change?.lines ?? 1), column: 0 } }
        : undefined,
    });
  }
  focus(focus: Omit<Focus, 'sessionId' | 'agentId' | 'at'>) {
    const turn = ++this.looking;
    this.context.focus(focus);
    const { path, range } = focus;
    if (!path || !range || focus.symbolId) return;
    // Finding the function can take a moment, and must not point back at something that's over.
    void this.symbolAt(path, range).then((symbolId) => {
      if (symbolId && turn === this.looking) this.context.focus({ ...focus, symbolId });
    });
  }
  async symbolAt(path: ProjectPath, range: Range): Promise<SymbolId | undefined> {
    try {
      const graph = await this.context.graph();
      let best: { id: SymbolId; lines: number } | undefined;
      for (const id of graph.files[path]?.symbols ?? []) {
        const symbol = graph.symbols[id];
        if (!symbol || symbol.kind === 'file') continue;
        const { start, end } = symbol.range;
        if (start.line > range.start.line || end.line < range.start.line) continue;
        const lines = end.line - start.line;
        if (!best || lines <= best.lines) best = { id, lines };
      }
      return best?.id;
    } catch {
      return undefined;
    }
  }

  path(given: string): ProjectPath | null {
    return insideProject(this.root, given);
  }
  /** Paths the way the asking rules read them: from the project's folder, or in full when outside it. */
  reach(given: string[]): string[] {
    return given.flatMap((file) => {
      const inside = this.path(file);
      if (inside !== null) return inside ? [leadsTo(this.root, inside) ?? inside] : [];
      if (!/^file:/i.test(file)) return [file];
      try {
        return [fileURLToPath(file, { windows: /^[a-z]:|^\\\\/i.test(this.root) })];
      } catch {
        return ['..'];
      }
    });
  }
  /** "steep.ts" for a project file, the whole path for anything outside. */
  nameOf(given: string): string {
    const path = this.path(given);
    return path === '' ? 'the project' : path === null ? given : baseName(path);
  }
  /** Shortens the paths in a sentence: known ones to their name, others to where they are in the project. */
  shortPaths(text: string, known: string[] = []): string {
    let clean = text;
    for (const path of known) if (path.length > 1) clean = clean.replaceAll(path, () => this.nameOf(path));
    for (const root of [this.root, this.root.replace(/\\/g, '/')]) {
      clean = clean.replaceAll(`${root}\\`, '').replaceAll(`${root}/`, '');
    }
    return clean;
  }
  async read(path: ProjectPath): Promise<string | null> {
    const bytes = await this.context.folder.read(path, TEXT_MOST).catch(() => null);
    return bytes ? (textOf(bytes) ?? toText(bytes)) : null;
  }

  /** Asks, unless the turn is stopped first. Null means "stopped". */
  async ask(input: AskInput, stopped: AbortSignal): Promise<string | null> {
    if (stopped.aborted) return null;
    this.finishText();
    return new Promise((resolve, reject) => {
      const stop = () => resolve(null);
      stopped.addEventListener('abort', stop, { once: true });
      this.context
        .ask(input)
        .then(resolve, reject)
        .finally(() => stopped.removeEventListener('abort', stop));
    });
  }
}

export const toolVerb: Record<ToolKind, string> = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Remove',
  move: 'Move',
  search: 'Search',
  run: 'Run',
  think: 'Think',
  fetch: 'Fetch',
  note: 'Leave a note',
  other: 'Use',
};

/** What the person wrote and attached, as plain text any agent understands. */
export async function promptText(context: DriverContext, input: PromptInput): Promise<string> {
  const parts: string[] = [];
  for (const item of input.attach ?? []) {
    if (item.kind === 'file') parts.push(`Look at the file ${item.path}.`);
    else if (item.kind === 'selection') {
      const { start, end } = item.range;
      const last = end.column === 0 && end.line > start.line ? end.line - 1 : end.line;
      parts.push(`This is about lines ${start.line} to ${last} of ${item.path}:\n${fence(item.text)}`);
    } else if (item.kind === 'symbol') {
      const symbol = await context
        .graph()
        .then((graph) => graph.symbols[item.symbolId])
        .catch(() => undefined);
      const path = symbol?.path ?? item.symbolId.split('#')[0] ?? '';
      const where = symbol ? `lines ${symbol.range.start.line} to ${symbol.range.end.line} of ${path}` : path;
      parts.push(`This is about ${symbol?.name ?? nameOfSymbol(item.symbolId)}, in ${where}.`);
    }
  }
  return parts.length > 0 ? `${parts.join('\n\n')}\n\n${input.text}` : input.text;
}
function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const marks = '`'.repeat(longest + 1);
  return `${marks}\n${text}\n${marks}`;
}

/** Resolves to `fallback` when the work takes too long. The work itself goes on. */
export function within<T, F>(work: Promise<T>, ms: number, fallback: () => F): Promise<T | F> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        resolve(fallback());
      } catch (error) {
        reject(error);
      }
    }, ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

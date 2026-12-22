/** What our own agent can do in a project, and what the person sees while it does it. */
import {
  baseName,
  type ChatItem,
  nameOfSymbol,
  type ProjectGraph,
  type ProjectPath,
  type Range,
  type SymbolId,
  type ToolKind,
} from '../../../../shared';
import type { AskInput, DriverContext } from '../../../ports';
import {
  type BlueprintContext,
  blueprintTools,
  findSymbol,
  runBlueprintTool,
  type ToolAnswer,
  type ToolSpec,
} from '../blueprint-tools';
import { type Desk, looksPrivate, type TextFile } from './desk';
import { Stopped } from './http';

type ToolItem = Extract<ChatItem, { type: 'tool' }>;
type PlanStep = Extract<ChatItem, { type: 'plan' }>['steps'][number];
type Input = Record<string, unknown>;

/** Runs a command in the project's folder. Passed in by the desktop app. */
export interface CommandRunner {
  /** What reads the command, so the agent writes the right kind: "PowerShell", "cmd.exe", "sh". */
  shell: string;
  run(
    command: string,
    options: { cwd: string; signal: AbortSignal; timeoutMs: number; onOutput(text: string): void },
  ): Promise<{ code: number | null; timedOut: boolean }>;
}

export interface Workshop {
  context: DriverContext;
  desk: Desk;
  runner: CommandRunner | null;
  signal: AbortSignal;
  /** Text of files as the agent last saw them. */
  seen: Map<ProjectPath, string>;
  /** Called right before the first change to a file. */
  aboutToChange(path: ProjectPath): Promise<void>;
  changed(path: ProjectPath): void;
  noted(symbolId: SymbolId | null): void;
  setPlan(steps: PlanStep[]): void;
  /** Characters of tool output that make sense for this model. */
  outputMost: number;
}
/** One line in the conversation for one use of a tool. */
export interface Step {
  id: string;
  update(patch: Partial<Pick<ToolItem, 'title' | 'status' | 'places' | 'edits' | 'output'>>): void;
}

interface Tool {
  spec: ToolSpec;
  kind: ToolKind;
  /** May be called with half of the arguments, while they're still being written. */
  title(input: Input): string;
  run(shop: Workshop, input: Input, step: Step): Promise<ToolAnswer>;
}

const ok = (text: string): ToolAnswer => ({ text, failed: false });
const bad = (text: string): ToolAnswer => ({ text, failed: true });
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const file = (input: Input, fallback = 'a file') => baseName(str(input.path)) || fallback;

const spec = (
  name: string,
  description: string,
  properties: ToolSpec['input']['properties'],
  required: string[],
): ToolSpec => ({
  name,
  description,
  input: { type: 'object', properties, required, additionalProperties: false },
});
const pathProperty = {
  type: 'string',
  description: 'From the project folder, with forward slashes: src/cart.ts',
};

const listFiles: Tool = {
  kind: 'search',
  spec: spec(
    'list_files',
    'Lists the files in the project or in one folder. Leaves out what git ignores.',
    { folder: { type: 'string', description: 'Leave out for the whole project.' } },
    [],
  ),
  title: (input) => (str(input.folder) ? `List files in ${str(input.folder)}` : 'List files'),
  async run({ desk, signal }, input) {
    const folder = str(input.folder).trim() ? desk.path(str(input.folder)) : '';
    if (folder !== '' && (await desk.folder.stat(folder))?.kind !== 'folder') {
      return bad(`There is no folder ${folder}.`);
    }
    const files = await desk.files(folder, signal);
    if (files.length === 0) return ok('There are no files here.');
    return ok(describeFiles(files));
  },
};

const readFile: Tool = {
  kind: 'read',
  spec: spec(
    'read_file',
    'Reads a file. Lines come with their numbers. Long files come in parts: ask for the lines you need.',
    {
      path: pathProperty,
      from_line: { type: 'integer', description: 'First line, counted from 1.' },
      to_line: { type: 'integer', description: 'Last line.' },
    },
    ['path'],
  ),
  title: (input) => `Read ${file(input)}`,
  async run(shop, input, step) {
    const { desk, context } = shop;
    const path = desk.path(str(input.path));
    const from = Math.max(1, Number(input.from_line ?? 1));
    step.update({ places: [{ path, line: from }] });
    context.focus({ doing: 'read', title: `Reading ${baseName(path)}`, path });
    if (looksPrivate(path)) {
      const answer = await ask(shop, step, {
        title: `Read ${path}?`,
        detail: 'It looks like it holds passwords or keys. What it reads is sent to its provider.',
        risk: 'high',
        about: { kind: 'read', paths: [path] },
        options: [
          { id: 'allow', label: 'Let it read this', meaning: 'allow' },
          { id: 'deny', label: "Don't", meaning: 'deny' },
        ],
      });
      if (!answer) return bad('The person said no. This file is private. Carry on without it.');
    }
    const found = await desk.read(path);
    if (!found) return bad(await notThere(shop, path));
    shop.seen.set(path, found.text);
    const lines = found.text.split('\n');
    if (lines.at(-1) === '' && lines.length > 1) lines.pop();
    if (found.text === '') return ok(`${path} is empty.`);
    if (from > lines.length) return bad(`${path} has only ${lines.length} lines.`);
    const wanted = Math.min(lines.length, Math.max(from, Number(input.to_line ?? lines.length)));
    const out: string[] = [];
    let size = 0;
    let line = from;
    for (; line <= wanted; line++) {
      const text = lines[line - 1] ?? '';
      const shown = text.length > 2000 ? `${text.slice(0, 2000)} [this line goes on]` : text;
      size += shown.length + 6;
      if (size > shop.outputMost && out.length > 0) break;
      out.push(`${line}\t${shown}`);
    }
    const last = line - 1;
    const range: Range = { start: { line: from, column: 0 }, end: { line: last, column: 0 } };
    context.focus({ doing: 'read', title: `Reading ${baseName(path)}`, path, range });
    const rest =
      last < lines.length ? `\n[${path} has ${lines.length} lines. These are ${from} to ${last}.]` : '';
    return ok(out.join('\n') + rest);
  },
};

const search: Tool = {
  kind: 'search',
  spec: spec(
    'search',
    'Finds text in the project. It looks for exactly this text, not a pattern.',
    {
      text: { type: 'string', description: 'What to look for, on one line.' },
      folder: { type: 'string', description: 'Only look in here.' },
      match_case: { type: 'boolean' },
      whole_word: { type: 'boolean' },
    },
    ['text'],
  ),
  title: (input) => `Search for ${str(input.text).slice(0, 60) || 'something'}`,
  async run({ desk, signal, context }, input, step) {
    const text = str(input.text);
    if (text.trim() === '') return bad('`text` is empty.');
    if (text.includes('\n')) return bad('Search for one line at a time.');
    context.focus({ doing: 'search', title: `Search for ${text.slice(0, 60)}` });
    const folder = str(input.folder).trim() ? desk.path(str(input.folder)) : '';
    const { hits, more, files } = await desk.search(
      { text, folder, matchCase: input.match_case === true, wholeWord: input.whole_word === true },
      signal,
    );
    if (hits.length === 0) return ok(`Nothing in the project has "${text}".`);
    step.update({ places: hits.slice(0, 20).map(({ path, line }) => ({ path, line })) });
    const lines = hits.map((h) => `${h.path}:${h.line}: ${h.text}`);
    lines.push(
      more ? '[There are more. Search for something more exact.]' : `[${hits.length} in ${files} files]`,
    );
    return ok(lines.join('\n'));
  },
};

const editFile: Tool = {
  kind: 'edit',
  spec: spec(
    'edit_file',
    'Changes part of a file: finds `old_text`, which must be in the file exactly once, and puts `new_text` there. Keep it small, and add a line or two around it when the text appears more than once. Read the file first.',
    {
      path: pathProperty,
      old_text: {
        type: 'string',
        description: 'Exactly as in the file, spaces included, without line numbers.',
      },
      new_text: { type: 'string', description: 'What goes there instead.' },
    },
    ['path', 'old_text', 'new_text'],
  ),
  title: (input) => `Edit ${file(input)}`,
  async run(shop, input, step) {
    const path = shop.desk.path(str(input.path), 'write');
    const found = await shop.desk.read(path);
    if (!found) return bad(await notThere(shop, path));
    const place = findOnce(found.text, str(input.old_text), str(input.new_text));
    if ('problem' in place) return bad(`${place.problem} Nothing was changed in ${path}.`);
    const after = found.text.slice(0, place.at) + place.text + found.text.slice(place.at + place.length);
    if (after === found.text) return bad('`new_text` is the same as `old_text`, so nothing was changed.');
    return change(shop, step, path, found, after, lineAt(found.text, place.at));
  },
};

const writeFile: Tool = {
  kind: 'edit',
  spec: spec(
    'write_file',
    'Makes a new file, or writes a whole file again. To change part of a file use edit_file.',
    { path: pathProperty, text: { type: 'string', description: 'The whole file.' } },
    ['path', 'text'],
  ),
  title: (input) => `Write ${file(input)}`,
  async run(shop, input, step) {
    const path = shop.desk.path(str(input.path), 'write');
    const found = await shop.desk.read(path);
    if (found && shop.seen.get(path) !== found.text) {
      return bad(
        shop.seen.has(path)
          ? `${path} changed since you read it. Read it again, then write it.`
          : `${path} already exists. Read it first, so nothing in it gets lost.`,
      );
    }
    const text = str(input.text).replace(/\r\n/g, '\n');
    if (found?.text === text) return ok(`${path} already has exactly this text.`);
    return change(shop, step, path, found, text, 1);
  },
};

/** Asks when the person wants to be asked, then writes. */
async function change(
  shop: Workshop,
  step: Step,
  path: ProjectPath,
  before: TextFile | null,
  after: string,
  line: number,
): Promise<ToolAnswer> {
  const edits = [{ path, before: before?.text ?? null, after }];
  step.update({ places: [{ path, line }], edits });
  const allowed = await ask(shop, step, {
    title: before ? `Change ${path}?` : `Make ${path}?`,
    risk: 'low',
    about: { kind: 'edit', paths: [path] },
    options: [
      { id: 'allow', label: before ? 'Change it' : 'Make it', meaning: 'allow' },
      { id: 'always', label: 'Always allow changes', meaning: 'always' },
      { id: 'deny', label: 'No', meaning: 'deny' },
    ],
  });
  if (!allowed) {
    step.update({ edits: [] });
    return bad(SAID_NO);
  }
  // While they were deciding, somebody may have changed the file.
  const now = await shop.desk.read(path);
  if ((now?.text ?? null) !== (before?.text ?? null)) {
    step.update({ edits: [] });
    return bad(`${path} changed in the meantime, so nothing was written. Read it again.`);
  }
  shop.signal.throwIfAborted();
  await shop.aboutToChange(path);
  await shop.context.writeFile(path, shop.desk.dress(after, before));
  shop.seen.set(path, after);
  shop.changed(path);
  shop.context.focus({ doing: 'edit', title: `Edit ${baseName(path)}`, path, range: at(line) });
  return ok(before ? `Changed ${path}.` : `Made ${path}.`);
}

const moveFile: Tool = {
  kind: 'move',
  spec: spec(
    'move_file',
    'Moves or renames one file. Imports are not updated for you.',
    { from: pathProperty, to: pathProperty },
    ['from', 'to'],
  ),
  title: (input) =>
    str(input.to)
      ? `Move ${baseName(str(input.from))} to ${str(input.to)}`
      : `Move ${baseName(str(input.from))}`,
  async run(shop, input, step) {
    const { desk, context } = shop;
    const from = desk.path(str(input.from), 'write');
    const to = desk.path(str(input.to), 'write');
    const stat = await desk.folder.stat(from);
    if (!stat) return bad(await notThere(shop, from));
    if (stat.kind === 'folder') return bad('Move the files in it one at a time.');
    if (from === to) return bad('That is the same place.');
    // Windows sees "Cart.ts" and "cart.ts" as one file, so a change of case is allowed.
    if (from.toLowerCase() !== to.toLowerCase() && (await desk.exists(to))) {
      return bad(`There is already a file at ${to}.`);
    }
    step.update({ places: [{ path: to }] });
    const allowed = await ask(shop, step, {
      title: `Move ${from} to ${to}?`,
      risk: 'low',
      about: { kind: 'move', paths: [from, to] },
      options: [
        { id: 'allow', label: 'Move it', meaning: 'allow' },
        { id: 'always', label: 'Always allow moving', meaning: 'always' },
        { id: 'deny', label: 'No', meaning: 'deny' },
      ],
    });
    if (!allowed) return bad(SAID_NO);
    shop.signal.throwIfAborted();
    context.focus({ doing: 'move', title: `Move ${baseName(from)}`, path: to });
    await shop.aboutToChange(from);
    const bytes = await desk.folder.read(from);
    if (!bytes) return bad(await notThere(shop, from));
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    if (sameBytes(new TextEncoder().encode(text), bytes)) {
      // Removed first when only the case changes, or the new file would go with the old one.
      if (from.toLowerCase() === to.toLowerCase()) {
        await context.removeFile(from);
        await context.writeFile(to, text);
      } else {
        await context.writeFile(to, text);
        await context.removeFile(from);
      }
    } else {
      // Pictures and the like can't travel as text.
      context.willChange(from);
      context.willChange(to);
      await desk.folder.move(from, to);
    }
    const seen = shop.seen.get(from);
    shop.seen.delete(from);
    if (seen !== undefined) shop.seen.set(to, seen);
    shop.changed(to);
    return ok(`Moved ${from} to ${to}. Check who imported it.`);
  },
};

const removeFile: Tool = {
  kind: 'delete',
  spec: spec('remove_file', 'Removes one file.', { path: pathProperty }, ['path']),
  title: (input) => `Remove ${file(input)}`,
  async run(shop, input, step) {
    const path = shop.desk.path(str(input.path), 'write');
    const stat = await shop.desk.folder.stat(path);
    if (!stat) return bad(await notThere(shop, path));
    if (stat.kind === 'folder') return bad('Remove the files in it one at a time.');
    step.update({ places: [{ path }] });
    shop.context.focus({ doing: 'delete', title: `Remove ${baseName(path)}`, path });
    const allowed = await ask(shop, step, {
      title: `Remove ${path}?`,
      detail: 'The timeline keeps a copy, so it can come back.',
      risk: 'high',
      about: { kind: 'delete', paths: [path] },
      options: [
        { id: 'allow', label: 'Remove it', meaning: 'allow' },
        { id: 'always', label: 'Always allow removing', meaning: 'always' },
        { id: 'deny', label: 'Keep it', meaning: 'deny' },
      ],
    });
    if (!allowed) return bad(SAID_NO);
    shop.signal.throwIfAborted();
    await shop.aboutToChange(path);
    await shop.context.removeFile(path);
    shop.seen.delete(path);
    shop.changed(path);
    return ok(`Removed ${path}.`);
  },
};

const COMMAND_SECONDS = { usual: 120, most: 900 };
const runCommand = (runner: CommandRunner, windows: boolean): Tool => ({
  kind: 'run',
  spec: spec(
    'run_command',
    `Runs one command in the project folder with ${runner.shell}${windows ? ' on Windows' : ''}, and gives back what it prints. Good for tests, type checks and builds. Nobody can type into it, so never start something that waits for input or keeps running, such as a dev server. The person may have to say yes first.`,
    {
      command: { type: 'string', description: `One command, written for ${runner.shell}.` },
      seconds: {
        type: 'integer',
        description: `How long it may take. Usually ${COMMAND_SECONDS.usual}, at most ${COMMAND_SECONDS.most}.`,
      },
    },
    ['command'],
  ),
  title: (input) => `Run ${str(input.command).split('\n')[0]?.slice(0, 80) || 'a command'}`,
  async run(shop, input, step) {
    const command = str(input.command).trim();
    const { context } = shop;
    if (command === '') return bad('`command` is empty.');
    if (!context.root) return bad('Commands only work in the installed app.');
    const allowed = await ask(shop, step, {
      title: 'Run this command?',
      detail: command,
      risk: 'high',
      about: { kind: 'run', command },
      options: [
        { id: 'allow', label: 'Run it', meaning: 'allow' },
        { id: 'always', label: 'Always allow this command', meaning: 'always' },
        { id: 'deny', label: "Don't run it", meaning: 'deny' },
      ],
    });
    if (!allowed) return bad(SAID_NO);
    shop.signal.throwIfAborted();
    context.focus({ doing: 'run', title: `Run ${command.split('\n')[0]?.slice(0, 80)}` });
    const seconds = Math.min(
      COMMAND_SECONDS.most,
      Math.max(1, Number(input.seconds ?? COMMAND_SECONDS.usual)),
    );
    let output = '';
    let shownAt = 0;
    const { code, timedOut } = await runner.run(command, {
      cwd: context.root,
      signal: shop.signal,
      timeoutMs: seconds * 1000,
      onOutput: (text) => {
        output = (output + text).slice(-2_000_000);
        if (Date.now() - shownAt < 120) return;
        shownAt = Date.now();
        step.update({ output: plain(output) });
      },
    });
    const all = plain(output).trimEnd();
    step.update({ output: all });
    shop.signal.throwIfAborted();
    // Whatever the command wrote, the agent hasn't seen it.
    shop.seen.clear();
    const how = timedOut
      ? `Stopped after ${seconds} seconds because it was still running.`
      : code === 0
        ? 'It finished well.'
        : `It ended with code ${code ?? 'unknown'}.`;
    return {
      text: `${how}\n${middleOut(all, shop.outputMost) || '(it printed nothing)'}`,
      failed: timedOut || code !== 0,
    };
  },
});

const updatePlan: Tool = {
  kind: 'think',
  spec: spec(
    'update_plan',
    'Shows the person your plan as a short checklist. For work with three steps or more. Send the whole list each time, and keep exactly one step as doing.',
    {
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'A few plain words.' },
            status: { type: 'string', enum: ['todo', 'doing', 'done'] },
          },
          required: ['text', 'status'],
          additionalProperties: false,
        },
      },
    },
    ['steps'],
  ),
  title: () => 'Plan',
  async run(shop, input) {
    const steps = (Array.isArray(input.steps) ? input.steps : []).flatMap((raw): PlanStep[] => {
      const { text, status } = (raw ?? {}) as Input;
      if (!str(text).trim()) return [];
      return [
        {
          text: str(text).trim().slice(0, 200),
          status: status === 'done' || status === 'doing' ? status : 'todo',
        },
      ];
    });
    if (steps.length === 0) return bad('The plan has no steps.');
    shop.setPlan(steps.slice(0, 20));
    return ok('The person sees the plan.');
  },
};

/** The three tools every agent gets, dressed for this conversation. */
function fromBlueprint(tool: ToolSpec): Tool {
  const about = (input: Input) => str(input.function) || file(input);
  const kinds: Record<string, ToolKind> = { leave_note: 'note', read_notes: 'read', whats_connected: 'read' };
  const titles: Record<string, (input: Input) => string> = {
    leave_note: (input) => `Leave a note on ${about(input)}`,
    read_notes: (input) => `Read the notes in ${file(input)}`,
    whats_connected: (input) => `Read what ${about(input)} connects to`,
  };
  return {
    spec: tool,
    kind: kinds[tool.name] ?? 'other',
    title: titles[tool.name] ?? (() => tool.name),
    async run(shop, input, step) {
      const { context, desk } = shop;
      const path = desk.path(str(input.path));
      const name = str(input.function);
      let symbolId: SymbolId | undefined;
      let line: number | undefined;
      if (name) {
        try {
          const symbol = findSymbol(await context.graph(), path, name);
          symbolId = symbol.id;
          line = symbol.nameRange.start.line;
        } catch {
          // The tool explains it better.
        }
      }
      step.update({ places: [{ path, line }] });
      context.focus({
        doing: kinds[tool.name] ?? 'other',
        title: titles[tool.name]?.(input) ?? '',
        path,
        symbolId,
      });
      const answer = await runBlueprintTool(context as BlueprintContext, tool.name, { ...input, path });
      if (tool.name === 'leave_note' && !answer.failed) shop.noted(symbolId ?? null);
      return answer;
    },
  };
}

/** Everything it can use in this conversation. The list stays the same from start to end. */
export function toolsFor(context: DriverContext, runner: CommandRunner | null): Tool[] {
  return [
    listFiles,
    readFile,
    search,
    ...blueprintTools(context).map(fromBlueprint),
    editFile,
    writeFile,
    moveFile,
    removeFile,
    ...(runner && context.root ? [runCommand(runner, /^[a-zA-Z]:/.test(context.root))] : []),
    updatePlan,
  ];
}
export type { Tool };

const SAID_NO =
  "The person said no. Don't try the same thing another way. Carry on without it, or ask them what they'd like instead.";

/** True for a yes. The person's asking rules decide whether they see a question at all. */
async function ask(shop: Workshop, step: Step, input: Omit<AskInput, 'toolId'>): Promise<boolean> {
  step.update({ status: 'waiting' });
  const { signal } = shop;
  let quit = () => {};
  const over = new Promise<never>((_, reject) => {
    quit = () => reject(new Stopped());
    signal.addEventListener('abort', quit, { once: true });
    if (signal.aborted) quit();
  });
  try {
    const id = await Promise.race([shop.context.ask({ ...input, toolId: step.id }), over]);
    signal.throwIfAborted();
    const meaning = input.options.find((o) => o.id === id)?.meaning;
    return meaning === 'allow' || meaning === 'always';
  } finally {
    signal.removeEventListener('abort', quit);
    step.update({ status: 'running' });
  }
}

/** Checks arguments against a tool's own description, and fixes what can only mean one thing. */
export function checkInput(tool: ToolSpec, input: Input): { input: Input } | { problem: string } {
  const out: Input = {};
  for (const [name, rule] of Object.entries(tool.input.properties)) {
    let value = input[name];
    if (value === undefined || value === null) {
      if (tool.input.required.includes(name)) return { problem: `\`${name}\` is missing.` };
      continue;
    }
    if (rule.type === 'integer' && typeof value === 'string' && /^\d+$/.test(value.trim()))
      value = Number(value);
    if (rule.type === 'boolean' && (value === 'true' || value === 'false')) value = value === 'true';
    if (rule.type === 'array' && typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        // Said below.
      }
    }
    const fits =
      rule.type === 'array'
        ? Array.isArray(value)
        : rule.type === 'integer'
          ? Number.isFinite(value)
          : typeof value === rule.type;
    if (!fits)
      return { problem: `\`${name}\` must be ${rule.type === 'array' ? 'a list' : `a ${rule.type}`}.` };
    if (Array.isArray(rule.enum) && !rule.enum.includes(value)) {
      return { problem: `\`${name}\` must be one of: ${rule.enum.join(', ')}.` };
    }
    out[name] = rule.type === 'integer' ? Math.trunc(value as number) : value;
  }
  return { input: out };
}

// ---- small helpers ---------------------------------------------------------------------------

type Place = { at: number; length: number; text: string } | { problem: string };
/** Finds text that must be there exactly once. */
export function findOnce(text: string, wantedRaw: string, putRaw: string): Place {
  const wanted = wantedRaw.replace(/\r\n/g, '\n');
  const put = putRaw.replace(/\r\n/g, '\n');
  if (wanted === '') return { problem: '`old_text` is empty. To make a new file use write_file.' };
  const at = text.indexOf(wanted);
  if (at !== -1) {
    const next = text.indexOf(wanted, at + 1);
    if (next === -1) return { at, length: wanted.length, text: put };
    const places = countOf(text, wanted);
    return {
      problem: `\`old_text\` is in the file ${places} times, first on line ${lineAt(text, at)} and again on line ${lineAt(text, next)}. Add more of the lines around it.`,
    };
  }
  if (/^\s*\d+\t/m.test(wanted) && !/^\s*\d+\t/m.test(text)) {
    return { problem: '`old_text` has line numbers in it. Leave them out.' };
  }
  const first = wanted
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 3);
  const near = first ? text.split('\n').findIndex((l) => l.trim() === first) : -1;
  return {
    problem:
      near === -1
        ? "`old_text` isn't in the file. Read the file again and copy it exactly."
        : `\`old_text\` isn't in the file exactly like that. Its first line is on line ${near + 1}, but the rest differs. Read those lines again and copy them exactly.`,
  };
}
function countOf(text: string, wanted: string): number {
  let count = 0;
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + wanted.length)) count++;
  return Math.max(2, count);
}
export const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length;
const at = (line: number): Range => ({ start: { line, column: 0 }, end: { line, column: 0 } });

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

async function notThere(shop: Workshop, path: ProjectPath): Promise<string> {
  const name = baseName(path).toLowerCase();
  const alike = (await shop.desk.files('', shop.signal))
    .filter((p) => baseName(p).toLowerCase() === name)
    .slice(0, 5);
  return `There is no file ${path}.${alike.length > 0 ? ` Did you mean ${alike.join(' or ')}?` : ''}`;
}

/** All of them when there are few. Folder by folder, with counts, when there are many. */
function describeFiles(files: ProjectPath[]): string {
  const MANY = 300;
  if (files.length <= MANY) return files.join('\n');
  for (let depth = 6; depth > 0; depth--) {
    const groups = new Map<string, number>();
    for (const path of files) {
      const parts = path.split('/');
      const key = parts.length > depth ? `${parts.slice(0, depth).join('/')}/` : path;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    if (groups.size > MANY && depth > 1) continue;
    const lines = [...groups].map(([key, count]) => (key.endsWith('/') ? `${key} (${count} files)` : key));
    const more = lines.length > MANY ? [`[and ${lines.length - MANY} more]`] : [];
    return [
      `${files.length} files. Ask for one folder to see what's in it.`,
      ...lines.slice(0, MANY),
      ...more,
    ].join('\n');
  }
  return '';
}

/** Programs color their output and draw over it. Only the words matter here. */
export function plain(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: these are terminal codes.
      .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/[^\n]*\r(?!\n)/g, '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: and these are beeps and the like.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  );
}
/** Keeps the start and the end, which is where errors and summaries are. */
export function middleOut(text: string, most: number): string {
  if (text.length <= most) return text;
  const head = Math.floor(most * 0.3);
  const tail = most - head;
  return `${text.slice(0, head)}\n[${text.length - most} characters left out here]\n${text.slice(-tail)}`;
}

/** Functions in a file that are new or different since `before`. Only the innermost of nested ones. */
export function touchedSince(
  graph: ProjectGraph,
  path: ProjectPath,
  before: Map<SymbolId, string>,
): Array<{ id: SymbolId; name: string }> {
  const worth = new Set(['function', 'component', 'hook', 'method', 'class']);
  const touched = Object.values(graph.symbols).filter(
    (s) => s.path === path && worth.has(s.kind) && before.get(s.id) !== s.bodyHash,
  );
  const ids = new Set(touched.map((s) => s.id));
  return touched
    .filter((s) => {
      // A new component brings its own functions along: name the component. In an old one, name the function.
      if (s.parentId && ids.has(s.parentId) && !before.has(s.parentId)) return false;
      return !before.has(s.id) || !touched.some((o) => o.parentId === s.id);
    })
    .map((s) => ({ id: s.id, name: nameOfSymbol(s.id) }));
}

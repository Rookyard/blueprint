/**
 * Three tools about the blueprint and its notes. Our own agent uses them directly, and
 * every other agent gets the same ones through the bridge (`src/bridge`).
 */
import {
  AppError,
  baseName,
  type Note,
  type NoteKind,
  nameOfSymbol,
  type ProjectGraph,
  type ProjectPath,
  type SymbolNode,
  toProjectPath,
} from '../../../shared';
import { toText } from '../../platform';
import type { DriverContext } from '../../ports';

/** A tool as an agent sees it. `input` is JSON Schema. */
export interface ToolSpec {
  name: string;
  description: string;
  input: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required: string[];
    additionalProperties: false;
  };
}
export interface ToolAnswer {
  text: string;
  failed: boolean;
}

export type BlueprintContext = Pick<
  DriverContext,
  'folder' | 'root' | 'graph' | 'addNote' | 'wantsNotes' | 'notes'
>;

const NOTE_KINDS: NoteKind[] = ['why', 'how', 'careful', 'todo'];
const TITLE_MOST = 120;
const BODY_MOST = 4000;
const LIST_MOST = 40;

const leaveNote: ToolSpec = {
  name: 'leave_note',
  description:
    'Leaves a note on a function, or on a whole file when `function` is left out. The person reads it beside the code. Write why, not what.',
  input: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The file, from the project folder: src/cart.ts' },
      function: {
        type: 'string',
        description:
          'The function, component, class or method as it is named in the code: total or Cart.total',
      },
      kind: {
        type: 'string',
        enum: NOTE_KINDS,
        description: 'why: a decision. how: hard to follow. careful: a trap. todo: work that is left.',
      },
      title: { type: 'string', description: 'A short plain sentence, under 60 characters.' },
      body: { type: 'string', description: 'One to three sentences. Markdown is fine.' },
    },
    required: ['path', 'kind', 'title', 'body'],
    additionalProperties: false,
  },
};
const whatsConnected: ToolSpec = {
  name: 'whats_connected',
  description:
    'Shows what a function uses and what uses it, with files and lines. Without `function` it lists what is in the file and which files it connects to.',
  input: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The file, from the project folder: src/cart.ts' },
      function: { type: 'string', description: 'The function as it is named in the code: Cart.total' },
    },
    required: ['path'],
    additionalProperties: false,
  },
};
const readNotes: ToolSpec = {
  name: 'read_notes',
  description: 'Reads the notes people and agents left in a file.',
  input: {
    type: 'object',
    properties: { path: { type: 'string', description: 'The file, from the project folder: src/cart.ts' } },
    required: ['path'],
    additionalProperties: false,
  },
};

export function blueprintTools(context: BlueprintContext): ToolSpec[] {
  const tools = [whatsConnected];
  if (context.wantsNotes() !== 'off') tools.push(leaveNote);
  if (context.notes) tools.push(readNotes);
  return tools;
}

/** Runs one of them. Never throws: a mistake comes back as words the agent can act on. */
export async function runBlueprintTool(
  context: BlueprintContext,
  name: string,
  input: Record<string, unknown>,
): Promise<ToolAnswer> {
  try {
    if (!blueprintTools(context).some((tool) => tool.name === name)) {
      return bad(`There is no tool called ${name} here.`);
    }
    const path = projectPathOf(context.root, text(input, 'path'));
    if (name === 'leave_note') return await leave(context, path, input);
    if (name === 'read_notes') return ok(describeNotes(path, (await context.notes?.()) ?? []));
    const wanted = optional(input, 'function');
    if (wanted && (await context.graph()).files[path]) await findSymbolSoon(context, path, wanted);
    return ok(describeConnections(await context.graph(), path, wanted));
  } catch (error) {
    return bad(error instanceof Error ? error.message : 'That did not work.');
  }
}

const ok = (words: string): ToolAnswer => ({ text: words, failed: false });
const bad = (words: string): ToolAnswer => ({ text: words, failed: true });

function text(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError('bad-input', `\`${name}\` is missing.`);
  }
  return value.trim();
}
const optional = (input: Record<string, unknown>, name: string): string | undefined => {
  const value = input[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

/** Other programs like full paths. Turns one inside the project into ours, and refuses the rest. */
export function projectPathOf(root: string | null, input: string): ProjectPath {
  const slashed = input.replace(/\\/g, '/');
  if (root) {
    const base = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
    // Windows doesn't care about upper and lower case, and its paths start with a drive letter.
    const same = /^[a-zA-Z]:/.test(base)
      ? slashed.toLowerCase().startsWith(base.toLowerCase())
      : slashed.startsWith(base);
    if (same) return toProjectPath(slashed.slice(base.length));
  }
  return toProjectPath(slashed);
}

/** Finds a function by the name an agent would write: `total`, `Cart.total`, `total()`. */
export function findSymbol(graph: ProjectGraph, path: ProjectPath, wanted: string): SymbolNode {
  const name = wanted.replace(/\(.*$/s, '').replace(/^#/, '').trim();
  const inFile = Object.values(graph.symbols).filter((s) => s.path === path && s.kind !== 'file');
  const exact = inFile.find((s) => nameOfSymbol(s.id) === name);
  if (exact) return exact;
  const last = name.split(/[.#:/]+/).pop() ?? name;
  const named = inFile.filter((s) => s.name === last);
  if (named.length === 1 && named[0]) return named[0];
  if (named.length > 1) {
    const names = named.map((s) => nameOfSymbol(s.id)).join(', ');
    throw new AppError('many', `There is more than one ${last} in ${path}. Say which: ${names}.`);
  }
  const known = inFile.map((s) => nameOfSymbol(s.id)).slice(0, LIST_MOST);
  throw new AppError(
    'no-function',
    known.length > 0
      ? `There is no ${name} in ${path}. It has: ${known.join(', ')}.`
      : `Nothing in ${path} has a box in the blueprint. Leave \`function\` out to mean the whole file.`,
  );
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/**
 * The blueprint is drawn a moment after a file is written. When the name is in the file but not in
 * the blueprint yet, this waits for it.
 */
export async function findSymbolSoon(
  context: Pick<DriverContext, 'graph' | 'folder'>,
  path: ProjectPath,
  wanted: string,
  wait: (ms: number) => Promise<void> = pause,
): Promise<SymbolNode> {
  for (let tries = 0; ; tries++) {
    try {
      return findSymbol(await context.graph(), path, wanted);
    } catch (error) {
      const name = /[\w$]+(?=\W*$)/.exec(wanted.replace(/\(.*$/s, ''))?.[0];
      const bytes = tries < 8 && name ? await context.folder.read(path) : null;
      if (
        !bytes ||
        !name ||
        !new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`).test(toText(bytes))
      ) {
        throw error;
      }
      await wait(350);
    }
  }
}

async function leave(
  context: BlueprintContext,
  path: ProjectPath,
  input: Record<string, unknown>,
): Promise<ToolAnswer> {
  const title = text(input, 'title').replace(/\s+/g, ' ');
  const body = optional(input, 'body') ?? '';
  const kind = NOTE_KINDS.find((k) => k === input.kind) ?? 'why';
  if (title.length > TITLE_MOST) return bad(`The title is too long. Keep it under ${TITLE_MOST} characters.`);
  if (body.length > BODY_MOST) return bad(`The note is too long. Keep it under ${BODY_MOST} characters.`);
  const stat = await context.folder.stat(path);
  if (stat?.kind !== 'file') return bad(`There is no file ${path} in the project.`);
  const wanted = optional(input, 'function');
  const symbol = wanted ? await findSymbolSoon(context, path, wanted) : null;
  const symbolId = symbol?.id ?? null;
  const same = (await context.notes?.())?.find(
    (n) => n.path === path && n.symbolId === symbolId && n.title === title && n.state !== 'lost',
  );
  if (same) return ok('That note is already there.');
  await context.addNote({ path, symbolId, kind, title, body });
  return ok(`Left the note on ${symbol ? nameOfSymbol(symbol.id) : baseName(path)}.`);
}

function describeNotes(path: ProjectPath, notes: Note[]): string {
  const here = notes.filter((n) => n.path === path && n.state !== 'lost');
  if (here.length === 0) return `No notes in ${path} yet.`;
  return here
    .slice(-LIST_MOST)
    .map((n) => {
      const about = n.symbolId ? nameOfSymbol(n.symbolId) : 'the whole file';
      const who =
        n.author.kind === 'agent' ? n.author.name : n.author.kind === 'you' ? 'the person' : 'someone';
      const marks = [n.kind, n.done ? 'done' : '', n.state === 'older' ? 'the code changed since' : ''];
      const head = `${about} (${marks.filter(Boolean).join(', ')}), by ${who} on ${n.createdAt.slice(0, 10)}`;
      return `${head}\n${n.title}${n.body ? `\n${n.body}` : ''}`;
    })
    .join('\n\n');
}

const VERBS = {
  calls: 'calls it',
  renders: 'shows it',
  creates: 'creates it',
  uses: 'passes it on',
  extends: 'extends it',
};

/** What a function or a file connects to, in words. */
export function describeConnections(graph: ProjectGraph, path: ProjectPath, wanted?: string): string {
  const file = graph.files[path];
  if (!file) {
    return `${path} isn't in the blueprint. It may not exist, or it isn't code the blueprint can read.`;
  }
  if (!wanted) return describeFile(graph, path);
  const symbol = findSymbol(graph, path, wanted);
  const wires = Object.values(graph.wires);
  const place = (id: string, line?: number) => {
    const other = graph.symbols[id];
    const where = other ? `${nameOfSymbol(id)} in ${other.path}` : id;
    return line ? `${where}, line ${line}` : where;
  };
  const usedBy = wires
    .filter((w) => w.to === symbol.id)
    .map((w) => `- ${place(w.from, w.sites[0]?.start.line)} ${VERBS[w.kind]}`);
  const uses = wires
    .filter((w) => w.from === symbol.id)
    .map((w) => `- ${place(w.to, graph.symbols[w.to]?.range.start.line)}`);
  return [
    `${symbol.signature}`,
    `${path}, lines ${symbol.range.start.line} to ${symbol.range.end.line}`,
    symbol.doc,
    list('Used by', usedBy, 'Nothing in the project uses it yet.'),
    list('Uses', uses, 'Uses nothing else in the project.'),
  ]
    .filter(Boolean)
    .join('\n');
}

function describeFile(graph: ProjectGraph, path: ProjectPath): string {
  const file = graph.files[path];
  const inside = (file?.symbols ?? [])
    .map((id) => graph.symbols[id])
    .filter((s): s is SymbolNode => Boolean(s))
    .map((s) => `- ${s.signature} (${s.kind}, line ${s.range.start.line}${s.exported ? ', exported' : ''})`);
  const usedBy = Object.values(graph.files)
    .filter((f) => f.imports.includes(path))
    .map((f) => `- ${f.path}`);
  return [
    `${path}, ${file?.lines ?? 0} lines`,
    list('Inside', inside, 'No functions the blueprint can see.'),
    list(
      'Uses these files',
      (file?.imports ?? []).map((p) => `- ${p}`),
      'Uses no other file in the project.',
    ),
    list('Used by these files', usedBy, 'No other file uses it.'),
  ].join('\n');
}

function list(title: string, items: string[], none: string): string {
  if (items.length === 0) return none;
  const more = items.length > LIST_MOST ? [`- and ${items.length - LIST_MOST} more`] : [];
  return [`${title}:`, ...items.slice(0, LIST_MOST), ...more].join('\n');
}

/** Shows a file while it's being written, letter by letter, from arguments that are still arriving. */
import {
  baseName,
  extensionOf,
  type ProjectGraph,
  type ProjectPath,
  type SymbolId,
  symbolId,
} from '../../../../shared';
import type { DriverContext } from '../../../ports';
import type { Desk } from './desk';
import { readPartial } from './partial-json';
import { findOnce, lineAt } from './tools';

/** Often enough to look like typing, rare enough to cost nothing. */
const EVERY = 40;

interface Base {
  path: ProjectPath;
  text: string | null;
  graph: ProjectGraph | null;
}

export class LiveTyping {
  private bases = new Map<string, Base | 'loading' | 'no'>();
  private shownAt = 0;

  constructor(
    private context: DriverContext,
    private desk: Desk,
  ) {}

  /** Call with everything that arrived of a call so far. */
  show(callId: string, tool: string, raw: string) {
    if (tool !== 'edit_file' && tool !== 'write_file') return;
    const now = Date.now();
    if (now - this.shownAt < EVERY) return;
    const { value, open } = readPartial(raw);
    // Half a path is a different path.
    if (typeof value.path !== 'string' || open === 'path') return;
    const base = this.bases.get(callId);
    if (!base) {
      this.bases.set(callId, 'loading');
      void this.load(callId, value.path);
      return;
    }
    if (typeof base === 'string') return;
    const { path, graph } = base;
    const written = tool === 'write_file' ? value.text : value.new_text;
    if (typeof written !== 'string') return;
    this.shownAt = now;
    const put = written.replace(/\r\n/g, '\n');
    let draft = put;
    let start = 0;
    if (tool === 'edit_file') {
      if (base.text === null || typeof value.old_text !== 'string') return;
      const place = findOnce(base.text, value.old_text, put);
      if ('problem' in place) return;
      start = place.at;
      draft = base.text.slice(0, start) + put + base.text.slice(start + place.length);
    }
    const from = lineAt(draft, start);
    const hand = lineAt(draft, start + put.length);
    const name = nameBeingWritten(path, put, tool === 'edit_file' ? String(value.old_text) : '');
    const symbol = name
      ? symbolId(path, name)
      : tool === 'edit_file'
        ? innermost(graph, path, from)
        : undefined;
    this.context.focus({
      doing: 'edit',
      title: `${base.text === null ? 'Write' : 'Edit'} ${baseName(path)}`,
      path,
      symbolId: symbol,
      range: { start: { line: from, column: 0 }, end: { line: hand, column: 0 } },
      draft,
    });
  }

  private async load(callId: string, wanted: string) {
    try {
      const path = this.desk.path(wanted, 'write');
      const [file, graph] = await Promise.all([this.desk.read(path), this.context.graph().catch(() => null)]);
      this.bases.set(callId, { path, text: file?.text ?? null, graph });
    } catch {
      // The tool will say what's wrong with it.
      this.bases.set(callId, 'no');
    }
  }
}

function innermost(graph: ProjectGraph | null, path: ProjectPath, line: number): SymbolId | undefined {
  let best: { id: SymbolId; lines: number } | undefined;
  for (const id of graph?.files[path]?.symbols ?? []) {
    const s = graph?.symbols[id];
    if (!s || s.kind === 'file' || s.range.start.line > line || s.range.end.line < line) continue;
    if (!best || s.lines <= best.lines) best = s;
  }
  return best?.id;
}

const SCRIPT =
  /^(?:export\s+)?(?:default\s+)?(?:(?:async\s+)?function\s*\*?\s*([\w$]+)\s*[(<]|(?:abstract\s+)?class\s+([\w$]+)\s*[{<e]|(?:const|let|var)\s+([\w$]+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\(|function\b|[\w$]+\s*=>|(?:React\.)?(?:memo|forwardRef)\b))/gm;
const PYTHON = /^(?:async\s+)?(?:def\s+(\w+)\s*\(|class\s+(\w+)\s*[(:])/gm;
/**
 * The last function, class or component that was started at the outer level of some new text.
 * New ones win over ones that were already in the old text and are only there as a landmark.
 */
export function nameBeingWritten(path: ProjectPath, text: string, old = ''): string | undefined {
  const python = extensionOf(path) === 'py';
  if (!python && !/^[mc]?[jt]sx?$/.test(extensionOf(path))) return undefined;
  const names = (from: string) =>
    [...from.matchAll(python ? PYTHON : SCRIPT)].flatMap((match) => match.slice(1).find(Boolean) ?? []);
  const all = names(text);
  const known = new Set(names(old));
  return all.findLast((name) => !known.has(name)) ?? all.at(-1);
}

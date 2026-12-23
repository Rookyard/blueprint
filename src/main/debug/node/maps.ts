/** From the code that runs to the code a person wrote, and back. */
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AnyMap,
  decodedMappings,
  type SourceMapInput,
  type TraceMap,
  traceSegment,
} from '@jridgewell/trace-mapping';

/** A map can be big, but not this big. */
const LARGEST = 128 * 1024 * 1024;

export interface Spot {
  file: string;
  /** From 1. */
  line: number;
  /** From 0. */
  column: number;
}
/** Where something is in the running code. Both from 0. */
export interface Place {
  line: number;
  column: number;
}

/** The two systems that keep `A.ts` and `a.ts` as one file. */
const loose = process.platform === 'win32' || process.platform === 'darwin';
/** Two spellings of one file give the same key. */
export const fileKey = (file: string) => (loose ? path.normalize(file).toLowerCase() : file);

/** `\\server\share` and `//server/share`. Looking there would offer the person's sign-in on Windows. */
const isFar = (place: string) => /^[\\/]{2}/.test(place) || /^file:\/\/[^/]/i.test(place);

/** The file behind an address the debugger gives. Null for code that isn't in a file. */
export function fileOf(url: string): string | null {
  if (url === '' || isFar(url)) return null;
  if (/^file:/i.test(url)) {
    try {
      return fileURLToPath(url.replace(/[?#].*$/, ''));
    } catch {
      return null;
    }
  }
  const plain = url.replace(/\?.*$/, '');
  return path.isAbsolute(plain) ? asOnDisk(path.normalize(plain)) : null;
}

/** Where a name in a map leads. `from` is the folder of the script, `root` the one of the project. */
export function sourceFile(source: string, base: string, root: string): string | null {
  // Bundlers put names of their own in front: webpack://shop/./src/cart.ts, turbopack:///[project]/src/cart.ts
  const bundled =
    /^(?:webpack|turbopack|rspack|vite|rollup)(?:-internal)?:\/\/[^/]*\/(?:\[project\]\/|\.\/)?(.*)$/i.exec(
      source,
    );
  if (bundled) {
    const inside = (bundled[1] ?? '').replace(/[?#].*$/, '');
    if (!inside || inside.startsWith('(') || inside.includes('[')) return null;
    return path.isAbsolute(inside) ? path.normalize(inside) : path.join(root, inside);
  }
  if (isFar(source)) return null;
  if (/^file:/i.test(source)) return fileOf(source);
  if (/^[a-z][\w+.-]+:/i.test(source) && !/^[a-z]:[\\/]/i.test(source)) return null;
  const plain = source.replace(/[?#].*$/, '');
  return asOnDisk(path.resolve(base, plain));
}
/** Some tools write a space as %20 in a path that isn't an address, and some files have a % in their name. */
function asOnDisk(file: string): string {
  if (!/%[0-9a-f]{2}/i.test(file) || existsSync(file)) return file;
  const read = safelyDecoded(file);
  return existsSync(read) ? read : file;
}
function safelyDecoded(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

async function textOfMap(address: string, base: string): Promise<{ text: string; base: string } | null> {
  const inline = /^data:[^,]*?(;base64)?,(.*)$/s.exec(address);
  if (inline) {
    const text = inline[1]
      ? Buffer.from(inline[2] as string, 'base64').toString('utf8')
      : safelyDecoded(inline[2] as string);
    return { text, base };
  }
  // Only files on this computer. A map is never fetched.
  if (isFar(address) || /^[a-z][\w+.-]+:/i.test(address)) {
    if (!/^file:\/\/\//i.test(address) && !/^[a-z]:[\\/]/i.test(address)) return null;
  }
  const file = /^file:/i.test(address) ? fileOf(address) : sourceFile(address, base, base);
  if (!file) return null;
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > LARGEST) return null;
  return { text: await fs.readFile(file, 'utf8'), base: path.dirname(file) };
}

/** A script's map, read once. */
export class ScriptMap {
  /** Full paths, in the order of the map. Null for those that aren't files. */
  readonly files: Array<string | null>;
  private byKey = new Map<string, number>();
  private lines = new Map<number, Map<number, Place[]>>();

  constructor(
    private trace: TraceMap,
    base: string,
    root: string,
  ) {
    const under = trace.sourceRoot ?? '';
    this.files = trace.sources.map((source) => {
      if (source === null) return null;
      const absolute = /^[a-z][\w+.-]*:|^[\\/]/i.test(source);
      const joined = under && !absolute ? `${under.replace(/[\\/]$/, '')}/${source}` : source;
      return sourceFile(joined, base, root);
    });
    this.files.forEach((file, i) => {
      if (file) this.byKey.set(fileKey(file), i);
    });
  }

  has(file: string) {
    return this.byKey.has(fileKey(file));
  }

  /** The place in the code a person wrote. */
  original(place: Place): Spot | null {
    let found = traceSegment(this.trace, place.line, Math.max(0, place.column));
    // Before the first thing on its line that the map knows, such as the space in front of it.
    if (!found) {
      found =
        decodedMappings(this.trace)[place.line]?.find((s) => s[0] >= place.column && s.length > 1) ?? null;
    }
    if (!found || found.length === 1) return null;
    const file = this.files[found[1]];
    return file ? { file, line: found[2] + 1, column: found[3] } : null;
  }

  /** Where the code that was written begins in the running code. */
  first(): Place | null {
    const lines = decodedMappings(this.trace);
    const line = lines.findIndex((segments) => segments.some((s) => s.length > 1));
    const segment = lines[line]?.find((s) => s.length > 1);
    return segment ? { line, column: segment[0] } : null;
  }
  /** Every place in the running code that comes from this line, the first on each of its lines. */
  running(file: string, line: number): Place[] {
    return this.linesOf(file)?.get(line) ?? [];
  }
  /** The next lines after this one that made it into the running code, nearest first. */
  after(file: string, line: number, most: number): number[] {
    const lines = this.linesOf(file);
    if (!lines) return [];
    return [...lines.keys()]
      .filter((l) => l >= line)
      .sort((a, b) => a - b)
      .slice(0, most);
  }
  private linesOf(file: string) {
    const source = this.byKey.get(fileKey(file));
    if (source === undefined) return null;
    const known = this.lines.get(source);
    if (known) return known;
    const lines = new Map<number, Place[]>();
    decodedMappings(this.trace).forEach((segments, line) => {
      const seen = new Set<number>();
      for (const segment of segments) {
        if (segment.length === 1 || segment[1] !== source) continue;
        const original = segment[2] + 1;
        if (seen.has(original)) continue;
        seen.add(original);
        const places = lines.get(original) ?? [];
        places.push({ line, column: segment[0] });
        lines.set(original, places);
      }
    });
    this.lines.set(source, lines);
    return lines;
  }
}

/** Reads the map of a script. Null when there is none, or it makes no sense. */
export async function readMap(
  address: string,
  script: string | null,
  root: string,
): Promise<ScriptMap | null> {
  try {
    const found = await textOfMap(address, script ? path.dirname(script) : root);
    if (!found) return null;
    const raw = JSON.parse(found.text.replace(/^\)\]\}'[^\n]*\n/, '')) as SourceMapInput;
    // Without an address, names stay as the map has them. They're worked out here, for Windows too.
    return new ScriptMap(new AnyMap(raw as never) as TraceMap, found.base, root);
  } catch {
    return null;
  }
}

/** What the debugger may call this file: an address or a path, with something behind a "?" or not. */
export function addressPattern(file: string): string {
  const literal = (text: string) => {
    const safe = text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    // `C:` and `c:` are one drive, and so on.
    return loose ? safe.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`) : safe;
  };
  return `^(?:${literal(pathToFileURL(file).href)}|${literal(file)})(?:\\?.*)?$`;
}

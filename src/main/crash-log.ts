/**
 * When something breaks that nobody caught, a short report stays on this computer: what broke and
 * where in our own code. It's never sent anywhere, and it's made so that it can't hold the person's
 * code, keys, names or folders, because people attach these to public issues.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEEP = 20;
const PER_RUN = 10;

/** What's safe to keep of an error's words. Anything quoted, any path and anything like a key goes. */
export function safeWords(message: string): string {
  return message
    .split('\n', 1)
    .join('')
    .slice(0, 2000)
    .replace(/(["'`‘“])(?:(?!\1)[^’”]|\\.){0,2000}(?:\1|[’”]|$)/g, '<text>')
    .replace(/\b[a-z][a-z+.-]*:\/\/\S+/gi, '<address>')
    .replace(/(?:\b[a-z]:)?[\\/][^\s:*?"<>|,;)]*(?: [^\s:*?"<>|,;)\\/]*[\\/][^\s:*?"<>|,;)]*)*/gi, '<path>')
    .replace(/[\w+/=.-]*\d[\w+/=.-]{11,}|[\w+/=-]{24,}/g, '<removed>')
    .replace(/\S+@\S+/g, '<removed>')
    .slice(0, 240);
}

/** Only the lines about our own program, and of those only the function, file and place. */
export function safeStack(stack: string): string[] {
  const lines: string[] = [];
  for (const line of stack.split('\n')) {
    const place =
      /^\s+at (?:(.+?) \()?.*?((?:out|node_modules)[\\/][^\s():]+|node:[\w/]+|electron[\w/]*):(\d+)(?::(\d+))?\)?$/.exec(
        line,
      );
    if (!place) continue;
    const [, name, file, row, column] = place;
    const known = name && /^(async )?[\w.$<>[\] ]{1,80}$/.test(name) ? name : 'somewhere';
    lines.push(`  ${known}, ${file?.replaceAll('\\', '/')}:${row}${column ? `:${column}` : ''}`);
    if (lines.length === 24) break;
  }
  return lines;
}

export interface CrashLogParts {
  folder: string;
  version: string;
  now?: () => Date;
}
export class CrashLog {
  private written = new Set<string>();
  constructor(private parts: CrashLogParts) {}

  /** `what` is our own short description, such as "The window stopped (crashed)". Never the person's words. */
  add(what: string, error?: unknown): string | null {
    const known = error instanceof Error;
    const code = known ? (error as NodeJS.ErrnoException).code : undefined;
    const kind = known && /^\w{1,40}$/.test(error.name) ? error.name : typeof error;
    const stack = known ? safeStack(error.stack ?? '') : [];
    const mark = `${what}|${kind}|${stack[0] ?? ''}`;
    // The same thing again adds nothing, and a loop must not fill the disk.
    if (this.written.has(mark) || this.written.size >= PER_RUN) return null;
    this.written.add(mark);

    const at = (this.parts.now?.() ?? new Date()).toISOString();
    const report = [
      what,
      '',
      ...(error === undefined
        ? []
        : [
            `${kind}${typeof code === 'string' && /^\w{1,40}$/.test(code) ? ` ${code}` : ''}: ${safeWords(known ? error.message : '')}`,
          ]),
      ...stack,
      '',
      `When: ${at}`,
      `Version: ${this.parts.version} (Electron ${process.versions.electron ?? 'none'}, Chromium ${process.versions.chrome ?? 'none'})`,
      `System: ${os.platform()} ${os.release()} ${os.arch()}`,
      `Memory: ${Math.round(process.memoryUsage().rss / 1048576)} MB used by the app, ${Math.round(os.freemem() / 1048576)} MB free`,
      '',
      'This file stays on this computer. Code, keys, names and folders were left out.',
      '',
    ].join('\n');
    const file = path.join(this.parts.folder, `${at.replace(/[:.]/g, '-')}.txt`);
    try {
      mkdirSync(this.parts.folder, { recursive: true });
      writeFileSync(file, report);
      const old = readdirSync(this.parts.folder)
        .filter((name) => /^\d{4}-.*\.txt$/.test(name))
        .sort()
        .slice(0, -KEEP);
      for (const name of old) rmSync(path.join(this.parts.folder, name), { force: true });
      return file;
    } catch {
      // A full or locked disk. The app matters more than its report.
      return null;
    }
  }
}

/**
 * Conditions, counts and messages of breakpoints are worked out inside the program, so one in a loop
 * that runs a million times doesn't slow it to a crawl. What a person typed sees only their own names.
 */
import { splitLog } from '../../../core/debug/log';
import type { DriverBreakpoint } from '../driver';

/** The program calls this to tell something. It's not on any list of names. */
export const TELL = '__debugTell';

export interface Told {
  id: string;
  kind: 'log' | 'problem' | 'count';
  text: string;
}
export function readTold(payload: string): Told | null {
  try {
    const [id, kind, text] = JSON.parse(payload) as [string, Told['kind'], string];
    return { id, kind, text: String(text) };
  } catch {
    return null;
  }
}

const RUN = `(function (id, key, after, when, parts) {
  var home = globalThis, mark = Symbol.for('debug.counts');
  var tell = function (kind, text) { try { home.${TELL}(JSON.stringify([id, kind, text])); } catch (e) {} };
  var counts = home[mark];
  if (!counts) Object.defineProperty(home, mark, { value: counts = Object.create(null) });
  if (when) {
    var yes = false;
    try { yes = when(); } catch (e) {
      if (!counts[key + '!']) { counts[key + '!'] = 1; tell('problem', String(e)); }
      return false;
    }
    if (!yes) return false;
  }
  var n = counts[key] = (counts[key] || 0) + 1;
  if (n < after) return false;
  if (!parts) { if (after > 1) tell('count', String(n)); return true; }
  var show = function (value) {
    if (typeof value === 'string') return value;
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return typeof value === 'bigint' ? value + 'n' : String(value);
    try { return process.getBuiltinModule('util').inspect(value, { depth: 1, breakLength: Infinity, maxStringLength: 1000 }); } catch (e) {}
    try { return JSON.stringify(value) || String(value); } catch (e) { return Object.prototype.toString.call(value); }
  };
  tell('log', parts.map(function (part) {
    if (typeof part === 'string') return part;
    try { return show(part()); } catch (e) { return '{' + String(e) + '}'; }
  }).join(''));
  return false;
})`;

/** What V8 asks at the breakpoint. Undefined for one that simply stops. */
export function conditionOf(point: DriverBreakpoint): string | undefined {
  const when = point.when?.trim();
  const after = Math.max(1, Math.floor(point.after ?? 1));
  const log = point.log?.trim() ? point.log : undefined;
  if (!when && !log && after === 1) return undefined;
  const parts = log
    ? `[${splitLog(log)
        .map((part) => (part.kind === 'text' ? JSON.stringify(part.text) : `()=>(${part.text}\n)`))
        .join(',')}]`
    : 'null';
  // Changing the condition starts the count over.
  const key = `${point.id}|${when ?? ''}|${after}|${log ?? ''}`;
  return `${RUN}(${JSON.stringify(point.id)},${JSON.stringify(key)},${after},${when ? `()=>(${when}\n)` : 'null'},${parts})`;
}

/** Every piece of code in it, to check whether it can be read before the program gets it. */
export function codeIn(point: DriverBreakpoint): string[] {
  const parts = point.log?.trim() ? splitLog(point.log).filter((part) => part.kind === 'code') : [];
  return [point.when?.trim() ?? '', ...parts.map((part) => part.text)].filter(Boolean);
}

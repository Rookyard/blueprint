/**
 * Reads JSON that is still arriving, so the person can watch a file being written.
 * Only for showing. What a tool really runs with is always read strictly, at the end.
 */
export interface Partial {
  value: Record<string, unknown>;
  /** The top-level text that is still being written. */
  open: string | null;
}

export function readPartial(text: string): Partial {
  let at = 0;
  let open: string | null = null;
  const end = () => at >= text.length;
  const space = () => {
    while (!end() && /\s/.test(text[at] as string)) at++;
  };

  /** Null when it stops before the closing quote and `whole` was asked for. */
  const string = (): { text: string; closed: boolean } => {
    at++;
    let out = '';
    let from = at;
    while (!end()) {
      const char = text[at] as string;
      if (char === '"') {
        out += text.slice(from, at);
        at++;
        return { text: out, closed: true };
      }
      if (char !== '\\') {
        at++;
        continue;
      }
      out += text.slice(from, at);
      const next = text[at + 1];
      if (next === undefined) {
        at = text.length;
        return { text: withoutHalf(out), closed: false };
      }
      if (next === 'u') {
        const hex = text.slice(at + 2, at + 6);
        if (hex.length < 4) {
          at = text.length;
          return { text: withoutHalf(out), closed: false };
        }
        const code = Number.parseInt(hex, 16);
        if (!Number.isNaN(code)) out += String.fromCharCode(code);
        at += 6;
      } else {
        out += ESCAPES[next] ?? next;
        at += 2;
      }
      from = at;
    }
    return { text: withoutHalf(out + text.slice(from)), closed: false };
  };

  const value = (depth: number, key: string | null): unknown => {
    space();
    if (end()) return undefined;
    const char = text[at] as string;
    if (char === '"') {
      const result = string();
      if (!result.closed && depth === 1) open = key;
      return result.text;
    }
    if (char === '{') return object(depth + 1);
    if (char === '[') {
      at++;
      const items: unknown[] = [];
      while (true) {
        space();
        if (end()) return items;
        if (text[at] === ']') {
          at++;
          return items;
        }
        if (text[at] === ',') {
          at++;
          continue;
        }
        const before = at;
        const item = value(depth + 1, null);
        if (item !== undefined) items.push(item);
        if (at === before) at++;
      }
    }
    const from = at;
    while (!end() && !/[\s,}\]]/.test(text[at] as string)) at++;
    // A number that stops at the very end may still grow.
    if (end()) return undefined;
    try {
      return JSON.parse(text.slice(from, at)) as unknown;
    } catch {
      return undefined;
    }
  };

  const object = (depth: number): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    at++;
    while (true) {
      space();
      if (end()) return out;
      const char = text[at];
      if (char === '}') {
        at++;
        return out;
      }
      if (char !== '"') {
        at++;
        continue;
      }
      const key = string();
      if (!key.closed) return out;
      space();
      if (text[at] !== ':') return out;
      at++;
      const item = value(depth, key.text);
      if (item !== undefined && key.text !== '__proto__') out[key.text] = item;
    }
  };

  space();
  if (text[at] !== '{') return { value: {}, open: null };
  return { value: object(1), open };
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
/** Half of an emoji shows as a broken mark, so it waits for its other half. */
const withoutHalf = (text: string) => (/[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text);

/**
 * Reads finished arguments. Some models put real line breaks inside text, which JSON doesn't
 * allow but which can only mean one thing. Anything else that's wrong gives null: guessing
 * could cut a file short.
 */
export function readWhole(text: string): Record<string, unknown> | null {
  for (const attempt of [text.trim() === '' ? '{}' : text, escapeInside(text)]) {
    try {
      const value = JSON.parse(attempt) as unknown;
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
      // Some servers wrap the arguments in one more layer of text.
      if (typeof value === 'string' && value !== text) return readWhole(value);
      return null;
    } catch {
      // Try the next one.
    }
  }
  return null;
}
function escapeInside(text: string): string {
  let inside = false;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (inside && char === '\\') {
      out += char + (text[++i] ?? '');
      continue;
    }
    if (char === '"') inside = !inside;
    if (inside && char < ' ') {
      out += char === '\n' ? '\\n' : char === '\t' ? '\\t' : char === '\r' ? '\\r' : '';
    } else out += char;
  }
  return out;
}

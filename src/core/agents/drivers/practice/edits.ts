/** Small changes to a file that are found again by their surroundings, not by line number. */

/** One place where something gets typed. */
export interface Typed {
  /** Where the hand starts, in the text as it is at that moment. */
  at: number;
  /** Characters that are selected and typed over. */
  over: number;
  text: string;
}
export interface Edit {
  /** Function this belongs to, for the watch panel: `App.pourAgain`. */
  name?: string;
  isDone(text: string): boolean;
  /** Null when the place isn't there anymore, because the person changed the file. */
  find(text: string): Typed | null;
  /** Nice to have: when its place is gone, the rest still works. */
  optional?: boolean;
}

/** Types new lines after the first match of a pattern. */
export function after(pattern: RegExp, text: string, done: string, name?: string): Edit {
  return {
    name,
    isDone: (all) => all.includes(done),
    find: (all) => {
      const match = pattern.exec(all);
      return match ? { at: match.index + match[0].length, over: 0, text } : null;
    },
  };
}
export function replace(wanted: string, text: string, name?: string): Edit {
  return {
    name,
    isDone: (all) => all.includes(text),
    find: (all) => {
      const at = all.indexOf(wanted);
      return at === -1 ? null : { at, over: wanted.length, text };
    },
  };
}
/** At the end of the file, after one empty line. */
export function atEnd(text: string, done: string, name?: string): Edit {
  return {
    name,
    isDone: (all) => all.includes(done),
    find: (all) => {
      const body = all.trimEnd();
      return { at: body.length, over: all.length - body.length, text: `${body ? '\n\n' : ''}${text}\n` };
    },
  };
}
/** A new import, in its alphabetical place among the others from the same folder. */
export function importLine(name: string, from: string): Edit {
  const line = `import { ${name} } from '${from}';`;
  const folder = from.slice(0, from.lastIndexOf('/') + 1);
  return {
    isDone: (all) => new RegExp(`import[^;]*\\b${name}\\b[^;]*from`).test(all),
    find: (all) => {
      const imports = [...all.matchAll(/^import [^;]*? from ['"]([^'"]+)['"];?$/gm)];
      if (imports.length === 0) return null;
      const near = imports.filter((m) => m[1]?.startsWith(folder));
      const next = near.find((m) => (m[1] ?? '') > from);
      if (next) return { at: next.index, over: 0, text: `${line}\n` };
      const last = near.at(-1) ?? imports.at(-1);
      return last ? { at: last.index + last[0].length, over: 0, text: `\n${line}` } : null;
    },
  };
}
/** One more name in an import that's already there. */
export function importName(name: string, from: string): Edit {
  const pattern = new RegExp(`import \\{([^}]*)\\} from '${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}';`);
  return {
    isDone: (all) => new RegExp(`\\b${name}\\b`).test(pattern.exec(all)?.[1] ?? ''),
    find: (all) => {
      const match = pattern.exec(all);
      if (!match) return null;
      const names = (match[1] ?? '')
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);
      const place = names.findIndex((n) => n > name);
      const start = match.index + match[0].indexOf('{') + 1;
      if (place === -1) return { at: start + (match[1] ?? '').trimEnd().length, over: 0, text: `, ${name}` };
      const before = names[place] as string;
      return { at: start + (match[1] ?? '').indexOf(before), over: 0, text: `${name}, ` };
    },
  };
}

export type State =
  | { kind: 'done' }
  /** Finished text, and what to type to get there. */
  | { kind: 'ready'; after: string; typing: Array<{ typed: Typed; name?: string }> }
  | { kind: 'blocked' };

/** Works out what's left to do in a file. `text` is null when there is no such file. */
export function plan(text: string | null, edits: Edit[]): State {
  if (text === null) return { kind: 'blocked' };
  let now = text;
  const typing: Array<{ typed: Typed; name?: string }> = [];
  for (const edit of edits) {
    if (edit.isDone(now)) continue;
    const typed = edit.find(now);
    if (!typed) {
      if (edit.optional) continue;
      return { kind: 'blocked' };
    }
    typing.push({ typed, name: edit.name });
    now = now.slice(0, typed.at) + typed.text + now.slice(typed.at + typed.over);
  }
  return typing.length === 0 ? { kind: 'done' } : { kind: 'ready', after: now, typing };
}

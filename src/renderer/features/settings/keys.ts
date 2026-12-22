/** Reading and comparing keyboard shortcuts. Always written as `Ctrl+Alt+Shift+Key`. */
import type { Command } from '../../workspace/registry';

export type OwnKeys = Record<string, string | null>;

const NAMES: Record<string, string> = {
  arrowleft: 'Left',
  arrowright: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  esc: 'Escape',
  return: 'Enter',
  del: 'Delete',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  ' ': 'Space',
  // Plus and equals share a key on most boards.
  '+': '=',
};
const nameOf = (key: string) =>
  NAMES[key.toLowerCase()] ??
  (key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1).toLowerCase());

/** `shift + ctrl+p` and `Ctrl+Shift+P` are the same keys, so they get the same text. */
export function tidyKeys(keys: string): string {
  const text = keys.trim();
  const parts = text.endsWith('++') ? [...text.slice(0, -2).split('+'), '='] : text.split('+');
  const key = nameOf(parts.pop()?.trim() || '');
  const held = parts.map((p) => p.trim().toLowerCase());
  const has = (...names: string[]) => names.some((name) => held.includes(name));
  return [has('ctrl', 'cmd', 'meta') && 'Ctrl', has('alt', 'option') && 'Alt', has('shift') && 'Shift', key]
    .filter(Boolean)
    .join('+');
}

/** What the key says without Shift, for the keys that write no letter: `Ctrl+Shift+,` and not `Ctrl+Shift+<`. */
const PLACES: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
};
type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & {
  getModifierState?: (key: string) => boolean;
};
const mac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac OS');

/** The keys being held, and whether the last one (the one that isn't Ctrl, Alt or Shift) is there. */
export function heldKeys(event: KeyPress): { keys: string; complete: boolean } {
  const parts: string[] = [];
  if (mac ? event.metaKey : event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const { key, code } = event;
  const holding = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Dead', 'Process'].includes(
    key,
  );
  // AltGr writes characters, and the app leaves those alone, so they can't be a shortcut either.
  const writing = event.getModifierState?.('AltGraph') ?? false;
  if (holding || writing || !key) return { keys: parts.join('+'), complete: false };
  const digit = /^Digit(\d)$/.exec(code)?.[1];
  const name = /^[a-z0-9]$/i.test(key) ? nameOf(key) : (digit ?? PLACES[code] ?? nameOf(key));
  return { keys: [...parts, name].join('+'), complete: true };
}

/** Why some keys can't be a shortcut, in words for the person. Null when they're fine. */
export function whyNot(keys: string): string | null {
  if (/^F([1-9]|1\d|2[0-4])$/.test(keys.replace(/^Shift\+/, ''))) return null;
  if (!/^(Ctrl|Alt)\+/.test(keys)) return 'Add Ctrl or Alt, so you can still type with that key.';
  if (/^Ctrl\+[ACVXYZ]$/.test(keys)) return 'Those keys copy, paste and undo everywhere in Windows.';
  if (['Alt+F4', 'Alt+Tab', 'Alt+Escape', 'Alt+Space', 'Ctrl+Escape', 'Ctrl+Alt+Delete'].includes(keys))
    return 'Windows keeps those keys for itself.';
  return null;
}

/** The keys a command has now: the person's own, or the ones it came with. Null when it has none. */
export function keysOf(command: Pick<Command, 'id' | 'keys'>, own: OwnKeys): string | null {
  const choice = own[command.id];
  const keys = choice === undefined ? command.keys : choice;
  return keys ? tidyKeys(keys) : null;
}
export function isChanged(command: Pick<Command, 'id' | 'keys'>, own: OwnKeys): boolean {
  if (!Object.hasOwn(own, command.id)) return false;
  return keysOf(command, own) !== keysOf(command, {});
}

export interface Clash<C> {
  /** The other commands with the same keys. */
  others: C[];
  /** They came that way, and each only works in its own place, like finding in a file or in the blueprint. */
  meant: boolean;
}
/** Commands that answer to the same keys. Commands without a clash aren't in it. */
export function findClashes<C extends Pick<Command, 'id' | 'keys' | 'when'>>(
  commands: C[],
  own: OwnKeys,
): Map<string, Clash<C>> {
  const byKeys = new Map<string, C[]>();
  for (const command of commands) {
    const keys = keysOf(command, own);
    if (keys) byKeys.set(keys, [...(byKeys.get(keys) ?? []), command]);
  }
  const clashes = new Map<string, Clash<C>>();
  for (const group of byKeys.values()) {
    if (group.length < 2) continue;
    const meant = group.every((c) => c.when && !isChanged(c, own));
    for (const command of group) {
      clashes.set(command.id, { others: group.filter((c) => c !== command), meant });
    }
  }
  return clashes;
}

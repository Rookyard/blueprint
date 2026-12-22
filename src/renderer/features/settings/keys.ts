/** What the keyboard settings need to know about shortcuts, on top of `workspace/keys.ts`. */

import { isMac } from '../../../shared';
import { keysOf } from '../../workspace/keys';
import { takenByMac, writesOnMac } from '../../workspace/keys-mac';
import type { Command } from '../../workspace/registry';

export type OwnKeys = Record<string, string | null>;

/** Why some keys can't be a shortcut, in words for the person. Null when they're fine. */
export function whyNot(keys: string): string | null {
  return isMac ? whyNotOnMac(keys) : whyNotOnWindows(keys);
}
function whyNotOnMac(keys: string): string | null {
  if (takenByMac(keys)) return 'macOS keeps those keys for itself.';
  if (/^F([1-9]|1\d|2[0-4])$/.test(keys.replace(/^Shift\+/, ''))) return null;
  if (writesOnMac(keys)) return 'Option writes characters with that key. Add Command or Control.';
  if (!/^(Ctrl|Control|Alt)\+/.test(keys))
    return 'Add Command or Control, so you can still type with that key.';
  if (/^Ctrl\+([ACVXZ]|Shift\+Z)$/.test(keys)) return 'Those keys copy, paste and undo everywhere on a Mac.';
  return null;
}
function whyNotOnWindows(keys: string): string | null {
  if (/^F([1-9]|1\d|2[0-4])$/.test(keys.replace(/^Shift\+/, ''))) return null;
  if (!/^(Ctrl|Alt)\+/.test(keys)) return 'Add Ctrl or Alt, so you can still type with that key.';
  if (/^Ctrl\+[ACVXYZ]$/.test(keys)) return 'Those keys copy, paste and undo everywhere in Windows.';
  if (['Alt+F4', 'Alt+Tab', 'Alt+Escape', 'Alt+Space', 'Ctrl+Escape', 'Ctrl+Alt+Delete'].includes(keys))
    return 'Windows keeps those keys for itself.';
  return null;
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

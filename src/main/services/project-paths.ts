/**
 * What a folder's path means, worked out without touching the disk. The platform is an argument,
 * so the Windows rules can be tested anywhere.
 */
import path from 'node:path';
import { AppError, system } from '../../shared';

type Platform = NodeJS.Platform;
const rules = (platform: Platform) => (platform === 'win32' ? path.win32 : path.posix);

/** Turns what a picker, a drop or a person gave into one absolute path without a trailing slash. */
export function cleanRoot(input: string, platform: Platform): string {
  const p = rules(platform);
  let raw = input.trim().replace(/^"(.*)"$/, '$1');
  if (platform === 'win32') {
    // `\\?\C:\...` is a spelling for programs. Everything else here expects the plain one.
    raw = raw.replace(/^[\\/]{2}\?[\\/]UNC[\\/]/i, '\\\\').replace(/^[\\/]{2}\?[\\/]/, '');
    if (/^[a-z]:$/i.test(raw)) raw += '\\';
    // `C:code` and `\code` mean different folders depending on where a program was started.
    if (!/^([a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(raw)) raw = '';
  }
  if (!raw || !p.isAbsolute(raw)) {
    throw new AppError('no-folder', "That isn't the full address of a folder.", 'Pick the folder instead.');
  }
  const root = p.normalize(raw);
  const top = p.parse(root).root;
  const bare = root.length > top.length ? root.replace(platform === 'win32' ? /[\\/]+$/ : /\/+$/, '') : root;
  return platform === 'win32' ? bare.replace(/^[a-z]:/, (drive) => drive.toUpperCase()) : bare;
}

/** Two spellings of one folder give the same key. Windows doesn't care about letter case. */
export function rootKey(root: string, platform: Platform): string {
  return platform === 'win32' ? root.replace(/[\\/]+$/, '').toLowerCase() : root.replace(/(?<=.)\/+$/, '');
}

export const isNetwork = (root: string, platform: Platform): boolean =>
  platform === 'win32' && /^[\\/]{2}/.test(root);

/** The drive or network share a folder is on: `D:` or `\\nas\code`. */
export function driveOf(root: string, platform: Platform): string {
  return rules(platform)
    .parse(root)
    .root.replace(/(?<=.)[\\/]+$/, '');
}

export function nameOf(root: string, platform: Platform): string {
  return rules(platform).basename(root) || driveOf(root, platform) || root;
}

export interface KnownPlaces {
  home: string;
  /** Folders with a name people know, such as Documents and Desktop. */
  named: Array<{ name: string; path: string }>;
  /** Windows, Program Files and their like. */
  system: string[];
}

/** Says why a folder is far too big to be one project. Null when it's fine. */
export function tooBroad(root: string, places: KnownPlaces, platform: Platform): string | null {
  const p = rules(platform);
  const key = (place: string) => rootKey(p.normalize(place), platform);
  const here = key(root);
  if (here === key(p.parse(root).root)) {
    if (platform !== 'win32') return "That's the whole computer.";
    const drive = driveOf(root, platform);
    return isNetwork(root, platform)
      ? `That's everything on the network share ${drive}.`
      : `That's the whole ${drive} drive.`;
  }
  if (here === key(places.home)) return "That's your whole home folder.";
  if (here === key(p.dirname(places.home))) return "That's the home folder of everyone on this computer.";
  const named = places.named.find((place) => key(place.path) === here);
  if (named) return `That's your whole ${named.name} folder.`;
  const system = places.system.find((place) => {
    const one = key(place);
    return here === one || here.startsWith(`${one}${p.sep}`);
  });
  if (system) return 'That folder belongs to the system. Changing files there can break programs.';
  return null;
}

/** Programs that agents and the terminal start can't work in a folder with a longer address. */
const LONGEST_ROOT = 240;
export const isTooLong = (root: string, platform: Platform): boolean =>
  platform === 'win32' && root.length > LONGEST_ROOT;

const onWindows = system.system === 'windows';
/** Says what's wrong with a name for a new folder, following the Windows rules everywhere. */
export function folderNameProblem(name: string): { message: string; hint: string } | null {
  if (!name) return { message: 'Give the project a name.', hint: 'Its folder gets the same name.' };
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Windows refuses exactly these
  const bad = /[<>:"/\\|?*\u0000-\u001f]/.exec(name)?.[0];
  if (bad) {
    const shown = bad < ' ' ? 'an invisible character' : bad;
    return {
      message: onWindows
        ? `Windows doesn't allow ${shown} in a folder name.`
        : `A folder name with ${shown} doesn't work on Windows.`,
      hint: 'Letters, numbers, spaces and dashes are safe.',
    };
  }
  if (/[. ]$/.test(name)) {
    return {
      message: onWindows
        ? "Windows doesn't allow a folder name that ends with a dot or a space."
        : "A folder name that ends with a dot or a space doesn't work on Windows.",
      hint: 'Take off the end.',
    };
  }
  if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i.test(name)) {
    return { message: `Windows keeps the name ${name} for itself.`, hint: 'Add another word to it.' };
  }
  if (name.length > 120)
    return { message: "That name is too long for a folder's name.", hint: 'Shorten it.' };
  return null;
}

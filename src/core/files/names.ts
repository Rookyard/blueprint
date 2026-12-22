/** Which names a file or folder may have. Windows is the strictest, so its rules count everywhere. */
import { system } from '../../shared';

const isWindows = system.system === 'windows';
const LONGEST = 255;
const deviceNames = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;

/** Windows opens a device for these instead of a file, and reading one can wait forever. */
export const isDevice = (name: string): boolean => deviceNames.test(name.replace(/[. ]+$/, ''));

/** Null when the name is fine, or one sentence about what's wrong with it. */
export function problemWithName(name: string): string | null {
  if (name.trim() === '') return 'Type a name first.';
  if (name === '.' || name === '..') return `"${name}" already means a folder. Pick another name.`;
  const forbidden = /[<>:"|?*/\\]/.exec(name)?.[0];
  if (forbidden)
    return isWindows
      ? `Windows doesn't allow ${forbidden} in a name.`
      : `A name with ${forbidden} doesn't work on Windows.`;
  for (const char of name) {
    if (char.charCodeAt(0) < 32) return "That name has a character in it that can't be seen.";
  }
  if (/[. ]$/.test(name)) {
    const end = name.endsWith('.') ? 'dot' : 'space';
    return isWindows
      ? `Windows doesn't allow a name that ends with a ${end}.`
      : `A name that ends with a ${end} doesn't work on Windows.`;
  }
  const stem = (name.split('.')[0] ?? '').trimEnd();
  // The same words everywhere: it's Windows that does this, also for someone who gets the project later.
  if (deviceNames.test(stem)) return `Windows keeps the name ${stem} for itself.`;
  if (name.length > LONGEST) return 'That name is too long.';
  return null;
}

/** `cart.test.ts` is `cart` and `.test.ts`, so a copy of a test is still a test. */
export function splitName(name: string): { stem: string; ending: string } {
  const double = /^(.+?)(\.(?:test|spec|stories|module|config|min|d|tar)\.[a-z0-9]+)$/i.exec(name);
  if (double) return { stem: double[1] ?? '', ending: double[2] ?? '' };
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { stem: name.slice(0, dot), ending: name.slice(dot) } : { stem: name, ending: '' };
}

/** `tea.ts` gives `tea copy.ts`, then `tea copy 2.ts`, then `tea copy 3.ts`. */
export function copyName(name: string, number: number, isFolder = false): string {
  const { stem, ending } = isFolder ? { stem: name, ending: '' } : splitName(name);
  const plain = stem.replace(/ copy( \d+)?$/, '');
  return `${plain} copy${number > 1 ? ` ${number}` : ''}${ending}`;
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** The order people expect: `step 2` before `step 10`, and capitals don't matter. */
export const compareNames = (a: string, b: string): number => names.compare(a, b) || (a < b ? -1 : 1);

/**
 * Files are written under a name like this first and then renamed, so half a file is never seen.
 * The folder watcher and every list leave these out.
 */
export const temporaryName = (random: string): string => `.~${random}.tmp`;
export const isTemporaryName = (name: string): boolean => /^\.~[0-9a-f]{12}\.tmp$/.test(name);

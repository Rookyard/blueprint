/** The environment a terminal starts with: the person's own, without Blueprint's insides. */
import { PRODUCT } from '../../shared/product';
import { type Computer, readEnv, registryValues, thisComputer } from './shells';

/** Settings of ours, Electron's or the build tools' that would change how the person's programs run. */
const ours = /^(ELECTRON_|BLUEPRINT_|CHROME_|VITE_|VITEST|NODE_OPTIONS$|NODE_ENV$|npm_|INIT_CWD$)/i;

export function cleanEnvironment(
  env: Record<string, string | undefined>,
  version: string,
  extra: Record<string, string | undefined> = {},
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    // Windows keeps hidden entries such as `=C:` that can't be passed on.
    if (value !== undefined && !ours.test(name) && !name.startsWith('=')) clean[name] = value;
  }
  clean.TERM = 'xterm-256color';
  clean.COLORTERM = 'truecolor';
  clean.TERM_PROGRAM = PRODUCT.name;
  clean.TERM_PROGRAM_VERSION = version;
  for (const [name, value] of Object.entries(extra)) if (value !== undefined) clean[name] = value;
  return clean;
}

/**
 * An app from the Dock gets no language, and without one programs take é for two strange characters.
 * Terminal.app fills it in the same way: the person's own language and region where macOS has it.
 */
export async function languageOnMac(
  env: Record<string, string | undefined>,
  exists: (file: string) => Promise<boolean>,
  locale = Intl.DateTimeFormat().resolvedOptions().locale,
): Promise<Record<string, string>> {
  if (env.LC_ALL || env.LC_CTYPE || env.LANG) return {};
  const [language, ...rest] = locale.split('-');
  const region = rest.findLast((part) => /^[A-Z]{2}$/.test(part));
  const own = region ? `${language}_${region}.UTF-8` : null;
  const known = own !== null && (await exists(`/usr/share/locale/${own}/LC_COLLATE`));
  return { LANG: known ? own : 'en_US.UTF-8' };
}

/**
 * A program installed while Blueprint is open is on the new PATH, not on ours. Reads the PATH that
 * Windows would give a new program and adds what's missing, so "npm isn't recognized" doesn't happen.
 */
export async function freshPath(computer: Computer = thisComputer): Promise<string | undefined> {
  const now = readEnv(computer.env, 'Path');
  if (computer.platform !== 'win32') return now;
  const [machine, user] = await Promise.all([
    computer.registry('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', '/v', 'Path'),
    computer.registry('HKCU\\Environment', '/v', 'Path'),
  ]);
  const expand = (text: string) =>
    text.replace(/%([^%]+)%/g, (whole, name: string) => readEnv(computer.env, name) ?? whole);
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const list of [now, registryValues(machine).Path, registryValues(user).Path]) {
    for (const folder of (list ?? '').split(';')) {
      const clean = expand(folder.trim());
      const key = clean.toLowerCase().replace(/[\\/]+$/, '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      folders.push(clean);
    }
  }
  return folders.join(';');
}

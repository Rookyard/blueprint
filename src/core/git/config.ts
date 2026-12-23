/**
 * Reads a repository's own settings as text, before any git program looks at them. Git has settings
 * that start programs, and a project someone downloaded may bring its own.
 */
import { hideTokens } from './words';

export interface Setting {
  /** Section and name in small letters, what's in between as it's written: `filter.LFS.clean`. */
  key: string;
  value: string;
}

/** Git's own format: sections, quotes, comments, and lines that go on after a backslash. */
export function readConfig(text: string): Setting[] {
  const settings: Setting[] = [];
  let section = '';
  let i = text.startsWith('\ufeff') ? 1 : 0;
  const { length } = text;
  const lineEnd = () => {
    while (i < length && text[i] !== '\n') i++;
  };
  while (i < length) {
    const char = text[i] as string;
    if (/\s/.test(char)) i++;
    else if (char === '#' || char === ';') lineEnd();
    else if (char === '[') {
      const head = /\[\s*([\w.-]+)\s*(?:"((?:\\.|[^"\\\n])*)")?\s*\]/y;
      head.lastIndex = i;
      const found = head.exec(text);
      if (!found) {
        lineEnd();
        continue;
      }
      i = head.lastIndex;
      const inside = found[2]?.replace(/\\(.)/g, '$1');
      section = (found[1] ?? '').toLowerCase() + (inside === undefined ? '' : `.${inside}`);
    } else {
      const name = /[^\s=#;[\]]+/y;
      name.lastIndex = i;
      const found = name.exec(text);
      if (!found) {
        i++;
        continue;
      }
      i = name.lastIndex;
      while (text[i] === ' ' || text[i] === '\t') i++;
      let value = 'true';
      if (text[i] === '=') {
        i++;
        [value, i] = readValue(text, i);
      } else lineEnd();
      settings.push({ key: `${section}.${found[0].toLowerCase()}`, value });
    }
  }
  return settings;
}

function readValue(text: string, start: number): [string, number] {
  let i = start;
  let value = '';
  /** Spaces only count once something follows them. */
  let spaces = '';
  let quoted = false;
  for (; i < text.length; i++) {
    const char = text[i] as string;
    if (char === '\n') break;
    if (char === '\r' && text[i + 1] === '\n') continue;
    if (!quoted && (char === '#' || char === ';')) {
      while (i < text.length && text[i] !== '\n') i++;
      break;
    }
    if (!quoted && /\s/.test(char)) {
      if (value !== '') spaces += char;
      continue;
    }
    value += spaces;
    spaces = '';
    if (char === '"') quoted = !quoted;
    else if (char === '\\') {
      i++;
      if (text[i] === '\r' && text[i + 1] === '\n') i++;
      const next = text[i];
      if (next === '\n' || next === undefined) continue;
      value += { n: '\n', t: '\t', b: '\b' }[next] ?? next;
    } else value += char;
  }
  return [value, i];
}

/** The last one wins, like in git. */
export const settingOf = (settings: Setting[], key: string): string | undefined =>
  settings.findLast((setting) => setting.key === key)?.value;

const SWITCH = /^(true|false|yes|no|on|off|\d+|)$/i;
const said = (value: string) => {
  const line = hideTokens(value)
    // A helper made of one line often has the password right in it.
    .replace(/\b(\w*(?:password|passwd|token|secret)\s*[=:]\s*)[^\s;"']+/gi, '$1[hidden]')
    .replace(/\s+/g, ' ')
    .trim();
  return `"${line.length > 120 ? `${line.slice(0, 119)}…` : line}"`;
};

const isOff = (value: string) => /^(false|no|off|0+)$/i.test(value.trim());

/**
 * What one setting would run, in plain words. Also what it does behind someone's back when they send
 * something: another server than the one that's shown, or none of the checks. Null for all the others.
 */
export function runs({ key, value }: Setting): string | null {
  const section = key.slice(0, key.indexOf('.'));
  const name = key.slice(key.lastIndexOf('.') + 1);
  const between = key.slice(section.length + 1, Math.max(section.length + 1, key.lastIndexOf('.')));
  const what = said(value);
  if (value.trim() === '') return null;
  if (section === 'include' || section === 'includeif') {
    return name === 'path' ? `It takes more settings from another file, ${what}.` : null;
  }
  if (section === 'alias') {
    return value.trimStart().startsWith('!') ? `Its own command "git ${name}" runs ${what}.` : null;
  }
  if (section === 'filter' && ['clean', 'smudge', 'process'].includes(name)) {
    return `It runs ${what} on files on their way in and out of git.`;
  }
  if (section === 'url' && (name === 'insteadof' || name === 'pushinsteadof')) {
    return `It goes to ${said(between)} ${name === 'insteadof' ? 'instead of' : 'when you send something to'} ${what}.`;
  }
  if (section === 'http' || (section === 'remote' && name.startsWith('proxy'))) {
    if (name === 'sslverify' && isOff(value))
      return "It doesn't check that a server is the one it says it is.";
    if (name === 'proxy') return `It sends everything for the server through ${what}.`;
    if (name === 'curloptresolve') return `It decides where a server is: ${what}.`;
    if (['sslcainfo', 'sslcapath'].includes(name)) return `It trusts servers that ${what} vouches for.`;
    if (name === 'savecookies' && !isOff(value)) return 'It writes what a server says into a file.';
  }
  if (section === 'credential' && name === 'helper') return `It asks ${what} for your sign-in.`;
  if (section === 'core') {
    if (name === 'fsmonitor')
      return SWITCH.test(value) ? null : `It runs ${what} every time git looks for changes.`;
    if (name === 'hookspath') return `It runs scripts from ${what} when you commit, switch or push.`;
    if (name === 'sshcommand' || name === 'gitproxy') return `It runs ${what} to reach the server.`;
    if (name === 'askpass') return `It runs ${what} to ask for passwords.`;
    if (name === 'alternaterefscommand') return `It runs ${what} when it talks to a server.`;
  }
  if (section === 'diff' && ['external', 'command', 'textconv'].includes(name)) {
    return `It runs ${what} to compare files.`;
  }
  if (section === 'merge' && name === 'driver') return `It runs ${what} to bring two versions together.`;
  if (['difftool', 'mergetool'].includes(section) && ['cmd', 'path'].includes(name)) {
    return `It runs ${what} to compare or bring together files.`;
  }
  if (section === 'gpg' && (name === 'program' || name === 'defaultkeycommand')) {
    return `It runs ${what} to sign commits.`;
  }
  if (section === 'remote' && ['uploadpack', 'receivepack', 'vcs'].includes(name)) {
    return `It runs ${what} to talk to the server ${between}.`;
  }
  if (section === 'protocol' && name === 'allow' && !/^(never|user)$/i.test(value)) {
    return `It allows ${between ? `the ${between} way` : 'every way'} of reaching a server, and some of those run programs.`;
  }
  if (section === 'submodule' && name === 'update') {
    return value.trimStart().startsWith('!') ? `It runs ${what} for the project inside ${between}.` : null;
  }
  // Whatever a later git calls it: names like these hold a program, and so does a value with a "!".
  const program = /(command|cmd|program|editor|pager|hook|helper|driver|textconv|askpass|proxycommand)$/;
  if (program.test(name) && !SWITCH.test(value)) return `Its setting ${key} runs ${what}.`;
  if (section === 'pager' && !SWITCH.test(value)) return `Its setting ${key} runs ${what}.`;
  return null;
}

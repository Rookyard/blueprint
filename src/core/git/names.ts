/** Names of branches, tags and servers. A name that starts with a dash would be read as an option. */
import { AppError } from '../../shared';

/** Null when git takes it, or one sentence about what's wrong with it. */
export function problemWithRef(name: string): string | null {
  if (name === '') return 'Type a name first.';
  if (name.startsWith('-')) return "A name can't start with a dash.";
  if (/\s/.test(name)) return "A name can't have spaces. Use a dash instead.";
  const bad = /[~^:?*[\\]|\.\.|@\{/.exec(name)?.[0];
  if (bad) return `Git doesn't allow ${bad} in a name.`;
  for (const char of name) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return "That name has a character in it that can't be seen.";
  }
  if (name === '@' || name === 'HEAD') return `Git keeps the name ${name} for itself.`;
  const parts = name.split('/');
  if (parts.includes('')) return "A slash can't stand at the start, at the end or next to another one.";
  if (parts.some((part) => part.startsWith('.'))) return 'No part of a name can start with a dot.';
  if (parts.some((part) => part.endsWith('.lock')) || name.endsWith('.'))
    return `A name can't end with ${name.endsWith('.') ? 'a dot' : '.lock'}.`;
  return name.length > 200 ? 'That name is too long.' : null;
}
export function goodName(name: string): string {
  const clean = name.trim();
  const problem = problemWithRef(clean);
  if (problem) throw new AppError('bad-name', problem);
  return clean;
}
/** Something that names a commit: a branch, a tag, an id. Never an option, a range or a search. */
export function goodCommit(id: string): string {
  if (id.startsWith('-') || !/^[^\s~^:?*[\\]+$/.test(id) || id.includes('..') || id.length > 300) {
    throw new AppError('no-commit', "That commit isn't here.");
  }
  return id;
}

const HOSTS = /^(github\.com|gitlab\.com|bitbucket\.org|gitlab\.[\w.-]+|github\.[\w.-]+)$/i;
/** The page people open in a browser, for servers that are known to have one. */
export function pageOf(address: string): string | undefined {
  const web = /^(?:https?|ssh|git):\/\/(?:[^/@\s]*@)?([\w.-]+)(?::\d+)?\/(.+)$/i.exec(address);
  const short = web ? null : /^(?:[\w.-]+@)([\w.-]+):(?!\/\/)(.+)$/.exec(address);
  const [, host, path] = web ?? short ?? [];
  if (!host || !path || !HOSTS.test(host)) return undefined;
  const clean = path
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  const parts = clean.split('/');
  if (parts.length < 2 || parts.some((part) => !/^[\w.~-]+$/.test(part) || /^\.+$/.test(part)))
    return undefined;
  return `https://${host.toLowerCase()}/${parts.join('/')}`;
}

/** An address git may use for a server. `ext::` and the like run programs. */
export function problemWithAddress(address: string): string | null {
  if (address === '') return 'Type the address first.';
  if (address.startsWith('-')) return "An address can't start with a dash.";
  if (/[\r\n\0]/.test(address)) return 'An address is one line.';
  if (/^[\w+.-]+::/.test(address)) return "That kind of address runs a program, so it can't be used here.";
  const scheme = /^([a-z][\w+.-]*):\/\//i.exec(address)?.[1]?.toLowerCase();
  if (scheme && !['https', 'http', 'ssh', 'git', 'file'].includes(scheme)) {
    return `Git doesn't know addresses that start with ${scheme}.`;
  }
  return null;
}

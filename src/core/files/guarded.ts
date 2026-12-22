import { baseName, type ProjectPath } from '../../shared';
import { PRODUCT } from '../../shared/product';

/** Folders whose files make git, editors or agents run something, or decide what an agent may do. */
const FOLDERS = new Set([
  '.git',
  '.hg',
  '.svn',
  PRODUCT.projectFolder,
  '.husky',
  '.vscode',
  '.idea',
  '.devcontainer',
  '.claude',
  '.codex',
  '.gemini',
  '.cursor',
  '.grok',
  '.opencode',
  '.goose',
  '.agents',
]);
const FILES = new Set([
  '.mcp.json',
  '.envrc',
  '.npmrc',
  '.yarnrc.yml',
  '.gitconfig',
  '.gitmodules',
  'opencode.json',
]);

/**
 * How Windows would read a name: capitals don't matter, dots and spaces at the end fall off, and
 * `GIT~1` is the short name it gives `.git`.
 */
const plain = (name: string) => name.toLowerCase().replace(/[. ]+$/, '');
/** The short names Windows makes up for long ones, such as `GIT~1` or `CLAUDE~1`. */
export const isShortName = (name: string): boolean => /^[^.~]{1,6}~\d+(\.[^.]{0,3})?$/.test(name);

/** Changing this file is more than changing code: other programs act on it. */
export function isGuarded(path: ProjectPath): boolean {
  const parts = path.split(/[\\/]/).map(plain);
  return parts.some((part) => FOLDERS.has(part) || isShortName(part)) || FILES.has(parts.at(-1) ?? '');
}

/** Files whose contents are somebody's keys. They're never read without asking. */
export function looksPrivate(path: ProjectPath): boolean {
  const name = baseName(path).toLowerCase();
  if (/\.(example|sample|template|dist)$/.test(name)) return false;
  return (
    /^\.env(\..+)?$/.test(name) ||
    /\.(pem|key|pfx|p12|keystore|jks|kdbx)$/.test(name) ||
    /^id_(rsa|dsa|ecdsa|ed25519)$/.test(name) ||
    /^(\.npmrc|\.netrc|_netrc|\.pypirc|\.htpasswd|credentials|credentials\.json)$/.test(name) ||
    /^(secrets?|service[-_]?account.*)\.(json|ya?ml|toml|env)$/.test(name)
  );
}

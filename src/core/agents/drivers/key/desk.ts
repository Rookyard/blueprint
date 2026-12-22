/** The project as our own agent sees it: files with safe paths, readable text and no surprises. */
import ignore, { type Ignore } from 'ignore';
import { AppError, baseName, joinPath, PRODUCT, type ProjectPath } from '../../../../shared';
import { type Folder, looksBinary, toBytes, toText } from '../../../platform';
import { projectPathOf } from '../blueprint-tools';

const TOO_BIG = 1024 * 1024;
const HIDDEN = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  '.DS_Store',
  'Thumbs.db',
  PRODUCT.projectFolder,
]);
const WALK_MOST = 20_000;

export interface TextFile {
  /** With plain "\n" line ends, whatever the file on disk uses. */
  text: string;
  eol: '\n' | '\r\n';
  /** Some Windows programs put an invisible mark at the start. It stays. */
  mark: string;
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

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export class Desk {
  constructor(
    readonly folder: Folder,
    private root: string | null,
  ) {}

  /**
   * Turns what the agent wrote into a path inside the project, or refuses. The folder checks
   * links once more when it opens the file.
   */
  path(input: string, use: 'read' | 'write' = 'read'): ProjectPath {
    const path = projectPathOf(this.root, input.trim());
    const parts = path.split('/');
    const odd =
      // "C:file" and "file.txt:hidden" mean something else on Windows, and so do names like "nul".
      // It also drops dots and spaces at the end of a name, so "safe.txt." would be another file.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point.
      /[:\u0000-\u001f]/.test(path) || parts.some((p) => RESERVED.test(p) || /[. ]$/.test(p));
    if (odd) throw new AppError('odd-path', `"${input}" isn't a file name that works everywhere.`);
    if (use === 'write') {
      if (path === '') throw new AppError('odd-path', 'That is the project folder, not a file.');
      const guarded = parts.find((p) =>
        ['.git', '.hg', '.svn', PRODUCT.projectFolder].includes(p.toLowerCase()),
      );
      if (guarded) throw new AppError('guarded', `Files in ${guarded} aren't yours to change.`);
    }
    return path;
  }

  /** Null when there is no such file. Throws when it isn't text. */
  async read(path: ProjectPath): Promise<TextFile | null> {
    const stat = await this.folder.stat(path);
    if (!stat) return null;
    if (stat.kind === 'folder')
      throw new AppError('folder', `${path || 'That'} is a folder. Use list_files.`);
    if (stat.size > TOO_BIG) throw new AppError('too-big', `${path} is too big to read (over 1 MB).`);
    const bytes = await this.folder.read(path);
    if (!bytes) return null;
    if (looksBinary(bytes)) throw new AppError('binary', `${path} isn't text.`);
    const raw = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    const mark = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = raw.slice(mark.length);
    return { text: body.replace(/\r\n/g, '\n'), eol: body.includes('\r\n') ? '\r\n' : '\n', mark };
  }
  /** Text the way the file on disk wants it. */
  dress(text: string, like: Pick<TextFile, 'eol' | 'mark'> | null): string {
    const plain = text.replace(/\r\n/g, '\n');
    if (!like) return plain;
    return like.mark + (like.eol === '\r\n' ? plain.replace(/\n/g, '\r\n') : plain);
  }

  /** Every file worth looking at: nothing hidden, nothing git ignores. */
  async files(from: ProjectPath, signal: AbortSignal): Promise<ProjectPath[]> {
    const found: ProjectPath[] = [];
    const walk = async (folder: ProjectPath, rules: Array<{ base: string; ignore: Ignore }>) => {
      signal.throwIfAborted();
      const entries = await this.folder.list(folder);
      const own = entries.find((e) => e.name === '.gitignore' && e.kind === 'file');
      let active = rules;
      if (own) {
        const bytes = await this.folder.read(joinPath(folder, '.gitignore'));
        if (bytes) active = [...rules, { base: folder, ignore: ignore().add(toText(bytes)) }];
      }
      entries.sort(
        (a, b) => Number(a.kind === 'folder') - Number(b.kind === 'folder') || (a.name < b.name ? -1 : 1),
      );
      for (const entry of entries) {
        if (found.length >= WALK_MOST) return;
        if (HIDDEN.has(entry.name) || (entry.isLink && entry.kind === 'folder')) continue;
        const path = joinPath(folder, entry.name);
        const skip = active.some(({ base, ignore: rule }) => {
          const inside = base === '' ? path : path.slice(base.length + 1);
          return rule.ignores(entry.kind === 'folder' ? `${inside}/` : inside);
        });
        if (skip) continue;
        if (entry.kind === 'folder') await walk(path, active);
        else found.push(path);
      }
    };
    await walk(from, []);
    return found;
  }

  async search(
    query: { text: string; folder: ProjectPath; matchCase: boolean; wholeWord: boolean },
    signal: AbortSignal,
  ): Promise<{
    hits: Array<{ path: ProjectPath; line: number; text: string }>;
    more: boolean;
    files: number;
  }> {
    const HITS = 100;
    const wanted = query.matchCase ? query.text : query.text.toLowerCase();
    const paths = (await this.files(query.folder, signal)).filter((p) => !looksPrivate(p));
    const hits: Array<{ path: ProjectPath; line: number; text: string }> = [];
    let files = 0;
    for (let i = 0; i < paths.length; i += 16) {
      signal.throwIfAborted();
      const batch = await Promise.all(
        paths.slice(i, i + 16).map(async (path) => ({ path, file: await this.read(path).catch(() => null) })),
      );
      for (const { path, file } of batch) {
        if (!file) continue;
        const text = query.matchCase ? file.text : file.text.toLowerCase();
        if (!text.includes(wanted)) continue;
        let here = 0;
        const lines = file.text.split('\n');
        for (const [index, line] of text.split('\n').entries()) {
          if (!hasMatch(line, wanted, query.wholeWord)) continue;
          if (hits.length >= HITS) return { hits, more: true, files };
          hits.push({ path, line: index + 1, text: (lines[index] ?? '').trim().slice(0, 240) });
          if (++here >= 15) break;
        }
        if (here > 0) files++;
      }
    }
    return { hits, more: false, files };
  }

  async exists(path: ProjectPath) {
    return (await this.folder.stat(path)) !== null;
  }
}

const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}_$]/u.test(char);
function hasMatch(line: string, wanted: string, wholeWord: boolean): boolean {
  for (let at = line.indexOf(wanted); at !== -1; at = line.indexOf(wanted, at + 1)) {
    if (!wholeWord) return true;
    if (!isWord(line[at - 1]) && !isWord(line[at + wanted.length])) return true;
  }
  return false;
}
export const sizeOf = (text: string) => toBytes(text).length;

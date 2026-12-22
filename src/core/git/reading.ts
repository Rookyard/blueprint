/** Turns what git prints into what the contract promises. Only text in, plain values out. */
import type { GitBranch, GitCommit, GitFile, GitMark } from '../../shared';

const MARKS: Record<string, GitMark> = {
  A: 'added',
  C: 'added',
  M: 'changed',
  D: 'removed',
  R: 'moved',
  T: 'kind-changed',
};
const CLASHES: Record<string, NonNullable<GitFile['clash']>> = {
  UU: 'both-changed',
  AA: 'both-added',
  AU: 'both-added',
  UA: 'both-added',
  DU: 'we-removed',
  UD: 'they-removed',
  DD: 'both-removed',
};

export interface Status {
  /** Null before the first commit. */
  head: string | null;
  /** Null when only a commit is checked out. */
  branch: string | null;
  upstream?: string;
  /** Missing when the branch on the server is gone. */
  ahead?: number;
  behind?: number;
  files: GitFile[];
  /** Too many to list. */
  more: number;
}

/** `git status --porcelain=v2 --branch -z`. Paths are as git has them, from the top of the repository. */
export function readStatus(text: string, most = Number.POSITIVE_INFINITY): Status {
  const status: Status = { head: null, branch: null, files: [], more: 0 };
  const parts = text.split('\0');
  const add = (file: GitFile) => {
    if (status.files.length < most) status.files.push(file);
    else status.more++;
  };
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i] as string;
    const kind = line[0];
    if (kind === '#') {
      const [, name = '', ...rest] = line.split(' ');
      const value = rest.join(' ');
      if (name === 'branch.oid') status.head = value === '(initial)' ? null : value;
      else if (name === 'branch.head') status.branch = value === '(detached)' ? null : value;
      else if (name === 'branch.upstream') status.upstream = value;
      else if (name === 'branch.ab') {
        const [, ahead, behind] = /^\+(\d+) -(\d+)$/.exec(value) ?? [];
        status.ahead = Number(ahead ?? 0);
        status.behind = Number(behind ?? 0);
      }
    } else if (kind === '?') {
      const path = line.slice(2);
      // A repository inside this one shows as a folder.
      add({ path: path.replace(/\/$/, ''), chosen: null, open: 'new', ...inner(path.endsWith('/')) });
    } else if (kind === '1' || kind === '2' || kind === 'u') {
      const fields = kind === '1' ? 8 : kind === '2' ? 9 : 10;
      const cut = nth(line, fields);
      const [, xy = '..', sub = 'N'] = line.slice(0, cut).split(' ');
      const path = line.slice(cut + 1);
      const more = inner(sub.startsWith('S'));
      if (kind === 'u') {
        add({ path, chosen: null, open: 'changed', clash: CLASHES[xy] ?? 'both-changed', ...more });
        continue;
      }
      const from = kind === '2' ? parts[++i] : undefined;
      const [x = '.', y = '.'] = xy;
      const chosen = MARKS[x] ?? null;
      add({
        path,
        ...(from !== undefined && x !== 'C' && y !== 'C' ? { from } : {}),
        chosen,
        // A file git was only told about is still a new one.
        open: y === 'A' && !chosen ? 'new' : (MARKS[y] ?? null),
        ...more,
      });
    }
  }
  return status;
}
const inner = (is: boolean) => (is ? { repository: true as const } : {});
/** Where the nth space is. */
function nth(line: string, count: number): number {
  let at = -1;
  for (let n = 0; n < count; n++) at = line.indexOf(' ', at + 1);
  return at;
}

export interface Counts {
  path: string;
  from?: string;
  plus?: number;
  minus?: number;
  binary?: boolean;
}
/** `--numstat -z`. A moved file has its two names in fields of their own. */
export function readCounts(parts: string[]): Counts[] {
  const counts: Counts[] = [];
  for (let i = 0; i < parts.length; i++) {
    const found = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i] as string);
    if (!found) continue;
    const moved = found[3] === '';
    const from = moved ? parts[++i] : undefined;
    const path = moved ? (parts[++i] ?? '') : (found[3] ?? '');
    const binary = found[1] === '-';
    counts.push({
      path,
      ...(from === undefined ? {} : { from }),
      ...(binary ? { binary } : { plus: Number(found[1]), minus: Number(found[2]) }),
    });
  }
  return counts;
}
/** `git diff-tree -r -z --raw --numstat`: first what happened to each file, then how many lines. */
export function readFiles(text: string): Array<Counts & { mark: GitMark; repository?: boolean }> {
  const parts = text.split('\0');
  const files: Array<{ path: string; from?: string; mark: GitMark; repository?: boolean }> = [];
  let i = 0;
  for (; i < parts.length; i++) {
    const found = /^:(\d+) (\d+) \S+ \S+ ([A-Z])\d*$/.exec(parts[i] as string);
    if (!found) break;
    const letter = found[3] ?? 'M';
    const two = letter === 'R' || letter === 'C';
    const from = two ? parts[++i] : undefined;
    files.push({
      path: parts[++i] ?? '',
      ...(from !== undefined && letter === 'R' ? { from } : {}),
      mark: MARKS[letter] ?? 'changed',
      ...(found[1] === '160000' || found[2] === '160000' ? { repository: true } : {}),
    });
  }
  const counts = new Map(readCounts(parts.slice(i)).map((count) => [count.path, count]));
  return files.map((file) => {
    const { plus, minus, binary } = counts.get(file.path) ?? {};
    return {
      ...file,
      ...(plus === undefined ? {} : { plus, minus }),
      ...(binary ? { binary } : {}),
    };
  });
}

/** Every commit is this many fields with a zero byte after each. */
export const COMMIT_FORMAT = '%H%x00%P%x00%aN%x00%aE%x00%ct%x00%D%x00%s%x00%b';
export const COMMIT_FIELDS = 8;
export const isoOf = (seconds: string | number): string => new Date(Number(seconds) * 1000).toISOString();

export type ReadCommit = Omit<GitCommit, 'shared'>;
export function readCommit(fields: string[]): ReadCommit {
  const [id = '', parents = '', author = '', email = '', at = '0', refs = '', title = '', body = ''] = fields;
  const branches: string[] = [];
  const tags: string[] = [];
  for (const raw of refs.split(', ')) {
    const ref = raw.replace(/^HEAD -> /, '');
    if (ref.startsWith('tag: ')) tags.push(ref.slice(5).replace(/^refs\/tags\//, ''));
    else if (ref.startsWith('refs/heads/')) branches.push(ref.slice(11));
    // `origin/HEAD` only says which branch the server shows first.
    else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) branches.push(ref.slice(13));
  }
  const clean = body.trim();
  return {
    id: id.trim(),
    parents: parents.split(' ').filter(Boolean),
    title,
    ...(clean ? { body: clean } : {}),
    author,
    ...(email ? { email } : {}),
    at: isoOf(at),
    branches,
    tags,
  };
}
/** Takes text as it comes and hands out whole commits. */
export class CommitReader {
  private fields: string[] = [];
  private rest = '';
  constructor(private found: (commit: ReadCommit) => void) {}
  read(text: string): void {
    const parts = (this.rest + text).split('\0');
    this.rest = parts.pop() ?? '';
    for (const part of parts) {
      this.fields.push(part);
      if (this.fields.length < COMMIT_FIELDS) continue;
      const fields = this.fields;
      this.fields = [];
      this.found(readCommit(fields));
    }
  }
}
/**
 * Newest first, but nobody before their children. Clocks go wrong, and a line can't be drawn upwards.
 */
export function childrenFirst<T extends { id: string; parents: string[] }>(commits: T[]): T[] {
  const place = new Map(commits.map((commit, index) => [commit.id, index]));
  const inOrder = commits.every((commit, index) =>
    commit.parents.every((parent) => (place.get(parent) ?? Number.POSITIVE_INFINITY) > index),
  );
  if (inOrder) return commits;
  const children = new Map<string, number>();
  for (const commit of commits)
    for (const parent of commit.parents) children.set(parent, (children.get(parent) ?? 0) + 1);
  const sorted: T[] = [];
  const waiting = [...commits];
  const done = new Set<string>();
  while (waiting.length > 0) {
    const next = waiting.findIndex((commit) => (children.get(commit.id) ?? 0) === 0);
    const [commit] = waiting.splice(Math.max(0, next), 1);
    if (!commit || done.has(commit.id)) continue;
    done.add(commit.id);
    sorted.push(commit);
    for (const parent of commit.parents) children.set(parent, (children.get(parent) ?? 1) - 1);
  }
  return sorted;
}

export const BRANCH_FORMAT =
  '%(refname)%00%(objectname)%00%(HEAD)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)%00%(contents:subject)%00%(symref)%00%(objecttype)';
/** `git for-each-ref`, one line per branch. Branches here first, then the ones only the server has. */
export function readBranches(text: string, remotes: string[]): GitBranch[] {
  const here: GitBranch[] = [];
  const there: GitBranch[] = [];
  const followed = new Set<string>();
  for (const line of text.split('\n')) {
    const [ref = '', id = '', head, upstream = '', track = '', at = '0', title = '', symref = '', type] =
      line.split('\0');
    if (type !== 'commit' || symref) continue;
    const facts = { id, title, at: isoOf(at) };
    if (ref.startsWith('refs/heads/')) {
      if (upstream) followed.add(upstream);
      const gone = track === 'gone';
      here.push({
        name: ref.slice(11),
        current: head === '*',
        ...(upstream ? { upstream } : {}),
        ...(upstream && !gone
          ? {
              ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
              behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
            }
          : {}),
        ...(gone ? { gone } : {}),
        ...facts,
      });
    } else if (ref.startsWith('refs/remotes/')) {
      there.push({ name: ref.slice(13), current: false, remote: true, ...facts });
    }
  }
  const names = new Set(here.map((branch) => branch.name));
  const newOnes = there.filter(({ name }) => {
    const remote = remotes.find((r) => name.startsWith(`${r}/`));
    return !followed.has(name) && !(remote && names.has(name.slice(remote.length + 1)));
  });
  return [...here, ...newOnes];
}

export interface Blamed {
  line: number;
  lines: number;
  id: string;
  title: string;
  author: string;
  at: string;
}
/** `git blame --porcelain`. Lines that aren't committed yet are nobody's, so they're left out. */
export function readBlame(text: string): Blamed[] {
  const known = new Map<string, { title: string; author: string; at: string }>();
  const blocks: Blamed[] = [];
  let id = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('\t')) continue;
    const head = /^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$/.exec(line);
    if (head) {
      id = head[1] as string;
      const at = Number(head[2]);
      const last = blocks.at(-1);
      if (last && last.id === id && last.line + last.lines === at) last.lines++;
      else blocks.push({ line: at, lines: 1, id, title: '', author: '', at: '' });
      if (!known.has(id)) known.set(id, { title: '', author: '', at: '' });
      continue;
    }
    const facts = known.get(id);
    if (!facts) continue;
    if (line.startsWith('author ')) facts.author = line.slice(7);
    else if (line.startsWith('committer-time ')) facts.at = isoOf(line.slice(15));
    else if (line.startsWith('summary ')) facts.title = line.slice(8);
  }
  return blocks
    .filter((block) => !/^0+$/.test(block.id))
    .map((block) => ({ ...block, ...known.get(block.id) }));
}

export const SHELF_FORMAT = '%H%x00%P%x00%ct%x00%gs%x00';
export interface Shelved {
  id: string;
  parents: string[];
  title: string;
  at: string;
}
/** `git stash list -z`. Git puts "On main: " in front of a title, which says nothing here. */
export function readShelf(text: string): Shelved[] {
  const parts = text.split('\0');
  const shelf: Shelved[] = [];
  for (let i = 0; i + 4 < parts.length; i += 5) {
    const [id = '', parents = '', at = '0', subject = ''] = parts.slice(i, i + 4);
    shelf.push({
      id: id.trim(),
      parents: parents.split(' ').filter(Boolean),
      title: subject.replace(/^(?:WIP )?[Oo]n [^:]+: (?:[0-9a-f]{7,} )?/, '') || 'Put aside',
      at: isoOf(at),
    });
  }
  return shelf;
}

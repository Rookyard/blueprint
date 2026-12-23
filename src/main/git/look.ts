/** Everything that only looks at a repository. Nothing in here writes to it or starts what it brought. */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { decode, withPlainEndings } from '../../core/files/text';
import { settingOf } from '../../core/git/config';
import { goodCommit, pageOf } from '../../core/git/names';
import { type RawChange, readPieces, toPieces, wholePiece } from '../../core/git/pieces';
import {
  BRANCH_FORMAT,
  COMMIT_FORMAT,
  CommitReader,
  type Counts,
  childrenFirst,
  type ReadCommit,
  readBlame,
  readBranches,
  readCounts,
  readFiles,
  readShelf,
  readStatus,
  SHELF_FORMAT,
  type Status,
} from '../../core/git/reading';
import { hideTokens } from '../../core/git/words';
import { looksBinary } from '../../core/platform';
import {
  AppError,
  type GitApi,
  type GitBranch,
  type GitChange,
  type GitCommit,
  type GitCommitDetail,
  type GitFile,
  type GitReady,
  type GitSide,
  type ProjectPath,
} from '../../shared';
import type { Place } from './place';
import type { Git } from './run';

/** More changed files than this aren't a list anyone reads. */
const MOST_FILES = 5000;
/** New files whose lines are counted, and how big one may be. */
const MOST_COUNTED = 300;
const BIGGEST_COUNTED = 512 * 1024;
/** Beyond this nobody chooses pieces. */
const HUGE = 2 * 1024 * 1024;
const HUGE_LINES = 20_000;

const DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=dirty'];
const PIECES = [...DIFF, '-U3', '--inter-hunk-context=0', '--submodule=short', '--no-relative'];
export const zeros = (paths: string[]) => paths.map((p) => `${p}\0`).join('');
export const latin = (bytes: Buffer) => bytes.toString('latin1');

export type Middle = NonNullable<GitReady['middle']>;
/** One side of a file both sides changed. Git swaps them in a rebase: "ours" is then the other branch. */
export const mineFirst = (middle?: Middle): ['2', '3'] | ['3', '2'] =>
  middle?.of === 'rebase' ? ['3', '2'] : ['2', '3'];

export interface Piecemeal {
  raw: RawChange;
  before: Buffer | null;
  after: Buffer | null;
  huge: boolean;
}

export class Look {
  private shelfSizes = new Map<string, number>();
  /** Where the next page of the log starts, by the last commit shown on the one before. */
  private pages = new Map<string, string>();

  constructor(
    readonly git: Git,
    readonly place: Place,
  ) {}

  /** A path as git has it, and the other way around. Null when it's outside of the project. */
  full = (path: ProjectPath): string => this.place.prefix + path;
  own = (full: string): ProjectPath | null =>
    full.startsWith(this.place.prefix) ? full.slice(this.place.prefix.length) : null;
  /** Limits a command to the project, when it's only a part of the repository. */
  private here = () => (this.place.prefix ? ['--', this.place.prefix] : []);

  // The state

  async middle(): Promise<Middle | undefined> {
    const read = (name: string) =>
      fs.readFile(path.join(this.place.gitDir, name), 'utf8').then(
        (text) => text.trim(),
        () => null,
      );
    const [merging, picking, reverting, step, steps, next, last] = await Promise.all(
      [
        'MERGE_HEAD',
        'CHERRY_PICK_HEAD',
        'REVERT_HEAD',
        'rebase-merge/msgnum',
        'rebase-merge/end',
        'rebase-apply/next',
        'rebase-apply/last',
      ].map(read),
    );
    const at = step ?? next;
    if (at !== null) {
      const head = await read('rebase-merge/onto');
      const theirs = head ? await this.nameOf(head) : undefined;
      return {
        of: 'rebase',
        step: Number(at),
        steps: Number(steps ?? last ?? at),
        ...(theirs ? { theirs } : {}),
      };
    }
    const head = merging ?? picking ?? reverting;
    if (!head) return undefined;
    // One commit goes by its own title, and what's brought in whole by the name of its branch.
    const theirs = await this.nameOf(head.split('\n')[0] as string, !merging);
    return {
      of: merging ? 'merge' : picking ? 'cherry-pick' : 'revert',
      ...(theirs ? { theirs } : {}),
    };
  }
  /** The branch that ends at a commit, or else the commit's own title. */
  private async nameOf(id: string, byTitle = false): Promise<string | undefined> {
    if (!/^[0-9a-f]{40,64}$/.test(id)) return undefined;
    const refs = byTitle
      ? null
      : await this.git.maybe([
          'for-each-ref',
          '--format=%(refname)%09%(refname:short)',
          `--points-at=${id}`,
          'refs/heads',
          'refs/remotes',
        ]);
    // Newer versions of git also keep what a server's own HEAD is, and call that by the server's name alone.
    const [, name] =
      refs
        ?.split('\n')
        .map((line) => line.split('\t'))
        .find(([full]) => full && !full.endsWith('/HEAD')) ?? [];
    return name || (await this.git.maybe(['log', '-1', '--format=%s', id]))?.trim() || undefined;
  }

  /**
   * What the last state was read from: the chosen versions, and when each open file was last written.
   * Another line can be chosen, or a changed line changed again, with every count staying the same.
   */
  seen = '';
  private async see(files: GitFile[], raw: string) {
    const mark = createHash('sha256').update(raw);
    const open = files.filter((file) => file.open && file.open !== 'removed');
    for (let i = 0; i < open.length; i += 64) {
      const stats = await Promise.all(
        open
          .slice(i, i + 64)
          .map((file) =>
            fs.lstat(path.join(this.place.top, ...this.full(file.path).split('/'))).catch(() => null),
          ),
      );
      for (const stat of stats) mark.update(`${stat?.mtimeMs} ${stat?.size}\n`);
    }
    this.seen = mark.digest('hex');
  }

  async status(): Promise<Status> {
    return (await this.statusNow()).status;
  }
  private async statusNow(): Promise<{ status: Status; raw: string }> {
    const { out } = await this.git.must([
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=dirty',
      '--ahead-behind',
      ...this.here(),
    ]);
    const raw = out.toString('utf8');
    const status = readStatus(raw, MOST_FILES);
    const files = status.files.flatMap((file): GitFile[] => {
      const own = this.own(file.path);
      if (own === null) return [];
      const from = file.from === undefined ? null : this.own(file.from);
      const { from: _from, ...rest } = file;
      return [{ ...rest, path: own, ...(from === null ? {} : { from }) }];
    });
    return { status: { ...status, files }, raw };
  }

  async state(version: number): Promise<GitReady> {
    const counts = async (args: string[]) => {
      const { out, code } = await this.git.run(['diff', ...args, '--numstat', '-z', ...DIFF, ...this.here()]);
      return code === 0 ? readCounts(out.toString('utf8').split('\0')) : [];
    };
    const [{ status, raw }, elsewhere, middle, shelf, me, names] = await Promise.all([
      this.statusNow(),
      this.elsewhere(),
      this.middle(),
      this.shelf(),
      this.me(),
      this.names(),
    ]);
    await this.see(status.files, raw);
    // Starting a program takes longer than anything else here, so nothing is asked for nothing.
    const [open, chosen] = await Promise.all([
      status.files.some((file) => file.open && file.open !== 'new') ? counts([]) : [],
      status.files.some((file) => file.chosen) ? counts(['--cached', '-M']) : [],
    ]);
    if (middle?.of === 'rebase') for (const file of status.files) swapSides(file);
    await this.count(status.files, [...open, ...chosen]);
    const remotes = this.remotes();
    return {
      kind: 'ready',
      version,
      branch: status.branch,
      head: status.head,
      names,
      ...(status.upstream ? { upstream: status.upstream } : {}),
      ahead: status.ahead ?? 0,
      behind: status.behind ?? 0,
      files: status.files.sort((a, b) => (a.path < b.path ? -1 : 1)),
      ...(status.more > 0 ? { more: status.more } : {}),
      ...(elsewhere > 0 ? { elsewhere } : {}),
      ...(middle ? { middle } : {}),
      remotes,
      shelf,
      ...(me ? { me } : {}),
    };
  }
  /** The same for every commit on the way from one to the other: moving commits writes each of them. */
  async everWritten(from: string, to: string): Promise<string[]> {
    const list = [
      'log',
      '--format=',
      '--name-only',
      '--no-renames',
      '--diff-filter=d',
      '-z',
      '--no-show-signature',
    ];
    const text = await this.git.text([...list, ...DIFF, to, '--not', from, '--']);
    return [...new Set(text.split(/[\0\n]/).filter(Boolean))];
  }
  private async count(files: GitFile[], counts: Counts[]) {
    const byPath = new Map<string, GitFile>(files.map((file) => [this.full(file.path), file]));
    for (const { path: at, plus = 0, minus = 0, binary } of counts) {
      const file = byPath.get(at);
      if (!file || file.repository) continue;
      if (binary) {
        file.binary = true;
        delete file.plus;
        delete file.minus;
      } else if (!file.binary) {
        file.plus = (file.plus ?? 0) + plus;
        file.minus = (file.minus ?? 0) + minus;
      }
    }
    // Git counts nothing in files it doesn't follow yet.
    const fresh = files.filter((file) => file.open === 'new' && !file.repository).slice(0, MOST_COUNTED);
    for (let i = 0; i < fresh.length; i += 16) {
      await Promise.all(
        fresh.slice(i, i + 16).map(async (file) => {
          const bytes = await this.onDisk(this.full(file.path), BIGGEST_COUNTED).catch(() => null);
          if (!bytes) return;
          if (looksBinary(bytes)) file.binary = true;
          else {
            let lines = bytes.length > 0 && bytes.at(-1) !== 10 ? 1 : 0;
            for (const byte of bytes) if (byte === 10) lines++;
            file.plus = lines;
            file.minus = 0;
          }
        }),
      );
    }
  }
  private async elsewhere(): Promise<number> {
    if (!this.place.prefix) return 0;
    const { out } = await this.git.run(['diff', '--cached', '--name-only', '-z', ...DIFF]);
    const names = new Set(out.toString('utf8').split('\0').filter(Boolean));
    return [...names].filter((name) => this.own(name) === null).length;
  }
  remotes(): GitReady['remotes'] {
    const { settings } = this.place;
    const names = settings.flatMap(({ key }) => /^remote\.(.+)\.url$/.exec(key)?.[1] ?? []);
    return [...new Set(names)].map((name) => {
      const address = settingOf(settings, `remote.${name}.url`) ?? '';
      const page = pageOf(address);
      const sends = settings.filter(({ key }) => key === `remote.${name}.pushurl`).map((one) => one.value);
      const elsewhere = sends.some((one) => one !== address);
      return {
        name,
        address: hideTokens(address),
        ...(elsewhere ? { sendsTo: hideTokens(sends.join(', ')) } : {}),
        ...(page ? { page } : {}),
      };
    });
  }
  /** Changes when any branch or tag does, whoever moved it. */
  private async names(): Promise<string> {
    const text = (await this.git.maybe(['for-each-ref', '--format=%(objectname)%(refname)'])) ?? '';
    return createHash('sha256').update(text).digest('hex').slice(0, 16);
  }

  /**
   * Files git was told to ignore, where a change would put one of its own. Git writes over those without
   * a word when it brings two versions together, and nobody else has a copy: neither git nor the timeline.
   */
  async ignoredInTheWay(names: Iterable<string>, to: string): Promise<string[]> {
    const list = ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'];
    const same = process.platform === 'linux' ? (name: string) => name : (name: string) => name.toLowerCase();
    const above = (name: string) => {
      const parts = name.split('/');
      return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
    };
    const wanted = new Map([...names].map((name) => [same(name), name]));
    if (wanted.size === 0) return [];
    const ignored = (await this.git.text(list)).split('\0').filter(Boolean);
    const folders = new Set(ignored.filter((name) => name.endsWith('/')).map(same));
    const files = new Map(ignored.filter((name) => !name.endsWith('/')).map((name) => [same(name), name]));
    const found = new Set<string>();
    // A file or folder of theirs where there's one of ours already.
    for (const name of wanted.values()) {
      const key = same(name);
      const mine = files.get(key) ?? above(key).flatMap((folder) => files.get(folder) ?? [])[0];
      if (mine !== undefined) found.add(mine);
      else if ([key, ...above(key)].some((folder) => folders.has(`${folder}/`))) {
        const stat = await fs
          .lstat(path.join(this.place.top, ...name.split('/')))
          .catch((error: NodeJS.ErrnoException) => (error.code === 'ENOTDIR' ? 'in the way' : null));
        if (stat) found.add(name);
      }
    }
    // A file of theirs where we have a folder with ignored things in it.
    for (const mine of files.values())
      if (above(same(mine)).some((folder) => wanted.has(folder))) found.add(mine);
    const lost: string[] = [];
    for (const name of found) {
      // Written over with the same thing, nothing is lost.
      const [now, next] = await Promise.all([this.onDisk(name, HUGE), this.blob(`${to}:${name}`)]);
      if (!now || !next || !now.equals(next)) lost.push(name);
    }
    return lost.sort();
  }
  /** Files that are there at the end and different from the start, over the whole repository. */
  async written(...range: string[]): Promise<string[]> {
    const text = await this.git.maybe([
      'diff',
      '--name-only',
      '--no-renames',
      '--diff-filter=d',
      '-z',
      ...DIFF,
      ...range,
      '--',
    ]);
    // Two that have nothing in common can't be compared, and git won't mix those anyway.
    return (text ?? '').split('\0').filter(Boolean);
  }
  private known: { at: number; me: GitReady['me'] } | null = null;
  private async me(): Promise<GitReady['me']> {
    if (this.known?.me && Date.now() - this.known.at < 5000) return this.known.me;
    const me = await this.askMe();
    this.known = { at: Date.now(), me };
    return me;
  }
  /** Their name was changed here, so what's remembered of it is old. */
  forgetMe() {
    this.known = null;
  }
  private async askMe(): Promise<GitReady['me']> {
    const text = (await this.git.maybe(['config', '-z', '--get-regexp', '^user\\.(name|email)$'])) ?? '';
    const found: Record<string, string> = {};
    for (const part of text.split('\0')) {
      const cut = part.indexOf('\n');
      if (cut > 0) found[part.slice(0, cut)] = part.slice(cut + 1);
    }
    const { env } = this.git.program;
    const name = env.GIT_AUTHOR_NAME ?? found['user.name'];
    const email = env.GIT_AUTHOR_EMAIL ?? found['user.email'] ?? env.EMAIL;
    return name && email ? { name, email } : undefined;
  }

  async shelfList() {
    const { commonDir } = this.place;
    const files = ['refs/stash', 'logs/refs/stash', 'reftable'].map((name) => path.join(commonDir, name));
    const there = await Promise.all(files.map((file) => fs.stat(file).catch(() => null)));
    if (!there.some(Boolean)) return [];
    return readShelf((await this.git.maybe(['stash', 'list', '-z', `--format=${SHELF_FORMAT}`])) ?? '');
  }
  private async shelf(): Promise<GitReady['shelf']> {
    const items = await this.shelfList();
    return Promise.all(
      items.slice(0, 100).map(async ({ id, parents, title, at }) => {
        let files = this.shelfSizes.get(id);
        if (files === undefined) {
          const [base, , fresh] = parents;
          const [changed, added] = await Promise.all([
            this.git.maybe(['diff-tree', '-r', '-z', '--name-only', '--no-commit-id', `${base}`, id]),
            fresh ? this.git.maybe(['ls-tree', '-r', '-z', '--name-only', fresh]) : '',
          ]);
          files = `${changed ?? ''}${added ?? ''}`.split('\0').filter(Boolean).length;
          this.shelfSizes.set(id, files);
        }
        return { id, title, at, files };
      }),
    );
  }

  // One file

  /** As it is on the disk. For a link that's where it leads, like in git. Null when it isn't there. */
  async onDisk(full: string, most = Number.POSITIVE_INFINITY): Promise<Buffer | null> {
    const file = path.join(this.place.top, ...full.split('/'));
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat || stat.isDirectory()) return null;
    if (stat.isSymbolicLink()) return Buffer.from((await fs.readlink(file)).replaceAll('\\', '/'));
    if (stat.size > most) return null;
    return fs.readFile(file);
  }
  /** `:path` is the chosen version, `HEAD:path` the committed one, `:2:path` ours in a clash. */
  async blob(name: string): Promise<Buffer | null> {
    const { code, out, cut } = await this.git.run(['cat-file', 'blob', name], { most: HUGE * 2 });
    return code === 0 && !cut ? out : null;
  }

  async piecemeal(full: string, side: GitSide, file?: GitFile, middle?: Middle): Promise<Piecemeal> {
    const from = file?.from === undefined ? undefined : this.full(file.from);
    if (side === 'open' && file?.open === 'new') {
      const after = await this.onDisk(full);
      const huge = (after?.length ?? 0) > HUGE;
      const binary = after !== null && looksBinary(after);
      const pieces = after && !huge && !binary ? wholePiece(latin(after)) : [];
      return { raw: { pieces, binary }, before: null, after, huge };
    }
    const [mine] = mineFirst(middle);
    const clash = side === 'open' && file?.clash;
    const which = clash
      ? [mine === '2' ? '--ours' : '--theirs']
      : side === 'chosen'
        ? ['--cached', '-M']
        : [];
    const both = side === 'chosen' && from !== undefined ? [from, full] : [full];
    const [diff, before, after] = await Promise.all([
      this.git.must(['diff', ...which, ...PIECES, '--', ...both], { most: HUGE * 2 }),
      this.blob(clash ? `:${mine}:${full}` : side === 'chosen' ? `HEAD:${from ?? full}` : `:${full}`),
      side === 'chosen' ? this.blob(`:${full}`) : this.onDisk(full),
    ]);
    return judge(readPieces(latin(diff.out)), before, after, diff.cut, file?.repository);
  }
  async change(path: ProjectPath, side: GitSide, file?: GitFile, middle?: Middle): Promise<GitChange> {
    const found = await this.piecemeal(this.full(path), side, file, middle);
    return forScreen(path, side === 'chosen' ? file?.from : undefined, found);
  }

  // Branches and commits

  async branches(): Promise<GitBranch[]> {
    const text = await this.git.text([
      'for-each-ref',
      `--format=${BRANCH_FORMAT}`,
      '--sort=-committerdate',
      'refs/heads',
      'refs/remotes',
    ]);
    return readBranches(
      text,
      this.remotes().map((remote) => remote.name),
    );
  }

  private async commits(args: string[], limit?: number): Promise<ReadCommit[]> {
    const commits: ReadCommit[] = [];
    const reader = new CommitReader((commit) => commits.push(commit));
    const text = await this.git.text([
      'log',
      '-z',
      `--format=${COMMIT_FORMAT}`,
      '--decorate=full',
      '--no-color',
      '--no-show-signature',
      ...(limit === undefined ? [] : ['-n', String(limit)]),
      ...args,
    ]);
    reader.read(text.endsWith('\0') ? text : `${text}\0`);
    return commits;
  }
  /** Commits no server has. Null when there's no server at all, so none of them do. */
  private async unshared(of: string[]): Promise<Set<string> | null> {
    if (this.remotes().length === 0) return null;
    const text = await this.git.maybe(['rev-list', ...of, '--not', '--remotes', '--']);
    return new Set(text?.split('\n').filter(Boolean));
  }
  async has(ref: string): Promise<string | null> {
    return (
      (
        await this.git.maybe(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`])
      )?.trim() || null
    );
  }

  async log(query: Parameters<GitApi['log']>[0] = {}): Promise<{ commits: GitCommit[]; more: boolean }> {
    const limit = Math.max(1, Math.min(1000, Math.round(query.limit ?? 100)));
    const head = await this.has('HEAD');
    if (query.of !== undefined && !(await this.has(goodCommit(query.of)))) {
      throw new AppError('no-commit', "That branch or commit isn't here.");
    }
    const of =
      query.of === undefined ? ['--branches', '--remotes', '--tags', ...(head ? ['HEAD'] : [])] : [query.of];
    const text = query.text?.trim() ?? '';
    const filter = [
      ...of,
      ...(text ? ['--regexp-ignore-case', '--fixed-strings', `--grep=${text}`] : []),
      '--',
      ...(query.path ? [this.full(query.path)] : []),
    ];
    const follow = query.path && (await this.isFile(query.path)) ? ['--follow'] : [];
    let skip = 0;
    if (query.before !== undefined) {
      const last = this.pages.get(query.before) ?? goodCommit(query.before);
      skip = await this.placeOf(last, [...follow, ...filter]);
      if (skip === 0)
        throw new AppError('no-commit', "That commit isn't here anymore.", 'Look again from the top.');
    }
    const [found, unshared] = await Promise.all([
      this.commits([`--skip=${skip}`, ...follow, ...filter], limit + 1),
      this.unshared(of),
    ]);
    const more = found.length > limit;
    const page = found.slice(0, limit);
    // Someone who pastes the start of an id means that commit.
    if (skip === 0 && /^[0-9a-f]{4,64}$/i.test(text)) {
      const id = await this.has(text);
      if (id && !page.some((commit) => commit.id === id))
        page.unshift(...(await this.commits(['--no-walk', id])));
    }
    const sorted = childrenFirst(page);
    const last = page.at(-1);
    const shown = sorted.at(-1);
    if (last && shown) {
      if (this.pages.size > 500) this.pages.clear();
      this.pages.set(shown.id, last.id);
    }
    return {
      commits: sorted.map((commit) => ({ ...commit, shared: !!unshared && !unshared.has(commit.id) })),
      more,
    };
  }
  /** How many commits come up to and including this one. 0 when it isn't among them. */
  private async placeOf(id: string, args: string[]): Promise<number> {
    let count = 0;
    let rest = '';
    let found = false;
    await this.git.run(['log', '--format=%H', '--no-show-signature', ...args], {
      onBytes: (bytes) => {
        const lines = (rest + bytes.toString('latin1')).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) {
          if (!line) continue;
          count++;
          if (line.startsWith(id)) {
            found = true;
            return true;
          }
        }
        return false;
      },
    });
    return found ? count : 0;
  }
  private async isFile(path_: ProjectPath): Promise<boolean> {
    const stat = await fs.lstat(path.join(this.place.top, ...this.full(path_).split('/'))).catch(() => null);
    return !stat?.isDirectory();
  }

  async one(id: string): Promise<GitCommit> {
    const full = await this.has(goodCommit(id));
    const [commit] = full ? await this.commits(['--no-walk', full]) : [];
    if (!full || !commit) throw new AppError('no-commit', "That commit isn't here.");
    const remotes = this.remotes().length > 0;
    const count = remotes
      ? await this.git.maybe(['rev-list', '--count', '-n', '1', full, '--not', '--remotes', '--'])
      : null;
    return { ...commit, shared: remotes && count?.trim() === '0' };
  }
  /** What it's compared with: the commit before, or nothing for the first one. */
  private async before(commit: GitCommit): Promise<string> {
    if (commit.parents[0]) return commit.parents[0];
    // The empty tree has another name in repositories with longer ids.
    return (await this.git.text(['hash-object', '-t', 'tree', '--stdin'], { stdin: '' })).trim();
  }
  async show(id: string): Promise<GitCommitDetail> {
    const commit = await this.one(id);
    const text = await this.git.text([
      'diff-tree',
      '-r',
      '-z',
      '--raw',
      '--numstat',
      '-M',
      ...DIFF,
      await this.before(commit),
      commit.id,
    ]);
    const files = readFiles(text).flatMap(({ path: at, from, repository: _repository, ...rest }) => {
      const own = this.own(at);
      const old = from === undefined ? null : this.own(from);
      return own === null ? [] : [{ ...rest, path: own, ...(old === null ? {} : { from: old }) }];
    });
    return { ...commit, files, symbols: [] };
  }
  async changeIn(id: string, path: ProjectPath): Promise<GitChange> {
    const detail = await this.show(id);
    const file = detail.files.find((one) => one.path === path);
    if (!file) throw new AppError('no-file', "That commit didn't change this file.");
    const [full, from] = [this.full(path), this.full(file.from ?? path)];
    const base = await this.before(detail);
    const [diff, before, after] = await Promise.all([
      this.git.must(['diff', ...PIECES, '-M', base, detail.id, '--', ...new Set([from, full])], {
        most: HUGE * 2,
      }),
      this.blob(`${base}:${from}`),
      this.blob(`${detail.id}:${full}`),
    ]);
    const found = judge(readPieces(latin(diff.out)), before, after, diff.cut);
    return forScreen(path, file.from, found);
  }
  async blame(path: ProjectPath) {
    const { code, out } = await this.git.run([
      'blame',
      '--porcelain',
      '--no-textconv',
      '--',
      this.full(path),
    ]);
    // A new file, or one git was never told about: nobody wrote it yet.
    return code === 0 ? readBlame(out.toString('utf8')) : [];
  }
}

function swapSides(file: GitFile) {
  if (file.clash === 'we-removed') file.clash = 'they-removed';
  else if (file.clash === 'they-removed') file.clash = 'we-removed';
}
function judge(
  raw: RawChange,
  before: Buffer | null,
  after: Buffer | null,
  cut: boolean,
  isRepository = false,
): Piecemeal {
  const lines = raw.pieces.reduce((sum, piece) => sum + piece.lines.length, 0);
  // A side that has lines but couldn't be read was too big for that.
  const unread =
    !isRepository &&
    raw.pieces.some((piece) => (!before && piece.oldLines > 0) || (!after && piece.newLines > 0));
  const huge =
    cut || unread || lines > HUGE_LINES || Math.max(before?.length ?? 0, after?.length ?? 0) > HUGE;
  return { raw, before, after, huge };
}
function forScreen(path: ProjectPath, from: ProjectPath | undefined, found: Piecemeal): GitChange {
  const { raw, before, after, huge } = found;
  const facts = { path, ...(from === undefined ? {} : { from }) };
  if (raw.binary) return { ...facts, pieces: [], binary: true };
  if (huge) return { ...facts, pieces: [], huge };
  const show = (bytes: Buffer | null) =>
    bytes && withPlainEndings((decode(bytes)?.raw ?? bytes.toString('utf8')).replace(/^\ufeff/, ''));
  return { ...facts, before: show(before), after: show(after), pieces: toPieces(raw.pieces) };
}

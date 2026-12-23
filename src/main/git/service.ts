/**
 * Runs the person's own git program for the Git screen. Looking is in `look.ts`. This is what changes
 * something, and two promises come first: nothing the repository brought runs before the person said
 * yes, and whatever is thrown away can be found on the timeline.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Emitter } from '../../core/emitter';
import { looksPrivate } from '../../core/files/guarded';
import { settingOf } from '../../core/git/config';
import { ignoreFileFor } from '../../core/git/ignore-file';
import { goodCommit, goodName, problemWithAddress, problemWithRef } from '../../core/git/names';
import { bytesOf, carryLines, toPieces } from '../../core/git/pieces';
import { explain, hideTokens, typeable } from '../../core/git/words';
import type { Folder } from '../../core/platform';
import type { OpenProject } from '../../core/project';
import {
  AppError,
  baseName,
  type GitApi,
  type GitBranch,
  type GitBusy,
  type GitFile,
  type GitReady,
  type GitSide,
  type GitState,
  type ProjectPath,
  type SymbolId,
} from '../../shared';
import type { Running } from '../agents/launch';
import { type Trust, trustBook } from '../agents/trust';
import { followGit } from './follow';
import { Look, latin, type Middle, mineFirst, zeros } from './look';
import { messagePrompt, readMessage } from './message';
import { findPlace, type Place } from './place';
import {
  type FoundGit,
  findGit,
  Git,
  type GitProgram,
  hookSaidNo,
  LOTS,
  type RunInput,
  sshCommand,
} from './run';

export interface GitParts {
  emitter: Emitter;
  /** The project that's open now, if any. */
  project: () => OpenProject | null;
  /** Its folder on the disk. */
  root: () => string | null;
  /** The app's own folder, where a "yes, use its settings" is kept. */
  data?: Folder;
  /** Asks a connected agent one thing. It can look at the project, but not touch it. */
  ask?: (agentId: string | undefined, text: string) => Promise<string>;
  /** Whether to look on the server by itself now and then. */
  mayFetch?: () => boolean;
  /** How long between two looks on the server. */
  fetchEvery?: number;
}
export type GitService = GitApi & { stop(): Promise<void> };

/** Changes this close together are looked at once, and never more often than a few times a second. */
const CALM = 120;
const AT_MOST = 1000;
const BETWEEN = 350;
/** The program may have been installed since. */
const LOOK_AGAIN = 3000;
/** From here on the timeline looks at the whole project instead of at a list. */
const MANY = 500;
const FROM_A_LIST = ['--pathspec-from-file=-', '--pathspec-file-nul'];

const FETCH_EVERY = 5 * 60_000;
/** A server that didn't answer is asked less and less often, down to this. */
const FETCH_RARELY = 60 * 60_000;
/** How long the app waits with closing, so that nothing is left half done. */
const PATIENCE = 6000;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const nameFiles = (paths: ProjectPath[]) =>
  paths.length === 1 ? baseName(paths[0] as string) : plural(paths.length, 'file');

/** One open project's git. It ends with the project, so a late answer never lands in the next one. */
interface Session {
  project: OpenProject;
  root: string;
  look: Look | null;
  state: GitState;
  /** What the person sees when it's held, as `Place.mark`. */
  shown?: string;
  said: string;
  unfollow: (() => void) | null;
  followed: string;
  over: boolean;
}

/** Something that takes a while, with the programs it runs. */
interface Doing extends GitBusy {
  cancelled?: boolean;
  /** Only those that can be ended halfway without leaving a mess in the project. */
  programs: Set<Running>;
}

export function createGitService(parts: GitParts): GitService {
  return new Service(parts);
}

class Service implements GitService {
  private found: { at: number; git: Promise<FoundGit> } | null = null;
  private session: Session | null = null;
  private version = 0;
  private trusted: Trust | null;
  /** Trust for this run only, when there's no place to keep it. */
  private yes = new Set<string>();
  private listeners: Array<() => void> = [];

  constructor(private parts: GitParts) {
    this.trusted = parts.data ? trustBook(parts.data, 'trusted-git.json') : null;
    const { emitter } = parts;
    this.listeners = [
      emitter.on('projects:opened', () => void this.open()),
      emitter.on('projects:closed', () => {
        if (this.session && this.session.project !== parts.project()) this.close();
      }),
      emitter.on('files:changed', (changes) => {
        // An install in an ignored folder is nothing to git.
        if (changes.some((change) => !change.ignored)) this.soon();
      }),
    ];
  }
  private stopped = false;
  async stop() {
    for (const stop of this.listeners) stop();
    this.stopped = true;
    this.close();
    for (const doing of this.busy) for (const program of doing.programs) void program.end(0);
    void this.quiet?.end(0);
    let late: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(this.queues.values()),
      new Promise((resolve) => {
        late = setTimeout(resolve, PATIENCE);
      }),
    ]);
    clearTimeout(late);
    await Promise.all([...this.programs].map((program) => program.end(0)));
  }

  // Following the project

  private open(): Session | null {
    if (this.stopped) return null;
    const project = this.parts.project();
    const root = this.parts.root();
    if (!project || !root) {
      this.close();
      return null;
    }
    if (this.session?.project === project) return this.session;
    this.close();
    this.session = {
      project,
      root,
      look: null,
      state: { kind: 'reading' },
      said: '',
      unfollow: null,
      followed: '',
      over: false,
    };
    void this.refreshNow().catch((error) => console.warn('[git] could not look', hideTokens(String(error))));
    this.fetchLater(this.parts.fetchEvery ?? FETCH_EVERY);
    return this.session;
  }
  private close() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    clearTimeout(this.fetching);
    void this.quiet?.end(0);
    if (!this.session) return;
    this.session.over = true;
    this.session.unfollow?.();
    this.session = null;
  }

  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstHint = 0;
  private lastLook = { ended: 0, took: 0 };
  private soon = () => {
    const { session } = this;
    if (!session || session.over) return;
    const now = Date.now();
    if (!this.timer) this.firstHint = now;
    else clearTimeout(this.timer);
    // A slow look in a big project isn't repeated right away.
    const rest = this.lastLook.ended + Math.max(BETWEEN, this.lastLook.took * 2) - now;
    const calm = Math.min(CALM, Math.max(0, this.firstHint + AT_MOST - now));
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.refreshNow().catch((error) => console.warn('[git] could not look', hideTokens(String(error))));
      },
      Math.max(calm, rest),
    );
    this.timer.unref?.();
  };

  private fetching: ReturnType<typeof setTimeout> | undefined;
  /** The look on the server that nobody asked for just now. It makes way for anyone who does. */
  private quiet: Running | null = null;
  private fetchLater(wait: number) {
    clearTimeout(this.fetching);
    const usual = this.parts.fetchEvery ?? FETCH_EVERY;
    this.fetching = setTimeout(() => {
      const { session } = this;
      if (!session || session.over) return;
      this.fetchQuietly().then(
        (went) => this.fetchLater(went ? usual : Math.min(wait * 2, FETCH_RARELY)),
        () => this.fetchLater(usual),
      );
    }, wait);
    this.fetching.unref?.();
  }
  /** False when the server didn't answer. It says nothing about that, asks nothing, and moves no file. */
  private async fetchQuietly(): Promise<boolean> {
    if (!this.parts.mayFetch?.() || this.busy.length > 0) return true;
    if (this.session?.state.kind !== 'ready' || this.session.state.remotes.length === 0) return true;
    const { look } = await this.need();
    const trying = await this.talk(look);
    const [major, minor] = look.git.program.version;
    let mine: Running | null = null;
    const ran = await look.git.run(
      [
        'fetch',
        '--quiet',
        '--prune',
        '--no-auto-gc',
        '--no-recurse-submodules',
        // Someone may be about to use what their own fetch left there.
        ...(major > 2 || minor >= 29 ? ['--no-write-fetch-head'] : []),
        '--all',
      ],
      {
        acts: true,
        // No window that asks for a password comes up out of nowhere.
        env: { ...trying.env, GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' },
        running: (now) => {
          if (now) this.quiet = mine = now;
          else if (this.quiet === mine) this.quiet = null;
        },
      },
    );
    if (ran.code === 0) await this.refreshNow();
    return ran.code === 0;
  }

  private looking: Promise<GitState> | null = null;
  private again: Promise<GitState> | null = null;
  /** One look at a time. Whoever asks during one gets the next, because theirs may have missed something. */
  private refreshNow(): Promise<GitState> {
    if (!this.looking) {
      const began = Date.now();
      this.looking = this.readState().finally(() => {
        this.looking = null;
        this.lastLook = { ended: Date.now(), took: Date.now() - began };
      });
      return this.looking;
    }
    this.again ??= this.looking
      .catch(() => {})
      .then(() => {
        this.again = null;
        return this.refreshNow();
      });
    return this.again;
  }
  private async readState(): Promise<GitState> {
    const session = this.session ?? this.open();
    if (!session) return { kind: 'no-project' };
    const state = await this.lookAt(session);
    if (session.over) return this.session?.state ?? { kind: 'no-project' };
    const said = JSON.stringify(state) + (state.kind === 'ready' ? session.look?.seen : '');
    if (said !== session.said) {
      session.said = said;
      session.state = state.kind === 'ready' ? { ...state, version: ++this.version } : state;
      this.parts.emitter.emit('git:changed', session.state);
    }
    return session.state;
  }
  private async lookAt(session: Session): Promise<GitState> {
    const git = await this.program();
    if (!git) return { kind: 'no-program' };
    if ('old' in git) return { kind: 'no-program', old: git.old };
    const place = await this.placeOf(git, session.root);
    this.follow(session, place);
    session.look = place ? this.lookFor(session, git, place) : null;
    if (!place || !session.look) return { kind: 'no-repository' };
    if (!(await this.isTrusted(place))) {
      session.shown = place.mark;
      return { kind: 'held', why: place.why };
    }
    return session.look.state(0);
  }
  private lookFor(session: Session, program: GitProgram, place: Place) {
    // Settings can say that the files are in another folder. What's in this one is what's shown and changed.
    const moved = settingOf(place.settings, 'core.worktree') !== undefined;
    const env: Record<string, string> = moved ? { GIT_WORK_TREE: place.top } : {};
    const { look } = session;
    if (look && look.git.program === program && look.place.top === place.top) {
      Object.assign(look.place, place);
      look.git.env = env;
      return look;
    }
    return new Look(new Git(program, place.top, env), place);
  }
  private follow(session: Session, place: Place | null) {
    const dirs = place ? [...new Set([place.gitDir, place.commonDir])] : [];
    const key = dirs.join('\n');
    if (session.over || key === session.followed) return;
    session.unfollow?.();
    session.followed = key;
    session.unfollow = place ? followGit(dirs, this.soon) : null;
  }
  private program(): Promise<FoundGit> {
    const old = this.found;
    if (old) return old.git;
    const mine = { at: Date.now(), git: findGit().catch(() => null) };
    this.found = mine;
    void mine.git.then((git) => {
      // It may be installed any moment, so "not there" is only true for a little while.
      if (!git || 'old' in git) {
        setTimeout(() => {
          if (this.found === mine) this.found = null;
        }, LOOK_AGAIN).unref?.();
      }
    });
    return mine.git;
  }

  /** Repositories inside this one, asked again only when git's list of files is another one. */
  private links = new Map<string, { when: string; folders: string[] }>();
  private placeOf(program: GitProgram, root: string): Promise<Place | null> {
    return findPlace(root, async (top, gitDir) => {
      const stat = await fs.stat(path.join(gitDir, 'index')).catch(() => null);
      if (!stat) return [];
      const when = `${stat.mtimeMs} ${stat.size}`;
      const known = this.links.get(top);
      if (known?.when === when) return known.folders;
      const { out } = await new Git(program, top).run(['ls-files', '--stage', '-z']);
      const folders: string[] = [];
      const mark = '160000 ';
      for (let at = out.indexOf(mark); at !== -1; at = out.indexOf(mark, at + 1)) {
        if (at > 0 && out[at - 1] !== 0) continue;
        const end = out.indexOf(0, at);
        folders.push(out.toString('utf8', out.indexOf(9, at) + 1, end === -1 ? out.length : end));
      }
      this.links.set(top, { when, folders });
      return folders;
    });
  }
  private async isTrusted(place: Place): Promise<boolean> {
    if (!place.mark) return true;
    return this.trusted ? this.trusted.has(place.top, place.mark) : this.yes.has(place.top + place.mark);
  }

  /** The repository as it is at this moment, checked again, because its settings may have changed since. */
  private async need(): Promise<{ look: Look; session: Session }> {
    const session = this.session ?? this.open();
    if (!session) throw new AppError('no-project', 'Open a project first.');
    const git = await this.program();
    if (!git || 'old' in git) {
      throw new AppError('no-program', git ? 'This git is too old.' : "Git isn't on this computer yet.");
    }
    const place = await this.placeOf(git, session.root);
    if (!place) throw new AppError('no-repository', "This project doesn't use git yet.");
    if (!(await this.isTrusted(place))) {
      throw new AppError('held', 'This project came with git settings of its own.', 'Look at them first.');
    }
    session.look = this.lookFor(session, git, place);
    return { look: session.look, session };
  }

  // What the screen asks

  async state(): Promise<GitState> {
    const session = this.open();
    if (!session) return { kind: 'no-project' };
    return session.state.kind === 'reading' ? this.refreshNow() : session.state;
  }
  refresh = async (): Promise<GitState> => {
    if (this.session?.state.kind === 'no-program') this.found = null;
    return this.refreshNow();
  };
  async trust(): Promise<GitState> {
    const session = this.open();
    const git = await this.program();
    const place = session && git && 'file' in git ? await this.placeOf(git, session.root) : null;
    if (!session || !place) return this.refreshNow();
    // Only what was shown. If it changed since, the question comes back with the new things.
    if (place.mark && session.state.kind === 'held' && session.shown === place.mark) {
      if (this.trusted) await this.trusted.add(place.top, place.mark);
      else this.yes.add(place.top + place.mark);
    }
    return this.refreshNow();
  }

  async init(): Promise<GitState> {
    return this.act(null, async () => {
      const session = this.open();
      if (!session) throw new AppError('no-project', 'Open a project first.');
      const program = await this.program();
      if (!program || 'old' in program) throw new AppError('no-program', "Git isn't on this computer yet.");
      if (await this.placeOf(program, session.root))
        throw new AppError('there-already', 'This project uses git already.');
      const git = new Git(program, await fs.realpath(session.root));
      const { project } = session;
      const files = await project.files.all();
      await project.history.carry(
        { title: 'Started using git', through: 'git', paths: ['.gitignore'] },
        async () => {
          await git.must(['init', '--quiet'], { acts: true });
          await git.must(['symbolic-ref', 'HEAD', 'refs/heads/main'], { acts: true });
          if ((await project.folder.stat('.gitignore')) === null) {
            const text = ignoreFileFor(files);
            await project.folder.write('.gitignore', new TextEncoder().encode(text), null);
          }
        },
      );
      return this.refreshNow();
    });
  }
  async setMe(me: { name: string; email: string; here: boolean }): Promise<void> {
    const values = { name: me.name.trim(), email: me.email.trim() };
    for (const [what, value] of Object.entries(values)) {
      if (!value) throw new AppError('bad-name', `Type your ${what} first.`);
      if (/[\r\n\0<>]/.test(value) || value.startsWith('-')) {
        throw new AppError('bad-name', `Git can't use that ${what}.`);
      }
    }
    if (!/^\S+@\S+$/.test(values.email))
      throw new AppError('bad-name', "That doesn't look like an email address.");
    await this.act(null, async () => {
      const { look } = await this.need();
      for (const [what, value] of Object.entries(values)) {
        const where = me.here ? '--local' : '--global';
        await look.git.must(['config', where, '--replace-all', `user.${what}`, value], { acts: true });
      }
      look.forgetMe();
    });
  }

  async change(path: ProjectPath, side: GitSide) {
    const { look } = await this.need();
    const { file, middle } = await this.fileNow(look, path);
    return look.change(path, side, file, middle);
  }
  /** What git says about one file right now, not at the last look. */
  private async fileNow(look: Look, path: ProjectPath): Promise<{ file?: GitFile; middle?: Middle }> {
    const [status, middle] = await Promise.all([look.status(), look.middle()]);
    const file = status.files.find((one) => one.path === path);
    return { ...(file ? { file } : {}), ...(middle ? { middle } : {}) };
  }

  // Choosing

  choose(paths: ProjectPath[]): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      await this.chooseWhole(look, paths);
    });
  }
  private async chooseWhole(look: Look, paths: ProjectPath[]) {
    const files = await this.filesOf(look, paths);
    const inner = files.filter((file) => file.repository && file.open === 'new');
    const wanted = files.filter((file) => file.open && !inner.includes(file));
    if (wanted.length === 0 && inner.length > 0) {
      throw new AppError(
        'inner-repository',
        `${baseName((inner[0] as GitFile).path)} is a repository of its own, so it stays out of this one.`,
      );
    }
    for (const file of wanted) if (file.clash) await this.refuseMarks(look, file.path);
    if (wanted.length === 0) return;
    const stdin = zeros(wanted.map((file) => look.full(file.path)));
    await look.git.must(['add', '--all', ...FROM_A_LIST], { acts: true, stdin });
  }
  /** The changed files among these paths. A folder stands for everything in it. */
  private async filesOf(look: Look, paths: ProjectPath[]): Promise<GitFile[]> {
    const { files } = await look.status();
    const wanted = new Set(paths);
    const folders = paths.map((one) => `${one}/`);
    return files.filter(
      (file) =>
        wanted.has('') || wanted.has(file.path) || folders.some((folder) => file.path.startsWith(folder)),
    );
  }
  unchoose(paths: ProjectPath[]): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      const files = (await this.filesOf(look, paths)).filter((file) => file.chosen && !file.clash);
      if (files.length === 0) return;
      const names = files.flatMap((file) => (file.from === undefined ? [file.path] : [file.from, file.path]));
      await this.unchooseNames(look, names);
    });
  }
  private async unchooseNames(look: Look, names: ProjectPath[]) {
    const stdin = zeros(names.map(look.full));
    if (await look.has('HEAD')) {
      await look.git.must(['reset', '--quiet', ...FROM_A_LIST], { acts: true, stdin });
    } else await look.git.must(['update-index', '--force-remove', '-z', '--stdin'], { acts: true, stdin });
  }

  choosePart(path: ProjectPath, side: GitSide, part: { piece: string; lines?: number[] }): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      const { file } = await this.fileNow(look, path);
      if (!file || file.clash || file.repository) throw notInParts(path);
      const { raw, isPicked, all, before, after } = await this.pick(look, file, side, part);
      if (all) {
        if (side === 'open') await this.chooseWhole(look, [path]);
        else await this.unchooseNames(look, file.from === undefined ? [path] : [file.from, path]);
        return;
      }
      const base = side === 'open' ? before : after;
      const text = carryLines(base ? latin(base) : '', raw.pieces, side === 'open' ? 'old' : 'new', isPicked);
      if (text === null) throw changedSince();
      const full = look.full(path);
      const entry = await look.git.text(['ls-files', '--stage', '-z', '--', full]);
      const mode =
        /^(\d{6}) /.exec(entry)?.[1] ?? (side === 'open' ? await this.modeOf(look, full) : '100644');
      const id = await look.git.text(['hash-object', '-w', '--stdin', '--no-filters'], {
        acts: true,
        stdin: bytesOf(text),
      });
      await look.git.must(['update-index', '-z', '--add', '--index-info'], {
        acts: true,
        stdin: `${mode} ${id.trim()}\t${full}\0`,
      });
    });
  }
  private async modeOf(look: Look, full: string): Promise<string> {
    if (process.platform === 'win32') return '100644';
    const stat = await fs.lstat(path.join(look.place.top, ...full.split('/'))).catch(() => null);
    return stat && (stat.mode & 0o100) !== 0 ? '100755' : '100644';
  }
  /** Finds a piece again. Ids go by what the lines are, so a piece that changed isn't found. */
  private async pick(look: Look, file: GitFile, side: GitSide, part: { piece: string; lines?: number[] }) {
    const found = await look.piecemeal(look.full(file.path), side, file);
    if (found.raw.binary || found.huge) throw notInParts(file.path);
    const pieces = toPieces(found.raw.pieces);
    const index = pieces.findIndex((piece) => piece.id === part.piece);
    const piece = pieces[index];
    if (!piece) throw changedSince();
    const changed = piece.lines.flatMap((line, at) => (line.kind === 'same' ? [] : [at]));
    const wanted = new Set(part.lines ?? changed);
    const picked = changed.filter((at) => wanted.has(at));
    if (picked.length === 0) throw new AppError('nothing-picked', 'Pick a line that changed.');
    return {
      ...found,
      isPicked: (at: number, line: number) => at === index && wanted.has(line),
      /** The whole difference of the file, so whatever else changed about it goes along. */
      all: pieces.length === 1 && picked.length === changed.length,
    };
  }

  // Throwing away

  drop(paths: ProjectPath[]): Promise<{ momentId: string | null }> {
    return this.act('other', async () => {
      const { look, session } = await this.need();
      const files = (await this.filesOf(look, paths)).filter((file) => file.open && !file.repository);
      const clash = files.find((file) => file.clash);
      if (clash) {
        throw new AppError(
          'clashes',
          `Both sides changed ${baseName(clash.path)}.`,
          'Take one side of it, or give the whole thing up.',
        );
      }
      return this.dropWhole(look, session, files);
    });
  }
  private async dropWhole(look: Look, session: Session, files: GitFile[]) {
    if (files.length === 0) return { momentId: null };
    const { project } = session;
    const names = files.map((file) => file.path);
    const what = nameFiles(names);
    const { before } = await project.history.carry(
      {
        title: `Threw away the open changes in ${what}`,
        through: 'git',
        keep: { title: `Before throwing away changes in ${what}` },
        paths: names,
        atRisk: names,
      },
      async ({ notKept }) => {
        const fresh = files.filter((file) => file.open === 'new').map((file) => file.path);
        // What the timeline can't bring back goes where the person can still get at it.
        const away = new Set(notKept);
        if (away.size > 0) await project.trash([...away]);
        for (const name of fresh) if (!away.has(name)) await project.folder.remove(name);
        // Git may have been told that a new file is coming (`add -N`). It isn't, anymore.
        if (fresh.length > 0) {
          const stdin = zeros(fresh.map(look.full));
          await look.git.must(['update-index', '--force-remove', '-z', '--stdin'], { acts: true, stdin });
        }
        const back = files.filter((file) => file.open !== 'new').map((file) => look.full(file.path));
        if (back.length > 0) {
          await look.git.must(['checkout', '--quiet', ...FROM_A_LIST], { acts: true, stdin: zeros(back) });
        }
      },
    );
    return { momentId: before?.id ?? null };
  }
  dropPart(
    path: ProjectPath,
    part: { piece: string; lines?: number[] },
  ): Promise<{ momentId: string | null }> {
    return this.act('other', async () => {
      const { look, session } = await this.need();
      const { file } = await this.fileNow(look, path);
      if (!file?.open || file.clash || file.repository) throw notInParts(path);
      const { raw, isPicked, all, after } = await this.pick(look, file, 'open', part);
      if (all) return this.dropWhole(look, session, [file]);
      const text = after && carryLines(latin(after), raw.pieces, 'new', isPicked);
      if (!after || typeof text !== 'string') throw changedSince();
      const { before } = await session.project.history.carry(
        {
          title: `Threw away some changes in ${baseName(path)}`,
          through: 'git',
          keep: { title: `Before throwing away changes in ${baseName(path)}` },
          paths: [path],
        },
        () => session.project.folder.write(path, bytesOf(text), after),
      );
      return { momentId: before?.id ?? null };
    });
  }

  // Committing

  commit(input: { message: string; again?: boolean; all?: boolean }) {
    return this.act('commit', async () => {
      const { look } = await this.need();
      const { git } = look;
      const message = input.message.trim();
      if (!message && !input.again) throw new AppError('no-message', 'Write a message first.');
      const [state, head] = await Promise.all([look.state(0), look.has('HEAD')]);
      const clash = state.files.find((file) => file.clash);
      if (clash)
        throw new AppError('clashes', `Settle ${baseName(clash.path)} first. Both sides changed it.`);
      if (!state.me) throw noName();
      if (input.again && !head) throw new AppError('no-commit', "There's no commit yet.");
      if (input.again && state.middle) throw inTheMiddle(state.middle);
      const chosen = state.files.some((file) => file.chosen) || (state.elsewhere ?? 0) > 0;
      const all = !!input.all && state.files.some((file) => file.open);
      if (!chosen && !all && !input.again && !state.middle) {
        throw new AppError(
          'nothing-chosen',
          'Nothing is chosen for this commit yet.',
          'Choose some files first.',
        );
      }
      // If it doesn't work out, what was chosen before is chosen again.
      const tree = all ? (await git.maybe(['write-tree'], { acts: true }))?.trim() : undefined;
      if (all) await this.chooseWhole(look, ['']);
      const ran = await this.running(
        look,
        [
          'commit',
          '--quiet',
          '--cleanup=whitespace',
          ...(input.again ? ['--amend'] : []),
          ...(message ? ['-F', '-'] : ['--no-edit']),
        ],
        { ...(message ? { stdin: `${message}\n` } : {}), mayEnd: true },
      );
      const now = await look.has('HEAD');
      if ((ran.code !== 0 || ran.stopped) && now === head) {
        if (tree) await git.maybe(['read-tree', tree], { acts: true });
        if (ran.stopped) throw stoppedHere();
        throw this.whyNot(look, ran.err, [
          'pre-commit',
          'commit-msg',
          'prepare-commit-msg',
          'pre-merge-commit',
        ]);
      }
      return look.one('HEAD');
    });
  }
  /** Git's own complaint when it's a known one, else the words of the hook that could have stopped it. */
  private whyNot(look: Look, err: string, hooks: string[]): AppError {
    const { place } = look;
    const mayStop =
      place.hooks.some((name) => hooks.includes(name)) ||
      settingOf(place.settings, 'core.hookspath') !== undefined;
    const known = explain(err);
    const own = ['locked', 'no-name', 'not-signed', 'clashes'].includes(known.code);
    return mayStop && !own ? hookSaidNo(err) : known;
  }
  uncommit(): Promise<void> {
    return this.act('commit', async () => {
      const { look } = await this.need();
      const middle = await look.middle();
      if (middle) throw inTheMiddle(middle);
      if (!(await look.has('HEAD'))) throw new AppError('no-commit', "There's no commit yet.");
      const last = await look.one('HEAD');
      if (last.shared) {
        throw new AppError(
          'shared',
          'The server has that commit already, so others may be using it.',
          'Revert it instead. That makes a new commit that takes it out.',
        );
      }
      if (last.parents.length > 1) {
        throw new AppError('merge', 'The last commit brought two branches together.', 'Revert it instead.');
      }
      const [parent] = last.parents;
      if (parent) await look.git.must(['reset', '--quiet', '--soft', parent], { acts: true });
      else await look.git.must(['update-ref', '-m', 'uncommit', '-d', 'HEAD', last.id], { acts: true });
    });
  }
  async suggestMessage(agentId?: string): Promise<{ message: string }> {
    const { ask } = this.parts;
    if (!ask) throw new AppError('no-agent', 'Connect an agent first.');
    const { look } = await this.need();
    const { files } = await look.status();
    const chosen = files.filter((file) => file.chosen);
    if (chosen.length === 0) {
      throw new AppError(
        'nothing-chosen',
        'Nothing is chosen for this commit yet.',
        'Choose some files first.',
      );
    }
    const readable = chosen.filter((file) => !looksPrivate(file.path) && !file.repository);
    const [diff, titles] = await Promise.all([
      readable.length > 0
        ? look.git.text(
            [
              'diff',
              '--cached',
              '-M',
              '--no-ext-diff',
              '--no-textconv',
              '--no-color',
              '--',
              ...readable.slice(0, 200).map((file) => look.full(file.path)),
            ],
            { most: 4 * 1024 * 1024 },
          )
        : '',
      look.git.maybe(['log', '-8', '--no-merges', '--format=%s']),
    ]);
    const answer = await ask(
      agentId,
      messagePrompt(
        chosen.map((file) => ({ path: file.path, mark: file.chosen ?? 'changed' })),
        hideTokens(diff),
        (titles ?? '').split('\n').filter(Boolean),
      ),
    );
    const message = readMessage(answer);
    if (!message) throw new AppError('no-message', "The agent didn't come up with a message.", 'Try again.');
    return { message };
  }

  // Branches

  async branches(): Promise<GitBranch[]> {
    return (await this.need()).look.branches();
  }
  switchTo(
    name: string,
    options: { create?: boolean; from?: string; open?: 'take' | 'shelve' } = {},
  ): Promise<void> {
    return this.act('switch', async () => {
      const { look, session } = await this.need();
      const wanted = goodName(name);
      const [state, branches] = await Promise.all([look.state(0), look.branches()]);
      if (state.middle) throw inTheMiddle(state.middle);
      const here = branches.find((branch) => !branch.remote && branch.name === wanted);
      let args: string[];
      let to = wanted;
      /** Where the files will be. Null when they stay as they are. */
      let goal: string | null = null;
      if (options.create) {
        const taken = branches.some((b) => !b.remote && b.name.toLowerCase() === wanted.toLowerCase());
        if (taken)
          throw new AppError('taken', `There's a branch called ${wanted} already.`, 'Pick another name.');
        const from = options.from === undefined ? null : await this.commitOf(look, options.from);
        args = ['-b', wanted, ...(from ? ['--no-track', from] : [])];
        goal = from;
      } else if (here) {
        if (here.current) return;
        args = [wanted];
        goal = here.id;
      } else {
        const remote = look.remotes().find((one) => wanted.startsWith(`${one.name}/`));
        if (!remote || !(await look.has(`refs/remotes/${wanted}`))) {
          throw new AppError('no-branch', `There's no branch called ${wanted}.`);
        }
        to = goodName(wanted.slice(remote.name.length + 1));
        const own = branches.find((branch) => !branch.remote && branch.name === to);
        if (own?.current) return;
        args = own ? [to] : ['-b', to, '--track', `refs/remotes/${wanted}`];
        goal = own ? own.id : `refs/remotes/${wanted}`;
      }
      const shelve =
        options.open === 'shelve' &&
        state.files.some((file) => !file.repository || (file.open !== 'new' && file.chosen));
      if (shelve && !state.head) throw noFirstCommit();
      await session.project.history.carry(
        {
          title: options.create ? `Started branch ${to}` : `Switched to branch ${to}`,
          through: 'git',
          ...(state.head ? await this.betweenHere(look, goal ?? 'HEAD') : {}),
        },
        async () => {
          if (shelve) await this.putOnShelf(look, `Before switching to ${to}`);
          const ran = await this.running(look, [
            'checkout',
            '--progress',
            '--no-overwrite-ignore',
            ...args,
            '--',
          ]);
          if (ran.code === 0) return;
          // A hook can complain after the switch. That's no reason to say it didn't happen.
          const now = (await look.git.maybe(['symbolic-ref', '--quiet', 'HEAD']))?.trim();
          if (now === `refs/heads/${to}` && !/^(error|fatal):/m.test(ran.err)) return;
          const problem = explain(ran.err);
          if (
            shelve &&
            (await look.git.maybe(['stash', 'pop', '--index', '--quiet'], { acts: true })) === null
          ) {
            throw new AppError(
              problem.code,
              problem.message,
              `${problem.hint ? `${problem.hint} ` : ''}Your open changes are on the shelf now.`,
            );
          }
          throw problem;
        },
      );
    });
  }
  /**
   * The only files that going to another commit, or bringing it in, can change. Asking git is much
   * quicker than having the timeline compare a big project with the disk twice.
   */
  private async betweenHere(look: Look, to: string): Promise<{ paths?: ProjectPath[] }> {
    const [text, { files, more }] = await Promise.all([
      look.git.maybe(['diff', '--name-only', '--no-renames', '-z', '--no-ext-diff', 'HEAD', to]),
      look.status(),
    ]);
    if (text === null || more > 0) return {};
    const paths = new Set(files.map((file) => file.path));
    for (const name of text.split('\0')) {
      const own = name ? look.own(name) : null;
      if (own !== null) paths.add(own);
    }
    return paths.size > MANY ? {} : { paths: [...paths] };
  }
  /** A branch, tag or id as the commit it means. */
  private async commitOf(look: Look, name: string): Promise<string> {
    goodCommit(name);
    for (const ref of [`refs/heads/${name}`, `refs/remotes/${name}`, name]) {
      const id = await look.has(ref);
      if (id) return id;
    }
    throw new AppError('no-commit', `There's nothing called ${name} here.`);
  }
  renameBranch(from: string, to: string): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      const [old, name] = [goodName(from), goodName(to)];
      if (old === name) return;
      const branches = (await look.branches()).filter((branch) => !branch.remote);
      if (!branches.some((branch) => branch.name === old)) {
        throw new AppError('no-branch', `There's no branch called ${old}.`);
      }
      const sameWord = old.toLowerCase() === name.toLowerCase();
      if (!sameWord && branches.some((branch) => branch.name.toLowerCase() === name.toLowerCase())) {
        throw new AppError('taken', `There's a branch called ${name} already.`, 'Pick another name.');
      }
      // Where big and small letters are the same to the disk, git takes the new name for a taken one.
      await look.git.must(['branch', sameWord ? '-M' : '-m', old, name], { acts: true });
    });
  }
  removeBranch(name: string, force = false): Promise<void> {
    return this.act(null, async () => {
      const { look, session } = await this.need();
      const branch = goodName(name);
      const known = (await look.branches()).find((one) => !one.remote && one.name === branch);
      if (!known) throw new AppError('no-branch', `There's no branch called ${branch} on this computer.`);
      if (known.current) {
        throw new AppError('current', `You're on ${branch} right now.`, 'Switch to another branch first.');
      }
      const text = await look.git.text([
        'rev-list',
        '--count',
        known.id,
        '--not',
        'HEAD',
        `--exclude=${branch}`,
        '--branches',
        '--remotes',
        '--tags',
        '--',
      ]);
      const lost = Number(text.trim());
      if (lost > 0 && !force) {
        throw new AppError(
          'only-here',
          `${plural(lost, 'commit')} on ${branch} ${lost === 1 ? 'is' : 'are'} nowhere else, and would be lost.`,
          'Merge or push the branch first, or remove it anyway.',
        );
      }
      const remove = () => look.git.must(['branch', '--quiet', '-D', branch], { acts: true });
      if (lost === 0) return void (await remove());
      // Commits aren't files of the project, so the timeline can only say how to get them back.
      const title = `Removed branch ${branch}, with ${plural(lost, 'commit')} only it had`;
      await session.project.history.carry(
        {
          title,
          through: 'git',
          paths: [],
          keep: {
            title,
            detail: `Git still has them for about two weeks. To get them back, run this in the terminal: git branch ${typeable(branch) ? branch : 'brought-back'} ${known.id}`,
          },
        },
        remove,
      );
    });
  }

  // Bringing things together

  merge(name: string) {
    return this.act('merge', async () => {
      const { look, session } = await this.need();
      const id = await this.commitOf(look, goodName(name));
      const state = await this.readyToMix(look);
      const remote = !(await look.has(`refs/heads/${name}`));
      const ref = remote ? `refs/remotes/${name}` : `refs/heads/${name}`;
      const from = (await look.has(ref)) ? (remote ? ref : name) : id;
      return this.mix(look, session, {
        args: ['merge', '--no-edit', '--no-overwrite-ignore', '--no-autostash', '--progress', from],
        writes: { names: await look.written(`HEAD...${id}`), to: id },
        done: `Brought ${name} into ${state.branch ?? 'this commit'}`,
        ...(await this.betweenHere(look, id)),
        clashed: `Started bringing ${name} into ${state.branch ?? 'this commit'}`,
      });
    });
  }
  /** Nothing may be half done, and git has to know who signs what comes out. */
  private async readyToMix(look: Look): Promise<GitReady> {
    const state = await look.state(0);
    if (state.middle) throw inTheMiddle(state.middle);
    if (!state.head) throw noFirstCommit();
    if (!state.me) throw noName();
    return state;
  }
  private async clashesNow(look: Look): Promise<ProjectPath[]> {
    const text = await look.git.text(['diff', '--name-only', '--diff-filter=U', '-z', '--no-ext-diff']);
    return [...new Set(text.split('\0').filter(Boolean))].flatMap((one) => look.own(one) ?? []);
  }
  /** Runs something that mixes two versions. It either works out, clashes, or didn't start at all. */
  private async mix(
    look: Look,
    session: Session,
    input: {
      args: string[];
      done: string;
      clashed: string;
      keep?: { title: string };
      atRisk?: ProjectPath[];
      paths?: ProjectPath[];
      /** The files it can write, and the version they come from. */
      writes?: { names: string[]; to: string };
    },
  ): Promise<{ clashes: ProjectPath[] }> {
    if (input.writes) await this.refuseOverIgnored(look, input.writes);
    const { result } = await session.project.history.carry(
      {
        title: ({ clashes }: { clashes: ProjectPath[] }) => (clashes.length > 0 ? input.clashed : input.done),
        through: 'git',
        ...(input.keep ? { keep: input.keep } : {}),
        ...(input.atRisk ? { atRisk: input.atRisk } : {}),
        ...(input.paths ? { paths: input.paths } : {}),
      },
      async ({ notKept }) => {
        if (notKept.length > 0) await session.project.trash(notKept);
        const before = await look.has('HEAD');
        const ran = await this.running(look, input.args);
        const clashes = ran.code === 0 ? [] : await this.clashesNow(look);
        if (ran.code !== 0 && clashes.length === 0) {
          const middle = await look.middle();
          if (middle || (await look.has('HEAD')) !== before) {
            throw this.whyNot(look, ran.err, ['pre-merge-commit', 'commit-msg', 'pre-commit', 'pre-rebase']);
          }
          throw explain(ran.err);
        }
        return { clashes };
      },
    );
    return result;
  }
  /** Git itself only looks out for new files that aren't ignored. */
  private async refuseOverIgnored(look: Look, { names, to }: { names: string[]; to: string }) {
    const lost = await look.ignoredInTheWay(names, to);
    if (lost.length === 0) return;
    const some =
      lost.length > 3 ? `${lost.slice(0, 3).join(', ')} and ${lost.length - 3} more` : lost.join(', ');
    throw new AppError(
      'in-the-way',
      `${some} would be written over, and git ignores ${lost.length === 1 ? 'it' : 'them'} here, so there's no other copy.`,
      `What comes in has ${lost.length === 1 ? 'a file' : 'files'} with the same name. Move yours somewhere else first, then try again.`,
    );
  }
  settle(path: ProjectPath, how: 'ours' | 'theirs' | 'by-hand'): Promise<void> {
    return this.act('merge', async () => {
      const { look, session } = await this.need();
      const { file, middle } = await this.fileNow(look, path);
      if (!file?.clash) throw new AppError('no-clash', `${baseName(path)} is settled already.`);
      const full = look.full(path);
      if (how === 'by-hand') {
        await this.refuseMarks(look, path);
        await look.git.must(['add', '--all', '--', full], { acts: true });
        return;
      }
      const [mine, other] = mineFirst(middle);
      const stage = how === 'ours' ? mine : other;
      const there = await look.git.text(['ls-files', '--unmerged', '-z', '--', full]);
      const has = there.split('\0').some((line) => line.split('\t')[0]?.endsWith(` ${stage}`));
      const name = baseName(path);
      await session.project.history.carry(
        {
          title: how === 'ours' ? `Kept our ${name}` : `Took their ${name}`,
          through: 'git',
          keep: { title: `Before settling ${name}` },
          paths: [path],
          atRisk: [path],
        },
        async ({ notKept }) => {
          if (notKept.length > 0) await session.project.trash(notKept);
          if (has) {
            const side = stage === '2' ? '--ours' : '--theirs';
            await look.git.must(['checkout', '--quiet', side, '--', full], { acts: true });
          } else await session.project.folder.remove(path);
          await look.git.must(['add', '--all', '--', full], { acts: true });
        },
      );
    });
  }
  private async refuseMarks(look: Look, path: ProjectPath) {
    const bytes = await look.onDisk(look.full(path), 20 * 1024 * 1024);
    const text = bytes ? latin(bytes) : '';
    if (/^<{7} /m.test(text) && /^>{7} /m.test(text)) {
      throw new AppError(
        'marks',
        `${baseName(path)} still has the marks git put where both sides changed it.`,
        'Pick what stays, take out the lines with <<<<<<<, ======= and >>>>>>>, and save it.',
      );
    }
  }
  finish(how: 'go-on' | 'give-up') {
    return this.act('merge', async () => {
      const { look, session } = await this.need();
      const middle = await look.middle();
      if (!middle) throw new AppError('nothing-open', "There's nothing to finish.");
      const clashes = await this.clashesNow(look);
      const what = { merge: 'merge', rebase: 'rebase', 'cherry-pick': 'copy of a commit', revert: 'revert' }[
        middle.of
      ];
      if (how === 'give-up') {
        // Giving up moved commits puts every file back, also ones that were changed since.
        const { files } = await look.status();
        const open = files.filter((file) => file.open && file.open !== 'new' && !file.repository);
        const mine = middle.of === 'rebase' ? open.map((file) => file.path) : [];
        return this.mix(look, session, {
          args: [middle.of, '--abort'],
          done: `Gave up the ${what}`,
          clashed: `Gave up the ${what}`,
          keep: { title: `Before giving up the ${what}` },
          atRisk: [...new Set([...clashes, ...mine])],
        });
      }
      const [first] = clashes;
      if (first !== undefined) {
        throw new AppError('clashes', `Settle ${baseName(first)} first. Both sides changed it.`);
      }
      return this.mix(look, session, {
        args:
          middle.of === 'merge'
            ? ['commit', '--no-edit', '--quiet', '--cleanup=strip']
            : [middle.of, '--continue'],
        done: `Finished the ${what}`,
        clashed: `Went on with the ${what}`,
      });
    });
  }

  // The server

  fetch(): Promise<void> {
    return this.act('fetch', async () => {
      const { look } = await this.need();
      if (look.remotes().length === 0) throw noServer();
      await this.fromServer(look, ['--all']);
    });
  }
  private async talk(look: Look): Promise<{ env: Record<string, string>; command: string; server?: string }> {
    const setting = (await look.git.maybe(['config', '--get', 'core.sshcommand']))?.trim();
    const remote = look.remotes()[0];
    const server = /^(?:[a-z+]+:\/\/)?(?:[^@/\s]*@)?([\w.-]+\.[a-z]+)[:/]/i.exec(remote?.address ?? '')?.[1];
    return {
      env: sshCommand({ env: look.git.program.env, ...(setting ? { setting } : {}) }),
      command: 'git fetch',
      ...(server ? { server } : {}),
    };
  }
  private async fromServer(look: Look, what: string[]) {
    const trying = await this.talk(look);
    const ran = await this.running(
      look,
      ['fetch', '--prune', '--progress', '--no-recurse-submodules', ...what],
      { env: trying.env, mayEnd: true },
    );
    if (ran.stopped) throw stoppedHere();
    if (ran.code !== 0) throw explain(ran.err, trying);
  }
  pull() {
    return this.act('pull', async () => {
      const { look, session } = await this.need();
      const state = await this.readyToMix(look);
      const { branch, upstream } = state;
      if (!branch) throw noBranch();
      const remote = look.remotes().find((one) => upstream?.startsWith(`${one.name}/`));
      if (!upstream || !remote) {
        throw new AppError('no-upstream', `${branch} isn't on the server yet.`, 'Push it first.');
      }
      // Reaching the server can take a while. Saving goes on meanwhile, and only what comes after waits.
      await this.fromServer(look, [remote.name]);
      const theirs = `refs/remotes/${upstream}`;
      if (!(await look.has(theirs))) {
        throw new AppError(
          'gone',
          `${upstream} isn't on the server anymore.`,
          'Push it again, or switch branches.',
        );
      }
      const setting = async (key: string) => (await look.git.maybe(['config', '--get', key]))?.trim();
      const rebase = (await setting(`branch.${branch}.rebase`)) ?? (await setting('pull.rebase')) ?? 'false';
      const only = (await setting('pull.ff')) === 'only';
      const args = /^(false|no|off|0|)$/i.test(rebase)
        ? [
            'merge',
            '--no-edit',
            '--no-overwrite-ignore',
            '--no-autostash',
            ...(only ? ['--ff-only'] : []),
            theirs,
          ]
        : ['rebase', ...(/^m(erges)?$/i.test(rebase) ? ['--rebase-merges'] : []), '--no-autostash', theirs];
      const names = await look.written(`HEAD...${theirs}`);
      if (args[0] === 'rebase') names.push(...(await look.everWritten(theirs, 'HEAD')));
      return this.mix(look, session, {
        args,
        writes: { names, to: theirs },
        done: `Pulled from ${upstream}`,
        clashed: `Started pulling from ${upstream}`,
        ...(await this.betweenHere(look, theirs)),
      });
    });
  }
  push(options: { remote?: string; replace?: boolean } = {}): Promise<void> {
    return this.act('push', async () => {
      const { look } = await this.need();
      const [status, middle] = await Promise.all([look.status(), look.middle()]);
      if (middle?.of === 'rebase') throw inTheMiddle(middle);
      const { branch, upstream } = status;
      if (!branch) throw noBranch();
      if (!status.head) throw noFirstCommit();
      const remotes = look.remotes().map((one) => one.name);
      if (remotes.length === 0) throw noServer();
      if (options.remote !== undefined && !remotes.includes(options.remote)) {
        throw new AppError('no-server', `There's no server called ${options.remote} here.`);
      }
      const usual = remotes.find((one) => upstream?.startsWith(`${one}/`));
      const remote =
        options.remote ?? usual ?? (remotes.includes('origin') ? 'origin' : (remotes[0] as string));
      const target = usual === remote && upstream ? upstream.slice(remote.length + 1) : branch;
      const there = `refs/heads/${target}`;
      const seen = await look.has(`refs/remotes/${remote}/${target}`);
      if (options.replace && seen) await this.refuseUnseen(look, branch, seen);
      const lease = options.replace ? [`--force-with-lease=${there}:${seen ?? ''}`] : [];
      const track = usual ? [] : ['--set-upstream'];
      const command = typeable(remote) && typeable(branch) ? `git push ${remote} ${branch}` : 'git push';
      const trying = { ...(await this.talk(look)), command };
      // Sending what's inside this repository too would run things nobody here said yes to. Git can still check.
      const inside = (await look.git.maybe(['config', '--get', 'push.recursesubmodules']))?.trim();
      const inner = /^(on-demand|only)$/i.test(inside ?? '') ? ['--recurse-submodules=check'] : [];
      const ran = await this.running(
        look,
        ['push', '--progress', ...inner, ...lease, ...track, remote, `refs/heads/${branch}:${there}`],
        { env: trying.env, mayEnd: true },
      );
      if (ran.stopped) throw stoppedHere();
      if (ran.code === 0) return;
      const known = explain(ran.err, trying);
      const isHook = look.place.hooks.includes('pre-push') && known.code === 'git';
      throw isHook ? hookSaidNo(ran.err) : known;
    });
  }
  /** Commits on the server that were never on this branch are someone's work that nobody here looked at. */
  private async refuseUnseen(look: Look, branch: string, seen: string) {
    const been = (await look.git.maybe(['log', '-g', '--format=%H', `refs/heads/${branch}`, '--'])) ?? '';
    const known = [...new Set(been.split('\n').filter(Boolean)), `refs/heads/${branch}`];
    const text = await look.git.text(['rev-list', '--count', seen, '--stdin'], {
      stdin: `${known.map((id) => `^${id}`).join('\n')}\n`,
    });
    const count = Number(text.trim());
    if (count > 0) {
      throw new AppError(
        'changed-there',
        `The server has ${plural(count, 'commit')} that ${count === 1 ? 'was' : 'were'} never on your ${branch}, so nothing was replaced.`,
        'Pull first, then push again.',
      );
    }
  }
  addRemote(name: string, address: string): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      const [clean, where] = [goodName(name), address.trim()];
      const problem = problemWithAddress(where);
      if (problem) throw new AppError('bad-address', problem);
      if (look.remotes().some((remote) => remote.name === clean)) {
        throw new AppError('taken', `There's a server called ${clean} already.`, 'Pick another name.');
      }
      await look.git.must(['remote', 'add', clean, where], { acts: true });
    });
  }
  removeRemote(name: string): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      if (!look.remotes().some((remote) => remote.name === name) || problemWithRef(name)) {
        throw new AppError('no-server', `There's no server called ${name} here.`);
      }
      await look.git.must(['remote', 'remove', name], { acts: true });
    });
  }

  // Looking back

  async log(query?: Parameters<GitApi['log']>[0]) {
    return (await this.need()).look.log(query);
  }
  async show(id: string) {
    const { look, session } = await this.need();
    const detail = await look.show(id);
    return { ...detail, symbols: await this.symbolsIn(look, session, detail) };
  }
  /** Which functions a commit touched. A big one isn't read in full just for this. */
  private async symbolsIn(look: Look, session: Session, detail: Awaited<ReturnType<Look['show']>>) {
    const found = new Set<SymbolId>();
    const read = async () => {
      const graph = await session.project.graph.get();
      const known = new Set(Object.keys(graph.symbols) as SymbolId[]);
      const files = detail.files.filter((file) => !file.binary && file.mark !== 'removed').slice(0, 30);
      for (const file of files) {
        if (![...known].some((id) => id.startsWith(`${file.path}#`))) continue;
        const old = detail.parents[0]
          ? await look.blob(`${detail.parents[0]}:${look.full(file.from ?? file.path)}`)
          : null;
        const now = await look.blob(`${detail.id}:${look.full(file.path)}`);
        const touched = await session.project.graph.touched(
          file.path,
          old ? old.toString('utf8') : null,
          now ? now.toString('utf8') : null,
        );
        for (const { id } of touched) if (known.has(id)) found.add(id);
      }
    };
    await Promise.race([
      read().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 700).unref?.()),
    ]);
    return [...found];
  }
  async changeIn(id: string, path: ProjectPath) {
    return (await this.need()).look.changeIn(id, path);
  }
  revert(id: string) {
    return this.act('merge', async () => {
      const { look, session } = await this.need();
      const commit = await look.one(id);
      const state = await this.readyToMix(look);
      if (state.files.some((file) => file.chosen)) {
        throw new AppError(
          'in-the-way',
          'Something is chosen for the next commit.',
          'Commit it first, or take it out.',
        );
      }
      const title = `Took back "${commit.title}"`;
      const [before] = commit.parents;
      const parent = commit.parents.length > 1 ? ['-m', '1'] : [];
      return this.mix(look, session, {
        args: ['revert', '--no-edit', ...parent, commit.id],
        ...(before ? { writes: { names: await look.written(commit.id, before), to: before } } : {}),
        done: title,
        clashed: `Started taking back "${commit.title}"`,
      }).catch(async (error) => {
        // Nothing was left of it, and git waits for a commit that has nothing in it.
        if ((await look.middle())?.of !== 'revert') throw error;
        await look.git.maybe(['revert', '--abort'], { acts: true });
        throw new AppError('nothing-left', 'Nothing of that commit is left to take back.');
      });
    });
  }
  tag(name: string, id: string): Promise<void> {
    return this.act(null, async () => {
      const { look } = await this.need();
      const commit = await look.one(id);
      await look.git.must(['tag', '--no-sign', goodName(name), commit.id], { acts: true });
    });
  }
  async blame(path: ProjectPath) {
    return (await this.need()).look.blame(path);
  }

  // The shelf

  private async putOnShelf(look: Look, title: string) {
    const { prefix } = look.place;
    await look.git.must(
      [
        'stash',
        'push',
        '--quiet',
        '--include-untracked',
        '-m',
        title,
        ...(prefix ? ['--', `:(top,literal)${prefix}`] : []),
      ],
      { acts: true, env: { GIT_LITERAL_PATHSPECS: '0' } },
    );
  }
  shelve(title?: string): Promise<void> {
    return this.act('other', async () => {
      const { look, session } = await this.need();
      const state = await this.readyToMix(look);
      const files = state.files.filter((file) => !file.repository);
      if (files.length === 0)
        throw new AppError('nothing-open', 'Nothing has changed, so the shelf stays empty.');
      const name =
        title?.replace(/\s+/g, ' ').trim() ||
        `${plural(files.length, 'file')} on ${state.branch ?? 'no branch'}`;
      await session.project.history.carry({ title: `Put "${name}" on the shelf`, through: 'git' }, () =>
        this.putOnShelf(look, name),
      );
    });
  }
  private async shelved(look: Look, id: string) {
    const items = await look.shelfList();
    const place = items.findIndex((item) => item.id === id);
    const item = items[place];
    if (!item) throw new AppError('no-shelf', "That isn't on the shelf anymore.");
    return { item, ref: `stash@{${place}}` };
  }
  unshelve(id: string) {
    return this.act('other', async () => {
      const { look, session } = await this.need();
      const { item } = await this.shelved(look, id);
      const middle = await look.middle();
      if (middle) throw inTheMiddle(middle);
      if ((await this.clashesNow(look)).length > 0) throw explain('unmerged files');
      await this.refuseOverIgnored(look, { names: await look.written(`${id}^1`, id), to: id });
      const { result } = await session.project.history.carry(
        {
          title: ({ clashes }: { clashes: ProjectPath[] }) =>
            clashes.length > 0
              ? `Started taking "${item.title}" off the shelf`
              : `Took "${item.title}" off the shelf`,
          through: 'git',
        },
        async () => {
          // With what was chosen, if that still fits.
          let ran = await look.git.run(['stash', 'apply', '--quiet', '--index', id], { acts: true });
          if (ran.code !== 0 && /without --index|conflicts in index/i.test(ran.err)) {
            ran = await look.git.run(['stash', 'apply', '--quiet', id], { acts: true });
          }
          const clashes = ran.code === 0 ? [] : await this.clashesNow(look);
          if (ran.code !== 0 && clashes.length === 0) throw explain(ran.err);
          // After a clash it stays there too, until the person takes it away.
          if (clashes.length === 0) await this.offShelf(look, id);
          return { clashes };
        },
      );
      return result;
    });
  }
  private async offShelf(look: Look, id: string) {
    // Its number may be another one by now.
    const { ref } = await this.shelved(look, id);
    await look.git.must(['stash', 'drop', '--quiet', ref], { acts: true });
  }
  dropShelf(id: string): Promise<void> {
    return this.act('other', async () => {
      const { look, session } = await this.need();
      const { item } = await this.shelved(look, id);
      // It isn't in the project's files, so the timeline can only say how to get it back.
      await session.project.history.carry(
        {
          title: `Threw away "${item.title}" from the shelf`,
          through: 'git',
          paths: [],
          keep: {
            title: `Threw away "${item.title}" from the shelf`,
            detail: `Git still has it for about two weeks. To get it back, run this in the terminal: git stash apply ${id}`,
          },
        },
        () => this.offShelf(look, id),
      );
    });
  }

  // One thing at a time

  private queues = new Map<'here' | 'there', Promise<unknown>>();
  private busy: Doing[] = [];
  /** Which of them the work at hand belongs to, when two go on side by side. */
  private own = new AsyncLocalStorage<Doing | null>();
  private programs = new Set<Running>();
  /**
   * Whatever changes the repository goes through here, one after the other. Talking to a server doesn't
   * keep anyone from choosing files or committing meanwhile.
   */
  private act<T>(doing: GitBusy['doing'] | null, work: () => Promise<T>): Promise<T> {
    const lane = doing === 'fetch' || doing === 'push' ? 'there' : 'here';
    if (lane === 'there' || doing === 'pull') void this.quiet?.end(0);
    const run = async () => {
      const mine: Doing | null = doing ? { doing, programs: new Set() } : null;
      if (mine) this.busy.push(mine);
      this.sayBusy();
      try {
        return await this.own.run(mine, work);
      } catch (error) {
        if (error instanceof AppError) throw error;
        console.warn('[git]', hideTokens(String(error)));
        throw explain(String(error instanceof Error ? error.message : error));
      } finally {
        if (mine) this.busy.splice(this.busy.indexOf(mine), 1);
        this.sayBusy();
        // Whoever asked sees the new state together with the answer, or a moment after a mistake.
        await this.refreshNow().catch(() => {});
      }
    };
    const turn = (this.queues.get(lane) ?? Promise.resolve()).then(run, run);
    this.queues.set(
      lane,
      turn.catch(() => {}),
    );
    return turn;
  }
  private lastSaid = 'null';
  private sayBusy() {
    const top = this.busy.at(-1);
    const busy: GitBusy | null = top
      ? {
          doing: top.doing,
          ...(top.words ? { words: top.words } : {}),
          ...(top.programs.size > 0 ? { mayStop: true } : {}),
        }
      : null;
    const said = JSON.stringify(busy);
    if (said === this.lastSaid) return;
    this.lastSaid = said;
    this.parts.emitter.emit('git:busy', busy);
  }
  /** Runs what `busy` shows, with its progress, so that it can be ended. */
  private async running(
    look: Look,
    args: string[],
    { mayEnd = false, ...input }: RunInput & { mayEnd?: boolean } = {},
  ) {
    const mine = this.own.getStore();
    if (mine?.cancelled) throw stoppedHere();
    let told = 0;
    let program: Running | null = null;
    const ran = await look.git.run(args, {
      ...input,
      acts: true,
      most: LOTS,
      running: (now) => {
        if (now) {
          program = now;
          this.programs.add(now);
          if (mayEnd) mine?.programs.add(now);
          this.sayBusy();
        } else if (program) {
          this.programs.delete(program);
          mine?.programs.delete(program);
        }
      },
      onProgress: (words) => {
        if (!mine || Date.now() - told < 100) return;
        told = Date.now();
        mine.words = words;
        this.sayBusy();
      },
    });
    return { ...ran, stopped: mayEnd && !!mine?.cancelled && ran.code !== 0 };
  }
  async cancel(): Promise<void> {
    const top = this.busy.at(-1);
    if (!top) return;
    top.cancelled = true;
    await Promise.all([...top.programs].map((program) => program.end(0)));
  }
}

const stoppedHere = () => new AppError('cancelled', 'Stopped.');
const notInParts = (path: ProjectPath) =>
  new AppError('whole-only', `${baseName(path)} can only be taken as a whole.`);
const changedSince = () =>
  new AppError('changed-since', 'This change is different now.', 'Look at it again, then pick once more.');
const noName = () =>
  new AppError('no-name', "Git doesn't know who you are yet.", 'Say your name and email first.');
const noServer = () =>
  new AppError('no-server', "This project isn't connected to a server yet.", 'Add the address of one first.');
const noBranch = () =>
  new AppError('no-branch', "You're on a commit, not on a branch.", 'Make a branch from it first.');
const noFirstCommit = () => new AppError('no-commit', 'Make a first commit before that.');
const inTheMiddle = (middle: Middle) =>
  new AppError('in-the-middle', `There's a ${middle.of} going on.`, 'Finish it first, or give it up.');

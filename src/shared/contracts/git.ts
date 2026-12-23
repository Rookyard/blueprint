import type { IsoTime, ProjectPath, SymbolId } from './common';

/** What happened to a file, in git's eyes. */
export type GitMark = 'added' | 'changed' | 'removed' | 'moved' | 'kind-changed';

export interface GitFile {
  path: ProjectPath;
  /** Where it was before it moved. */
  from?: ProjectPath;
  /** Chosen for the next commit. A file can have some lines chosen and others not. */
  chosen: GitMark | null;
  /** Not chosen yet. `new` is a file git doesn't follow yet. */
  open: GitMark | 'new' | null;
  /** Both sides changed it. Nothing can be committed until each of these is settled. */
  clash?: 'both-changed' | 'both-added' | 'we-removed' | 'they-removed' | 'both-removed';
  /** Lines added and removed, chosen and open together. Missing for pictures and other binary files. */
  plus?: number;
  minus?: number;
  binary?: boolean;
  /** Another git repository inside this one. It's shown, and otherwise left alone. */
  repository?: boolean;
}

export interface GitBranch {
  name: string;
  current: boolean;
  /** The branch on the server it belongs to, like `origin/main`. */
  upstream?: string;
  /** Commits here that the server doesn't have yet, and the other way around. */
  ahead?: number;
  behind?: number;
  /** Its branch on the server was deleted. */
  gone?: boolean;
  /** Only on the server so far. Switching to it makes a branch here. */
  remote?: boolean;
  /** The last commit on it. */
  id: string;
  title: string;
  at: IsoTime;
}

export interface GitCommit {
  id: string;
  /** Commits it follows. Two or more is a merge. */
  parents: string[];
  title: string;
  body?: string;
  author: string;
  email?: string;
  at: IsoTime;
  /** Branches and tags that point here. */
  branches: string[];
  tags: string[];
  /** It's on the server too. */
  shared: boolean;
}
export interface GitCommitDetail extends GitCommit {
  files: Array<{
    path: ProjectPath;
    from?: ProjectPath;
    mark: GitMark;
    plus?: number;
    minus?: number;
    binary?: boolean;
  }>;
  /** Functions it touched, when the files are still known to the blueprint. */
  symbols: SymbolId[];
}

export type GitState =
  /** `no-program`: git isn't installed. `no-repository`: this project doesn't use git yet. */
  | { kind: 'no-project' | 'no-repository' | 'reading' }
  /** `old`: git is there, but this version of it can't do what's needed. */
  | { kind: 'no-program'; old?: string }
  /**
   * The project came with git settings that would run programs of its own. Nothing runs until the person
   * has seen `why` and said yes.
   */
  | { kind: 'held'; why: string[] }
  | GitReady;
export interface GitReady {
  kind: 'ready';
  /** Goes up with every change, so a late answer can be told from a new one. */
  version: number;
  /** Null when no branch is checked out, only a commit. */
  branch: string | null;
  /** The commit it's on. Null before the first one. */
  head: string | null;
  /** Another one whenever any branch or tag comes, goes or moves, also those of the server. */
  names?: string;
  upstream?: string;
  ahead: number;
  behind: number;
  /** Changed files, by path. */
  files: GitFile[];
  /** Too many to list. The rest is left out. */
  more?: number;
  /**
   * The project is a folder inside a bigger repository. So many files outside of it are chosen, or
   * clash, and belong to the next commit too.
   */
  elsewhere?: number;
  /** In the middle of something that has to be finished or given up. */
  middle?: {
    of: 'merge' | 'rebase' | 'cherry-pick' | 'revert';
    step?: number;
    steps?: number;
    theirs?: string;
  };
  remotes: Array<{
    name: string;
    address: string;
    /** Where commits are sent, when that's another place than where they come from. */
    sendsTo?: string;
    /** A page to open in a browser. */
    page?: string;
  }>;
  /** Work put aside. */
  shelf: Array<{ id: string; title: string; at: IsoTime; files: number }>;
  /** Who commits are signed with. Missing when git doesn't know a name yet. */
  me?: { name: string; email: string };
}

/** What's running now, for a progress line. Only one of these at a time. */
export interface GitBusy {
  doing: 'commit' | 'push' | 'pull' | 'fetch' | 'switch' | 'merge' | 'clone' | 'other';
  /** What git says about it, already in plain words, like `Sending 40%`. */
  words?: string;
  /** It can be stopped now. Something that changes files goes on to its end, which takes a moment. */
  mayStop?: boolean;
}

/** A piece of a change that can be chosen on its own. */
export interface GitPiece {
  /** Stays the same as long as the lines do. */
  id: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** The function it's in, when git or the blueprint knows. */
  inside?: string;
  lines: Array<{
    kind: 'same' | 'added' | 'removed';
    text: string;
    old?: number;
    new?: number /** No line break at the end. */;
    bare?: boolean;
  }>;
}
export interface GitChange {
  path: ProjectPath;
  from?: ProjectPath;
  /** Whole texts, for showing them side by side. Null when it didn't exist, missing when binary or huge. */
  before?: string | null;
  after?: string | null;
  pieces: GitPiece[];
  binary?: boolean;
  /** Too big to show in pieces. */
  huge?: boolean;
}
export type GitSide = 'open' | 'chosen';

export interface GitApi {
  state(): Promise<GitState>;
  /** Looks again. The state is also followed by itself while a project is open. */
  refresh(): Promise<GitState>;
  /** "Yes, use this project's own git settings." Holds for exactly those settings. */
  trust(): Promise<GitState>;
  /** Starts using git in this project, with a first branch called `main` and a sensible .gitignore if there's none. */
  init(): Promise<GitState>;
  setMe(me: { name: string; email: string /** Only for this project. */; here: boolean }): Promise<void>;

  /** The difference of one file: what's open, or what's chosen. */
  change(path: ProjectPath, side: GitSide): Promise<GitChange>;
  /** Puts files, or a few pieces or lines of one file, in the next commit. */
  choose(paths: ProjectPath[]): Promise<void>;
  unchoose(paths: ProjectPath[]): Promise<void>;
  choosePart(
    path: ProjectPath,
    side: GitSide,
    part: { piece: string /** Indexes in `lines`. Left out: all of it. */; lines?: number[] },
  ): Promise<void>;
  /** Throws open changes away. The timeline keeps a point from right before, whose id comes back. */
  drop(paths: ProjectPath[]): Promise<{ momentId: string | null }>;
  dropPart(
    path: ProjectPath,
    part: { piece: string; lines?: number[] },
  ): Promise<{ momentId: string | null }>;

  commit(input: {
    message: string /** Replace the last commit instead. */;
    again?: boolean /** Commit everything that's open too. */;
    all?: boolean;
  }): Promise<GitCommit>;
  /** Takes the last commit back and keeps its changes, chosen. Only while the server doesn't have it. */
  uncommit(): Promise<void>;
  /** A message for what's chosen, written by the connected agent. The person can change it. */
  suggestMessage(agentId?: string): Promise<{ message: string }>;

  branches(): Promise<GitBranch[]>;
  switchTo(
    name: string,
    options?: {
      create?: boolean;
      from?: string /** Take open changes along, or put them on the shelf first. */;
      open?: 'take' | 'shelve';
    },
  ): Promise<void>;
  renameBranch(from: string, to: string): Promise<void>;
  /** Refused when it holds commits that are nowhere else, unless `force`. */
  removeBranch(name: string, force?: boolean): Promise<void>;
  /** Brings another branch into this one. */
  merge(name: string): Promise<{ clashes: ProjectPath[] }>;
  /** For a file both sides changed: take one side whole, or say that it's settled by hand. */
  settle(path: ProjectPath, how: 'ours' | 'theirs' | 'by-hand'): Promise<void>;
  /** Goes on after clashes are settled, or gives the whole thing up and puts everything back. */
  finish(how: 'go-on' | 'give-up'): Promise<{ clashes: ProjectPath[] }>;

  fetch(): Promise<void>;
  pull(): Promise<{ clashes: ProjectPath[] }>;
  push(options?: {
    /** First push of a branch: where to. */ remote?: string /** Only over what was seen there. */;
    replace?: boolean;
  }): Promise<void>;
  addRemote(name: string, address: string): Promise<void>;
  removeRemote(name: string): Promise<void>;
  /** Ends what `busy` shows. */
  cancel(): Promise<void>;

  log(query?: {
    /** A branch, tag or commit. Left out: every branch. */ of?: string;
    path?: ProjectPath;
    text?: string;
    before?: string;
    limit?: number;
  }): Promise<{ commits: GitCommit[]; more: boolean }>;
  show(id: string): Promise<GitCommitDetail>;
  changeIn(id: string, path: ProjectPath): Promise<GitChange>;
  /** Makes a new commit that takes an old one out. */
  revert(id: string): Promise<{ clashes: ProjectPath[] }>;
  tag(name: string, id: string): Promise<void>;
  /** Who wrote each line last, for the editor. */
  blame(
    path: ProjectPath,
  ): Promise<Array<{ line: number; lines: number; id: string; title: string; author: string; at: IsoTime }>>;

  shelve(title?: string): Promise<void>;
  unshelve(id: string): Promise<{ clashes: ProjectPath[] }>;
  dropShelf(id: string): Promise<void>;
}
export interface GitEvents {
  'git:changed': GitState;
  /** Null when it's over. */
  'git:busy': GitBusy | null;
}

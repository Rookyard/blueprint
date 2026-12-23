/** Everything the Git screen can do, with the questions it asks first and what it says after. */
import { problemWithAddress } from '../../../core/git/names';
import {
  AppError,
  baseName,
  type GitBranch,
  type GitCommit,
  type GitFile,
  type GitReady,
  type ProjectPath,
} from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { askPerson, toast, toastError } from '../../ui';
import { openView } from '../../workspace/store';
import { saveFile, unsavedFiles } from '../editor/public';
import { askFor, checkName } from './Prompt';
import { readyGit, type Side, showFile, showPage, useGitView } from './store';
import { many } from './words';

const files = (n: number) => many(n, 'file');
const listed = (paths: ProjectPath[]) =>
  paths.length === 1 ? baseName(paths[0] ?? '') : files(paths.length);

/** Runs one of git's steps. False when it didn't work, after telling the person why. */
async function tried(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    // Whoever pressed Stop knows.
    if (isOne(error, 'stopped', 'cancelled')) toast((error as AppError).message);
    else toastError(error);
    return false;
  }
}
const isOne = (error: unknown, ...codes: string[]) => error instanceof AppError && codes.includes(error.code);

/** Git only sees what's on the disk. False when the person would rather stop here. */
async function savedFirst(): Promise<boolean> {
  const paths = unsavedFiles();
  if (paths.length === 0) return true;
  const answer = await askPerson({
    art: 'git',
    title: `Save ${listed(paths)} first?`,
    text: `Git only sees what is saved. ${paths.length === 1 ? 'This file has' : 'These files have'} changes that aren't on the disk yet.`,
    yes: 'Save and go on',
    other: 'Go on without',
  });
  if (answer === 'other') return true;
  if (answer === 'no') return false;
  for (const path of paths) if (!(await saveFile(path))) return false;
  return true;
}

// What goes in the next commit

export const choose = (paths: ProjectPath[]) => tried(() => api.git.choose(paths));
export const unchoose = (paths: ProjectPath[]) => tried(() => api.git.unchoose(paths));
export interface Part {
  piece: string;
  lines?: number[];
}
/** One after the other: every piece that's taken makes a new difference for the next one. */
export const choosePart = (path: ProjectPath, side: Side, parts: Part[]) =>
  tried(async () => {
    for (const part of parts) await api.git.choosePart(path, side, part);
  });

const thrown = (what: string, momentId: string | null) =>
  toast(
    `Threw away ${what}.`,
    momentId
      ? {
          hint: 'The timeline kept it.',
          action: { label: 'Show it there', run: () => openView('timeline', { momentId }) },
        }
      : {},
  );
export async function drop(paths: ProjectPath[]): Promise<void> {
  if (paths.length === 0) return;
  const answer = await askPerson({
    title: `Throw away the changes to ${listed(paths)}?`,
    text: 'The files go back to how they were in the last commit, or how you chose them. The timeline keeps what you had, so you can get it back from there.',
    yes: 'Throw away',
    danger: true,
  });
  if (answer !== 'yes') return;
  await tried(async () => {
    const { momentId } = await api.git.drop(paths);
    thrown(`the changes to ${listed(paths)}`, momentId);
  });
}
/** A few lines don't need a question: the timeline is one click away. */
export const dropPart = (path: ProjectPath, part: Part) =>
  tried(async () => {
    const { momentId } = await api.git.dropPart(path, part);
    const what = part.lines ? many(part.lines.length, 'line') : 'that piece';
    thrown(`${what} of ${baseName(path)}`, momentId);
  });

// Committing

export type CommitStart = { push?: boolean; all?: boolean };
/** Says what's missing, or null when it went through. */
export async function commit({ push = false, all }: CommitStart = {}): Promise<'title' | null> {
  const git = readyGit();
  const { message, again } = useGitView.getState();
  const title = message.title.trim();
  if (!git) return null;
  if (!title) return 'title';
  if (!(await savedFirst())) return null;
  const chosen = git.files.some((f) => f.chosen);
  if (again) {
    const last = await api.git.show(git.head ?? 'HEAD').catch(() => null);
    if (last?.shared) {
      const answer = await askPerson({
        title: 'Replace a commit that others may have?',
        text: 'The last commit is on the server already. Replacing it means the server has to take yours over its own, and people who have the old one get both.',
        yes: 'Replace it',
        danger: true,
      });
      if (answer !== 'yes') return null;
    }
  }
  const body = message.body.trim();
  const done = await tried(async () => {
    await api.git.commit({
      message: body ? `${title}\n\n${body}` : title,
      ...(again ? { again } : {}),
      ...(all || (!chosen && !again) ? { all: true } : {}),
    });
    useGitView.setState({ message: { title: '', body: '' }, again: false });
  });
  if (!done) return null;
  if (push) await pushNow();
  else {
    toast(git.branch ? `Committed to ${git.branch}.` : 'Committed.', {
      ...(git.remotes.length > 0 && git.branch
        ? { action: { label: 'Send it to the server', run: () => void pushNow() } }
        : {}),
    });
  }
  return null;
}
/** Starts over from the last commit: its message comes back to be changed. */
export async function startAgain(on: boolean): Promise<void> {
  const git = readyGit();
  if (!on || !git?.head) {
    useGitView.setState({ again: false });
    return;
  }
  useGitView.setState({ again: true });
  if (useGitView.getState().message.title) return;
  const last = await api.git.show(git.head).catch(() => null);
  if (last && useGitView.getState().again && !useGitView.getState().message.title) {
    useGitView.setState({ message: { title: last.title, body: last.body ?? '' } });
  }
}
export async function takeBack(last: Pick<GitCommit, 'title' | 'body'>): Promise<void> {
  const answer = await askPerson({
    art: 'git',
    title: `Take back "${last.title}"?`,
    text: 'The commit goes away. Everything in it stays in your files, chosen for the next commit.',
    yes: 'Take it back',
  });
  if (answer !== 'yes') return;
  await tried(async () => {
    await api.git.uncommit();
    if (!useGitView.getState().message.title) {
      useGitView.setState({ message: { title: last.title, body: last.body ?? '' } });
    }
    showPage('changes');
  });
}
export async function writeMessage(agentId?: string): Promise<void> {
  const { message } = useGitView.getState();
  if (message.title.trim() || message.body.trim()) {
    const answer = await askPerson({
      art: 'git',
      title: 'Write over your message?',
      text: "What you typed makes way for the agent's words.",
      yes: 'Write over it',
    });
    if (answer !== 'yes') return;
  }
  await tried(async () => {
    const { message: words } = await api.git.suggestMessage(agentId);
    const [title = '', ...rest] = words.trim().split('\n');
    useGitView.setState({ message: { title, body: rest.join('\n').trim() } });
  });
}
export const writers = () => useAgents.getState().connected;

// The server

export async function pushNow(options: { replace?: boolean } = {}): Promise<void> {
  const git = readyGit();
  if (!git) return;
  if (git.remotes.length === 0) return addServer();
  try {
    await api.git.push({
      ...(git.upstream ? {} : { remote: git.remotes[0]?.name }),
      ...options,
    });
    toast(`The server has ${git.branch ?? 'it'} now.`);
  } catch (error) {
    if (isOne(error, 'stopped', 'cancelled')) toast((error as AppError).message);
    else if (isOne(error, 'behind', 'rejected')) {
      const answer = await askPerson({
        art: 'git',
        title: 'The server has commits you don’t have',
        text: 'Someone sent commits to this branch since you last looked. Get them first, and then send yours.',
        yes: 'Get them now',
      });
      if (answer === 'yes') await pullNow();
    } else toastError(error);
  }
}
export async function replaceThere(): Promise<void> {
  const git = readyGit();
  if (!git?.branch) return;
  const answer = await askPerson({
    title: `Put your ${git.branch} over the one on the server?`,
    text: `Commits that are only on the server are gone from ${git.branch} there. If someone sent one since you last looked, this stops and tells you.`,
    yes: 'Replace it',
    danger: true,
  });
  if (answer === 'yes') await pushNow({ replace: true });
}
export async function pullNow(): Promise<void> {
  if (!(await savedFirst())) return;
  await tried(async () => {
    const { clashes } = await api.git.pull();
    if (clashes.length > 0) tellClashes(clashes);
    else toast('You have everything from the server.');
  });
}
export const fetchNow = () =>
  tried(async () => {
    await api.git.fetch();
    const git = readyGit();
    if (!git) return;
    toast(git.behind > 0 ? `${many(git.behind, 'new commit')} on the server.` : 'Nothing new on the server.');
  });
export const stop = () => void api.git.cancel().catch(toastError);
/** A page's address, one for ssh, or a folder that others can reach too. */
const checkAddress = (value: string): string | undefined => {
  const address = value.trim();
  if (!address) return 'Paste the address of the repository.';
  if (!/^([a-z][\w+.-]*:\/\/|[\w.-]+@[\w.-]+:|[\w+.-]+::|-|\/|\\\\|[a-z]:[\\/])/i.test(address)) {
    return 'An address starts with https:// or git@, or is a whole path to a folder.';
  }
  return problemWithAddress(address) ?? undefined;
};
export async function addServer(): Promise<void> {
  const git = readyGit();
  const taken = git?.remotes.map((r) => r.name) ?? [];
  const answers = await askFor({
    title: 'Add a server',
    text: 'Make an empty repository on GitHub, GitLab or wherever you keep code, and paste its address here.',
    fields: [
      {
        name: 'address',
        label: 'Address',
        code: true,
        placeholder: 'https://github.com/you/project.git',
        check: checkAddress,
      },
      {
        name: 'name',
        label: 'Name',
        value: taken.includes('origin') ? '' : 'origin',
        help: 'What git calls it. Most people keep origin.',
        code: true,
        check: (value) => checkName(value, taken),
      },
    ],
    yes: 'Add it',
  });
  if (!answers?.address || !answers.name) return;
  const { name, address } = answers;
  await tried(async () => {
    await api.git.addRemote(name, address);
    toast(
      `Added ${name}.`,
      git?.head ? { action: { label: 'Send this branch', run: () => void pushNow() } } : {},
    );
  });
}
export async function removeServer(name: string): Promise<void> {
  const answer = await askPerson({
    art: 'git',
    title: `Forget ${name}?`,
    text: 'Only this computer forgets its address. Nothing on the server changes.',
    yes: 'Forget it',
  });
  if (answer === 'yes') await tried(() => api.git.removeRemote(name));
}

// Branches

const openFiles = (git: GitReady | null) =>
  git?.files.filter((f) => f.chosen || (f.open && f.open !== 'new')) ?? [];

/** Open changes can come along or wait on the shelf. Undefined: the person stays where they are. */
async function whatAboutOpen(where: string): Promise<{ open?: 'take' | 'shelve' } | undefined> {
  if (!(await savedFirst())) return undefined;
  const open = openFiles(readyGit());
  if (open.length === 0) return {};
  const answer = await askPerson({
    art: 'git',
    title: `Bring your open changes to ${where}?`,
    text: `${listed(open.map((f) => f.path))} ${open.length === 1 ? 'has' : 'have'} changes that aren't in a commit yet. They can come along, or wait on the shelf until you're back.`,
    yes: 'Bring them along',
    other: 'Put them on the shelf',
  });
  if (answer === 'no') return undefined;
  return { open: answer === 'other' ? 'shelve' : 'take' };
}
export async function switchTo(branch: Pick<GitBranch, 'name'>): Promise<void> {
  const git = readyGit();
  if (git?.branch === branch.name) return;
  const options = await whatAboutOpen(branch.name);
  if (options) await tried(() => api.git.switchTo(branch.name, options));
}
export async function newBranch(from?: { name: string; id: string }, name = ''): Promise<void> {
  const taken = (await api.git.branches().catch(() => [])).map((b) => b.name);
  const answers = await askFor({
    title: 'New branch',
    text: from
      ? `It starts at ${from.name}.`
      : 'It starts from where you are now, and your open changes come along.',
    fields: [
      {
        name: 'name',
        label: 'Name',
        value: name,
        placeholder: 'bigger-dial',
        code: true,
        check: (value) => checkName(value, taken),
      },
    ],
    yes: 'Make it and switch',
  });
  if (!answers?.name) return;
  const options = from ? await whatAboutOpen(answers.name) : { open: 'take' as const };
  if (!options) return;
  await tried(() =>
    api.git.switchTo(answers.name!, { ...options, create: true, ...(from ? { from: from.id } : {}) }),
  );
}
export async function renameBranch(branch: GitBranch): Promise<void> {
  const taken = (await api.git.branches().catch(() => []))
    .map((b) => b.name)
    .filter((n) => n !== branch.name);
  const answers = await askFor({
    title: `Rename ${branch.name}`,
    text: branch.upstream ? 'Only here. On the server it keeps its name until you send it again.' : undefined,
    fields: [
      {
        name: 'name',
        label: 'Name',
        value: branch.name,
        code: true,
        check: (value) => checkName(value, taken),
      },
    ],
    yes: 'Rename',
  });
  if (answers?.name && answers.name !== branch.name) {
    await tried(() => api.git.renameBranch(branch.name, answers.name!));
  }
}
export async function removeBranch(branch: GitBranch): Promise<void> {
  const answer = await askPerson({
    art: 'git',
    title: `Remove ${branch.name}?`,
    text: 'Only the name goes. Commits that are on another branch or on the server stay.',
    yes: 'Remove it',
  });
  if (answer !== 'yes') return;
  try {
    await api.git.removeBranch(branch.name);
    toast(`Removed ${branch.name}.`);
  } catch (error) {
    if (!isOne(error, 'not-merged', 'only-here')) return toastError(error);
    const sure = await askPerson({
      title: `${branch.name} has commits that are nowhere else`,
      text: 'If you remove it, nothing leads to them anymore. The timeline notes how to get them back, for about two weeks.',
      yes: 'Remove it anyway',
      danger: true,
    });
    if (sure === 'yes') await tried(() => api.git.removeBranch(branch.name, true));
  }
}
/** The screen itself says what to do with them, so no message lies over it. */
const tellClashes = ([first]: ProjectPath[]) => {
  showPage('changes');
  if (first !== undefined) showFile(first, 'open');
};
export async function mergeIn(branch: Pick<GitBranch, 'name'>): Promise<void> {
  const git = readyGit();
  if (!git || !(await savedFirst())) return;
  const answer = await askPerson({
    art: 'git',
    title: `Merge ${branch.name} into ${git.branch ?? 'here'}?`,
    text: `Everything from ${branch.name} comes into ${git.branch ?? 'the commit you are on'}. ${branch.name} itself stays as it is.`,
    yes: 'Merge',
  });
  if (answer !== 'yes') return;
  await tried(async () => {
    const { clashes } = await api.git.merge(branch.name);
    if (clashes.length > 0) tellClashes(clashes);
    else toast(`${branch.name} is in ${git.branch ?? 'here'} now.`);
  });
}
export const settle = (path: ProjectPath, how: 'ours' | 'theirs' | 'by-hand') =>
  tried(() => api.git.settle(path, how));
export async function finish(how: 'go-on' | 'give-up'): Promise<void> {
  if (how === 'give-up') {
    const answer = await askPerson({
      title: 'Give up and go back?',
      text: 'Everything goes back to how it was before you started. What you settled so far is lost, but the timeline still has the files.',
      yes: 'Give up',
      danger: true,
    });
    if (answer !== 'yes') return;
  }
  await tried(async () => {
    const { clashes } = await api.git.finish(how);
    if (clashes.length > 0) tellClashes(clashes);
    else toast(how === 'go-on' ? 'Done. Both sides are together.' : 'Everything is back to how it was.');
  });
}

// Commits

export async function takeOut(commit: GitCommit): Promise<void> {
  if (!(await savedFirst())) return;
  const answer = await askPerson({
    art: 'git',
    title: `Take out "${commit.title}"?`,
    text: 'This makes a new commit that does the opposite. The old one stays in the history, and everything after it is kept.',
    yes: 'Take it out',
  });
  if (answer !== 'yes') return;
  await tried(async () => {
    const { clashes } = await api.git.revert(commit.id);
    if (clashes.length > 0) tellClashes(clashes);
    else toast('Taken out, in a new commit.');
  });
}
export async function tagCommit(commit: GitCommit): Promise<void> {
  const answers = await askFor({
    title: 'Tag this commit',
    text: `A tag is a name that stays with one commit, like the number of a version. This one is "${commit.title}".`,
    fields: [
      { name: 'name', label: 'Tag', placeholder: 'v1.0', code: true, check: (value) => checkName(value) },
    ],
    yes: 'Tag it',
  });
  if (!answers?.name) return;
  await tried(async () => {
    await api.git.tag(answers.name!, commit.id);
    toast(`Tagged ${answers.name}.`);
  });
}
export async function copy(text: string, what: string): Promise<void> {
  await tried(async () => {
    await navigator.clipboard.writeText(text);
    toast(`Copied ${what}.`);
  });
}
/** The commit on the server's own page, when the address of the server says where that is. */
export function pageOf(git: GitReady | null, commit: GitCommit): string | null {
  const page = git?.remotes.find((r) => r.page)?.page;
  if (!page || !commit.shared) return null;
  return `${page.replace(/\/$/, '')}/${/bitbucket\.org/.test(page) ? 'commits' : 'commit'}/${commit.id}`;
}
export const openPage = (url: string) => tried(() => api.app.openExternal(url));

// The shelf

export async function shelve(): Promise<void> {
  if (!(await savedFirst())) return;
  const answers = await askFor({
    title: 'Put your changes on the shelf',
    text: 'Your files go back to the last commit. What you had waits on the shelf until you take it down.',
    fields: [{ name: 'title', label: 'What is it?', placeholder: 'Half of a bigger dial' }],
    yes: 'Put it there',
  });
  if (answers) await tried(() => api.git.shelve(answers.title || undefined));
}
export const unshelve = (id: string) =>
  tried(async () => {
    const { clashes } = await api.git.unshelve(id);
    if (clashes.length > 0) tellClashes(clashes);
    else toast('Back in your files.');
  });
export async function dropShelf(item: GitReady['shelf'][number]): Promise<void> {
  const answer = await askPerson({
    title: `Throw away "${item.title}"?`,
    text: `${files(item.files)} on the shelf. The timeline notes how to get them back, for about two weeks.`,
    yes: 'Throw away',
    danger: true,
  });
  if (answer === 'yes') await tried(() => api.git.dropShelf(item.id));
}

// Beginnings

/** The list of files that appears says it all. */
export const begin = () => tried(() => api.git.init());
export const trust = () => tried(() => api.git.trust());
export const setMe = (me: { name: string; email: string; here: boolean }) => tried(() => api.git.setMe(me));
export const lookAgain = () => tried(() => api.git.refresh());

export const openPaths = (list: GitFile[]) => list.filter((f) => f.open && !f.clash).map((f) => f.path);
export const chosenPaths = (list: GitFile[]) => list.filter((f) => f.chosen).map((f) => f.path);

/** Git: its screen, its commands, its settings, and its marks in the editor. */
import {
  ArrowDown,
  ArrowsClockwise,
  ArrowUp,
  GitBranch as Branch,
  CloudArrowDown,
  CloudArrowUp,
  GitCommit as CommitIcon,
  PencilLine,
  Plus,
  Tray,
} from '@phosphor-icons/react';
import { useGit } from '../../state/git';
import { useProject } from '../../state/project';
import { changeSettings, settingsNow } from '../../state/settings';
import { toast } from '../../ui';
import { later } from '../../workspace/later';
import { type Command, registerCommands, registerSettings, registerView } from '../../workspace/registry';
import {
  addServer,
  begin,
  choose,
  chosenPaths,
  fetchNow,
  newBranch,
  openPaths,
  pullNow,
  pushNow,
  shelve,
  unchoose,
  writeMessage,
  writers,
} from './actions';
import { openSwitcher } from './BranchSwitcher';
import { editorInFront, goToChange } from './in-editor';
import { GitSettings } from './Settings';
import { readyGit, setFilter, showPage } from './store';

registerView<object>({
  type: 'git',
  icon: Branch,
  title: () => 'Git',
  key: () => 'git',
  comesBackWith: {},
  component: later(() => import('./Git').then((m) => m.Git)),
  tile: { order: 4.5, params: {}, label: 'Git' },
});
registerSettings({
  id: 'git',
  title: 'Git',
  order: 95,
  icon: Branch,
  component: GitSettings,
  keywords: 'commit branch blame fetch author',
});

const hasProject = () => useProject.getState().current !== null;
const ready = () => readyGit() !== null;
const some = (what: 'open' | 'chosen' | 'any') => () => {
  const files = readyGit()?.files ?? [];
  return files.some((f) => (what === 'any' ? true : f[what] && !f.clash));
};
const onServer = () => Boolean(readyGit()?.remotes.length);
const quiet = () => ready() && !readyGit()?.middle;
/** The title of the message is where a commit starts. */
const toMessage = () => {
  showPage('changes');
  let tries = 0;
  const look = () => {
    const field = document.querySelector<HTMLInputElement>('form[aria-label="The next commit"] input');
    if (field) field.focus();
    else if (tries++ < 40) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
/** Whoever comes by command goes on by keyboard: to the list of what they asked for. */
const toList = (page: Parameters<typeof showPage>[0], name: string) => () => {
  showPage(page);
  let tries = 0;
  const look = () => {
    const list = document.querySelector<HTMLElement>(`[data-view] [role="listbox"][aria-label^="${name}"]`);
    if (list?.getClientRects().length) list.focus();
    else if (tries++ < 60) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
const command = (c: Omit<Command, 'group'>): Command => ({ group: 'Git', ...c });

registerCommands(
  command({
    id: 'git.changes',
    title: 'See what changed in Git',
    keys: 'Ctrl+Shift+G',
    icon: Branch,
    anywhere: true,
    when: hasProject,
    run: toList('changes', 'Changed files'),
  }),
  command({
    id: 'git.commit',
    title: 'Write a commit',
    icon: CommitIcon,
    when: () => quiet() && some('any')(),
    run: toMessage,
  }),
  command({
    id: 'git.write',
    title: 'Have an agent write the commit message',
    icon: PencilLine,
    when: () => quiet() && some('any')() && writers().length > 0,
    run: async () => {
      showPage('changes');
      await writeMessage(writers()[0]?.id);
    },
  }),
  command({
    id: 'git.chooseAll',
    title: 'Put every change in the commit (stage all)',
    when: some('open'),
    run: async () => void (await choose(openPaths(readyGit()?.files ?? []))),
  }),
  command({
    id: 'git.unchooseAll',
    title: 'Take everything out of the commit (unstage all)',
    when: some('chosen'),
    run: async () => void (await unchoose(chosenPaths(readyGit()?.files ?? []))),
  }),
  command({ id: 'git.history', title: 'See every commit', when: ready, run: toList('history', 'Commits') }),
  command({
    id: 'git.fileHistory',
    title: 'See every commit that changed this file',
    when: () => ready() && editorInFront() !== undefined,
    run: () => {
      const path = editorInFront()?.path;
      if (!path) return;
      setFilter({ path, text: undefined, of: undefined });
      showPage('history');
    },
  }),
  command({
    id: 'git.branches',
    title: 'See branches, the shelf and servers',
    when: ready,
    run: () => showPage('branches'),
  }),
  command({
    id: 'git.switch',
    title: 'Switch to another branch',
    keys: 'Ctrl+Shift+B',
    icon: Branch,
    anywhere: true,
    when: quiet,
    run: openSwitcher,
  }),
  command({
    id: 'git.newBranch',
    title: 'Make a new branch',
    icon: Plus,
    when: () => quiet() && Boolean(readyGit()?.head),
    run: () => newBranch(),
  }),
  command({
    id: 'git.fetch',
    title: 'Look for new commits on the server (fetch)',
    icon: ArrowsClockwise,
    when: onServer,
    run: async () => void (await fetchNow()),
  }),
  command({
    id: 'git.pull',
    title: 'Get new commits from the server (pull)',
    icon: CloudArrowDown,
    when: () => quiet() && Boolean(readyGit()?.upstream),
    run: () => pullNow(),
  }),
  command({
    id: 'git.push',
    title: 'Send your commits to the server (push)',
    icon: CloudArrowUp,
    when: () => onServer() && Boolean(readyGit()?.branch && readyGit()?.head),
    run: () => pushNow(),
  }),
  command({
    id: 'git.addServer',
    title: 'Add a server (remote)',
    icon: Plus,
    when: ready,
    run: () => addServer(),
  }),
  command({
    id: 'git.shelve',
    title: 'Put open changes on the shelf (stash)',
    icon: Tray,
    when: () => quiet() && some('any')() && Boolean(readyGit()?.head),
    run: () => shelve(),
  }),
  command({
    id: 'git.start',
    title: 'Start using git in this project (init)',
    when: () => useGit.getState().git.kind === 'no-repository',
    run: async () => {
      showPage('changes');
      await begin();
    },
  }),
  command({
    id: 'git.nextChange',
    title: 'Next change since the last commit',
    keys: 'Alt+F5',
    icon: ArrowDown,
    anywhere: true,
    when: () => ready() && editorInFront() !== undefined,
    run: () => step(1),
  }),
  command({
    id: 'git.previousChange',
    title: 'Change before this one since the last commit',
    keys: 'Alt+Shift+F5',
    icon: ArrowUp,
    anywhere: true,
    when: () => ready() && editorInFront() !== undefined,
    run: () => step(-1),
  }),
  command({
    id: 'git.blame',
    title: 'Say who wrote the line you are on, or stop (blame)',
    when: ready,
    run: async () => void (await changeSettings({ git: { blame: !settingsNow().git.blame } })),
  }),
);
function step(by: 1 | -1): void {
  const editor = editorInFront();
  if (editor && !goToChange(editor.view, by)) toast('This file is the same as in the last commit.');
}

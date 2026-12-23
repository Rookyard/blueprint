/** One line about the branch you're on: its name, what's between here and the server, and the next step. */
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CaretDown,
  CloudArrowDown,
  CloudArrowUp,
  DotsThree,
  GitBranch as Glyph,
  Plus,
  Tray,
  Warning,
} from '@phosphor-icons/react';
import type { GitReady } from '../../../shared';
import { useGit } from '../../state/git';
import { Button, Menu, type MenuItem, Working } from '../../ui';
import { keysNow } from '../../workspace/keys';
import { addServer, fetchNow, openPage, pullNow, pushNow, replaceThere, shelve, stop } from './actions';
import { openSwitcher } from './BranchSwitcher';
import css from './Git.module.css';
import { BUSY_WORDS, MIDDLE_WORDS, shortId } from './words';

/** What to do next with the server, or null when both have the same. */
function nextStep(git: GitReady): { label: string; run: () => void } | null {
  if (!git.head) return null;
  if (git.remotes.length === 0) return { label: 'Add a server', run: () => void addServer() };
  if (!git.branch) return null;
  if (!git.upstream) return { label: 'Send this branch', run: () => void pushNow() };
  if (git.behind > 0) return { label: `Get ${git.behind.toLocaleString()}`, run: () => void pullNow() };
  if (git.ahead > 0) return { label: `Send ${git.ahead.toLocaleString()}`, run: () => void pushNow() };
  return null;
}
export function sayServer(git: GitReady): string {
  if (!git.head) return 'No commit yet';
  if (!git.branch) return 'On one commit, not on a branch';
  if (git.remotes.length === 0) return 'Only on this computer';
  if (!git.upstream) return 'Not on the server yet';
  const parts = [
    git.behind > 0 && `${git.behind.toLocaleString()} to get`,
    git.ahead > 0 && `${git.ahead.toLocaleString()} to send`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Same as the server';
}
export function serverMenu(git: GitReady): MenuItem[] {
  const [first] = git.remotes;
  const page = git.remotes.find((r) => r.page)?.page;
  const open = git.files.length > 0;
  return [
    ...(first
      ? [
          {
            label: 'Look for new commits (fetch)',
            icon: ArrowsClockwise,
            keys: keysNow('git.fetch'),
            run: () => void fetchNow(),
          },
          ...(git.upstream
            ? [
                {
                  label: 'Get them (pull)',
                  icon: CloudArrowDown,
                  keys: keysNow('git.pull'),
                  run: () => void pullNow(),
                },
              ]
            : []),
          ...(git.branch && git.head
            ? [
                {
                  label: 'Send yours (push)',
                  icon: CloudArrowUp,
                  keys: keysNow('git.push'),
                  run: () => void pushNow(),
                },
              ]
            : []),
        ]
      : [{ label: 'Add a server (remote)', icon: Plus, run: () => void addServer() }]),
    ...(page
      ? [{ label: "Open the project's page", icon: ArrowSquareOut, run: () => void openPage(page) }]
      : []),
    ...(open && git.head && !git.middle
      ? [
          'divider' as const,
          { label: 'Put open changes on the shelf (stash)', icon: Tray, run: () => void shelve() },
        ]
      : []),
    ...(git.upstream && git.ahead > 0 && git.behind > 0
      ? [
          'divider' as const,
          {
            label: 'Put yours over it (force push)',
            icon: Warning,
            danger: true,
            run: () => void replaceThere(),
          },
        ]
      : []),
  ];
}

export function Server({ git }: { git: GitReady }) {
  const busy = useGit((s) => s.busy);
  if (busy) {
    return (
      <div className={css.server}>
        <Working kind="wire" label={busy.words ?? BUSY_WORDS[busy.doing]} />
        {busy.mayStop && (
          <Button look="quiet" onClick={stop}>
            Stop
          </Button>
        )}
      </div>
    );
  }
  if (git.middle) {
    const { of, theirs, step, steps } = git.middle;
    return (
      <p className={css.server}>
        <span className={css.middle}>
          {MIDDLE_WORDS[of]}
          {theirs && (
            <>
              {' '}
              <b>{theirs}</b>
            </>
          )}
          {of === 'merge' && git.branch && (
            <>
              {' into '}
              <b>{git.branch}</b>
            </>
          )}
          {step && steps ? `, ${step} of ${steps}` : ''}
        </span>
      </p>
    );
  }
  const next = nextStep(git);
  const name = git.branch ?? (git.head ? shortId(git.head) : 'main');
  return (
    <div className={css.server}>
      <button
        type="button"
        className={css.on}
        aria-haspopup="dialog"
        aria-label={`On ${name}. Switch to another branch`}
        onClick={openSwitcher}
      >
        <Glyph size={15} aria-hidden="true" />
        <span>{name}</span>
        <CaretDown size={11} weight="bold" aria-hidden="true" />
      </button>
      <span className={css.apart} title={sayServer(git)}>
        {sayServer(git)}
      </span>
      {next && <Button onClick={next.run}>{next.label}</Button>}
      <Menu items={() => serverMenu(git)} align="end">
        <button type="button" className={css.dots} aria-label="More for the server">
          <DotsThree size={18} weight="bold" aria-hidden="true" />
        </button>
      </Menu>
    </div>
  );
}

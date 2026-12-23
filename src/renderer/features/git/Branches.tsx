/** Every branch here and on the server, what waits on the shelf, and the servers this project knows. */
import {
  ArrowSquareOut,
  Check,
  CloudArrowDown,
  Copy,
  DotsThree,
  GitMerge,
  GitBranch as Glyph,
  HardDrives,
  ListBullets,
  PencilSimple,
  Plus,
  Trash,
  Tray,
} from '@phosphor-icons/react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import type { GitBranch, GitReady } from '../../../shared';
import { Button, Menu, type MenuItem, When } from '../../ui';
import {
  addServer,
  copy,
  dropShelf,
  mergeIn,
  newBranch,
  openPage,
  removeBranch,
  removeServer,
  renameBranch,
  shelve,
  switchTo,
  unshelve,
} from './actions';
import css from './Branches.module.css';
import { sayApart, useBranches } from './branches-state';
import { Slow } from './Difference';
import { Server } from './Server';
import { setFilter, useGitView } from './store';
import { GitWord, many } from './words';

/** Long lists start with the newest ones. */
const FIRST = 40;

export function Branches({ git }: { git: GitReady }) {
  const branches = useBranches(true);
  const [all, setAll] = useState(false);
  const newest = [...(branches ?? [])].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.at.localeCompare(a.at),
  );
  const here = newest.filter((b) => !b.remote);
  const there = newest.filter((b) => b.remote);
  const shown = (list: GitBranch[]) => (all ? list : list.slice(0, FIRST));
  const more = here.length + there.length - shown(here).length - shown(there).length;
  /** Up and down go from row to row, to the same button in each. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const row = (e.target as Element).closest('[data-row]');
    if (step === undefined || !row) return;
    e.preventDefault();
    const rows = [...e.currentTarget.querySelectorAll('[data-row]')];
    const mine = [...row.querySelectorAll('button')].indexOf(e.target as HTMLButtonElement);
    const buttons = rows[rows.indexOf(row) + step]?.querySelectorAll('button');
    (buttons?.[mine] ?? buttons?.[buttons.length - 1])?.focus();
  };
  const open = git.files.length > 0;
  return (
    <>
      <div className={css.strip}>
        <Server git={git} />
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrows are a shortcut between the buttons inside */}
      <div className={css.scroller} onKeyDown={onKeyDown}>
        <div className={css.page}>
          <Section
            title="On this computer"
            action={
              git.head && (
                <Button look="quiet" icon={Plus} onClick={() => void newBranch()}>
                  New branch
                </Button>
              )
            }
          >
            {!branches && <Slow label="Reading branches" />}
            {branches && here.length === 0 && (
              <p className={css.none}>The first commit makes the first branch.</p>
            )}
            {shown(here).map((b) => (
              <BranchRow key={b.name} branch={b} git={git} />
            ))}
          </Section>
          {there.length > 0 && (
            <Section title="Only on the server">
              {shown(there).map((b) => (
                <BranchRow key={b.name} branch={b} git={git} />
              ))}
            </Section>
          )}
          {more > 0 && (
            <Button look="quiet" onClick={() => setAll(true)}>
              Show {many(more, 'older branch', 'older branches')}
            </Button>
          )}
          <Section
            title="On the shelf"
            word="stash"
            action={
              open &&
              git.head &&
              !git.middle && (
                <Button look="quiet" icon={Tray} onClick={() => void shelve()}>
                  Put open changes here
                </Button>
              )
            }
          >
            {git.shelf.length === 0 && (
              <p className={css.none}>
                Empty. Changes you aren't done with can wait here while you do something else.
              </p>
            )}
            {git.shelf.map((item) => (
              <div key={item.id} className={css.row} data-row="">
                <Tray size={15} aria-hidden="true" />
                <span className={css.name}>{item.title}</span>
                <span className={css.about}>{many(item.files, 'file')}</span>
                <span className={css.when}>
                  <When at={item.at} />
                </span>
                <Acts
                  label={item.title}
                  menu={() => [
                    { label: 'Take it down', icon: Tray, run: () => void unshelve(item.id) },
                    { label: 'Throw it away', icon: Trash, danger: true, run: () => void dropShelf(item) },
                  ]}
                >
                  <Button onClick={() => void unshelve(item.id)}>Take down</Button>
                </Acts>
              </div>
            ))}
          </Section>
          <Section
            title="Servers"
            word="remotes"
            action={
              <Button look="quiet" icon={Plus} onClick={() => void addServer()}>
                Add a server
              </Button>
            }
          >
            {git.remotes.length === 0 && (
              <p className={css.none}>
                None yet. With one, your commits have a second home and others can get them.
              </p>
            )}
            {git.remotes.map(({ name, address, sendsTo, page }) => (
              <div key={name} className={css.row} data-row="">
                <HardDrives size={15} aria-hidden="true" />
                <span className={css.name}>{name}</span>
                <span className={`code ${css.about} ${css.address}`} title={address}>
                  {address}
                  {sendsTo && `, but sends to ${sendsTo}`}
                </span>
                <span />
                <Acts
                  label={name}
                  menu={() => [
                    ...(page
                      ? [{ label: 'Open its page', icon: ArrowSquareOut, run: () => void openPage(page) }]
                      : []),
                    { label: 'Copy its address', icon: Copy, run: () => void copy(address, 'its address') },
                    { label: 'Forget it', icon: Trash, danger: true, run: () => void removeServer(name) },
                  ]}
                />
              </div>
            ))}
          </Section>
        </div>
      </div>
    </>
  );
}

function Section({
  title,
  word,
  action,
  children,
}: {
  title: string;
  word?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <header className={css.head}>
        <h2>{title}</h2>
        {word && <GitWord>{word}</GitWord>}
        <span />
        {action}
      </header>
      {children}
    </section>
  );
}
function Acts({ label, menu, children }: { label: string; menu: () => MenuItem[]; children?: ReactNode }) {
  return (
    <span className={css.acts}>
      {children}
      <Menu items={menu} align="end">
        <button type="button" className={css.dots} aria-label={`More for ${label}`}>
          <DotsThree size={18} weight="bold" aria-hidden="true" />
        </button>
      </Menu>
    </span>
  );
}

function BranchRow({ branch, git }: { branch: GitBranch; git: GitReady }) {
  const { name, current, remote } = branch;
  const apart = git.remotes.length === 0 ? '' : sayApart(branch);
  const free = !git.middle;
  const menu = (): MenuItem[] => [
    ...(!current && free
      ? [
          { label: 'Switch to it', icon: remote ? CloudArrowDown : Glyph, run: () => void switchTo(branch) },
          { label: `Merge it into ${git.branch ?? 'here'}`, icon: GitMerge, run: () => void mergeIn(branch) },
        ]
      : []),
    {
      label: 'See its commits',
      icon: ListBullets,
      run: () => {
        setFilter({ of: name, path: undefined, text: undefined });
        useGitView.setState({ page: 'history', commit: branch.id, commitPath: null, symbol: null });
      },
    },
    { label: 'New branch from here', icon: Plus, run: () => void newBranch({ name, id: branch.id }) },
    ...(remote ? [] : [{ label: 'Rename it', icon: PencilSimple, run: () => void renameBranch(branch) }]),
    ...(remote || current
      ? []
      : [
          'divider' as const,
          { label: 'Remove it', icon: Trash, danger: true, run: () => void removeBranch(branch) },
        ]),
  ];
  return (
    <div className={css.row} data-row="" data-current={current}>
      {current ? (
        <Check size={15} weight="bold" aria-label="You're on it" />
      ) : remote ? (
        <CloudArrowDown size={15} aria-hidden="true" />
      ) : (
        <Glyph size={15} aria-hidden="true" />
      )}
      <span className={css.name} title={name}>
        {name}
      </span>
      <span className={css.about} title={branch.title}>
        {branch.title}
      </span>
      <span className={css.when}>{apart || <When at={branch.at} />}</span>
      <Acts label={name} menu={menu}>
        {current ? (
          <span className={css.here}>You're here</span>
        ) : (
          free && <Button onClick={() => void switchTo(branch)}>Switch</Button>
        )}
      </Acts>
    </div>
  );
}

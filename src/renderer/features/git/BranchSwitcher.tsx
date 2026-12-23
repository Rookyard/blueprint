/** From one branch to another in two keys: type a bit of its name, press Enter. A new name makes a new one. */
import { Check, CloudArrowDown, GitBranch as Glyph, Plus } from '@phosphor-icons/react';
import { Dialog } from 'radix-ui';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { GitBranch } from '../../../shared';
import { sayWhen } from '../../ui';
import { newBranch, switchTo } from './actions';
import { sayApart, useBranches } from './branches-state';
import { mountDialogs } from './Prompt';
import css from './Switcher.module.css';
import { useReadyGit } from './store';

const useSwitcher = create<{ open: boolean; before: Element | null }>(() => ({ open: false, before: null }));
export function openSwitcher(): void {
  mountDialogs();
  useSwitcher.setState({ open: true, before: document.activeElement });
}
const close = () => useSwitcher.setState({ open: false });

type Row = { kind: 'branch'; branch: GitBranch } | { kind: 'new'; name: string };

export function BranchSwitcher() {
  const open = useSwitcher((s) => s.open);
  const ready = useReadyGit() !== null;
  const after = useRef<(() => void) | null>(null);
  return (
    <Dialog.Root open={open && ready} onOpenChange={(next) => !next && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className={css.around} />
        <Dialog.Content
          className={css.box}
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const { before } = useSwitcher.getState();
            if (before instanceof HTMLElement) before.focus({ preventScroll: true });
            // A question may follow, and it needs the page to itself.
            after.current?.();
            after.current = null;
          }}
        >
          <Dialog.Title className="visually-hidden">Switch to another branch</Dialog.Title>
          <Inside
            onPick={(row) => {
              after.current = () =>
                void (row.kind === 'new' ? newBranch(undefined, row.name) : switchTo(row.branch));
              close();
            }}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Inside({ onPick }: { onPick: (row: Row) => void }) {
  const branches = useBranches(true);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  /** Someone typed a name and pressed Enter before the branches were read. */
  const [waiting, setWaiting] = useState(false);
  const rows = useMemo((): Row[] => {
    const words = text.trim().toLowerCase().replaceAll(' ', '-');
    const found = (branches ?? [])
      .filter((b) => b.name.toLowerCase().includes(words))
      .sort((a, b) => Number(b.name.startsWith(words)) - Number(a.name.startsWith(words)))
      .map((branch): Row => ({ kind: 'branch', branch }));
    const exact = branches?.some((b) => b.name.toLowerCase() === words);
    return exact || !branches ? found : [...found, { kind: 'new', name: text.trim().replaceAll(' ', '-') }];
  }, [branches, text]);
  // The one you're on is first when nothing is typed, and going there does nothing.
  const start = !text && rows[0]?.kind === 'branch' && rows[0].branch.current ? 1 : 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words, other rows
  useEffect(() => setAt(Math.min(start, Math.max(0, rows.length - 1))), [text, start]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView?.({ block: 'nearest' });
  }, [at]);
  useEffect(() => {
    const row = rows[Math.min(at, rows.length - 1)];
    if (waiting && branches && row) onPick(row);
  }, [waiting, branches, rows, at, onPick]);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step !== undefined && rows.length > 0) {
      e.preventDefault();
      setAt((old) => (old + step + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[at];
      if (row) onPick(row);
      else if (!branches) setWaiting(true);
    }
  };
  return (
    <>
      <div className={css.field}>
        <Glyph size={16} aria-hidden="true" />
        <input
          // biome-ignore lint/a11y/noAutofocus: it's what the box is for
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="branches"
          aria-activedescendant={rows[at] ? `branch-${at}` : undefined}
          aria-label="Name of a branch"
          placeholder="Switch to, or name a new one"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setWaiting(false);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div ref={list} id="branches" className={css.rows} role="listbox" aria-label="Branches">
        {rows.map((row, index) => (
          <div
            key={row.kind === 'new' ? 'new' : row.branch.name}
            id={`branch-${index}`}
            className={css.row}
            role="option"
            tabIndex={-1}
            aria-selected={index === at}
            onPointerMove={() => setAt(index)}
            onClick={() => onPick(row)}
            onKeyDown={onKeyDown}
          >
            {row.kind === 'new' ? (
              <>
                <Plus size={15} aria-hidden="true" />
                <span className={css.name}>
                  {row.name ? (
                    <>
                      New branch <b>{row.name}</b>
                    </>
                  ) : (
                    'New branch'
                  )}
                </span>
              </>
            ) : (
              <>
                {row.branch.current ? (
                  <Check size={15} weight="bold" aria-label="You're on it" />
                ) : row.branch.remote ? (
                  <CloudArrowDown size={15} aria-label="On the server" />
                ) : (
                  <Glyph size={15} aria-hidden="true" />
                )}
                <span className={css.name}>
                  <b>{row.branch.name}</b>
                  <small>{row.branch.title}</small>
                </span>
                <span className={css.when}>
                  {row.branch.ahead || row.branch.behind ? sayApart(row.branch) : sayWhen(row.branch.at)}
                </span>
              </>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

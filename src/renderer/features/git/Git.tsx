/** The Git screen: what changed, every commit, and the branches. */
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { GitReady } from '../../../shared';
import { useGit } from '../../state/git';
import { Splitter, useKeptSize } from '../../ui';
import type { ViewProps } from '../../workspace/registry';
import { Branches } from './Branches';
import { ChangeList } from './ChangeList';
import { Clash } from './Clash';
import { Commit } from './Commit';
import { Composer } from './Composer';
import { Difference } from './Difference';
import css from './Git.module.css';
import { History } from './History';
import { mountDialogs } from './Prompt';
import { Server } from './Server';
import { AllCommitted, NotReady } from './States';
import { loadLog, type Page, pathOfKey, startGitView, useGitView } from './store';
import { TouchMap } from './TouchMap';
import { MARK_WORDS, many } from './words';

/** Below this the list and what's picked in it take turns instead of sharing the room. */
const NARROW = 720;
const LIST_WIDTH = 348;

export function Git({ visible }: ViewProps<object>) {
  const git = useGit((s) => s.git);
  useEffect(() => {
    startGitView();
    mountDialogs();
  }, []);
  return git.kind === 'ready' ? <Ready git={git} visible={visible} /> : <NotReady git={git} />;
}

function Ready({ git, visible }: { git: GitReady; visible: boolean }) {
  const page = useGitView((s) => s.page);
  const front = useGitView((s) => s.front);
  const commit = useGitView((s) => s.commit);
  const asked = useGitView((s) => s.asked);
  const [width, setWidth] = useKeptSize('git.list', LIST_WIDTH);
  const [room, setRoom] = useState(1000);
  const [opened, setOpened] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setRoom(entry.contentRect.width);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page starts at its list
  useEffect(() => setOpened(false), [page]);
  // A commit or a file asked for from elsewhere is what the person wants to see.
  useEffect(() => {
    if (asked > 0) setOpened(true);
  }, [asked]);
  useEffect(() => {
    if (page === 'history' && useGitView.getState().status === 'idle') void loadLog();
  }, [page]);

  const open = useCallback((withKeyboard: boolean) => {
    setOpened(true);
    if (!withKeyboard) return;
    requestAnimationFrame(() => {
      const find = (what: string) => root.current?.querySelector<HTMLElement>(`[data-front] ${what}`);
      (find('[role=checkbox][tabindex="0"]') ?? find('nav button') ?? find('button'))?.focus();
    });
  }, []);
  /** Escape goes back to the list, from wherever the keyboard is in the lines. */
  const leave = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !(e.target as HTMLElement).closest('[data-front]'))
      return;
    e.preventDefault();
    setOpened(false);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[role=listbox]')?.focus());
  };

  if (page === 'branches') {
    return (
      <div ref={root} className={css.whole}>
        <Tabs git={git} page={page} />
        <Branches git={git} />
      </div>
    );
  }
  const narrow = room < NARROW;
  const file = front ? git.files.find((f) => f.path === front.path) : undefined;
  const something = page === 'changes' ? file !== undefined : commit !== null;
  const showSide = !narrow || !opened || !something;
  const showFront = !narrow || (opened && something);
  const back = narrow ? () => setOpened(false) : undefined;
  const changes =
    front && file ? (
      file.clash ? (
        <Clash key={file.path} git={git} file={file} onBack={back} />
      ) : (
        <Difference
          key={`${front.side}:${front.path}`}
          source={front.side}
          path={front.path}
          from={file.from}
          mark={MARK_WORDS[(front.side === 'chosen' ? file.chosen : file.open) ?? 'changed']}
          onBack={back}
        >
          <Touched git={git} />
        </Difference>
      )
    ) : (
      git.files.length === 0 && <AllCommitted git={git} />
    );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for Escape from what's inside
    <div ref={root} className={css.git} data-narrow={narrow} onKeyDown={leave}>
      <div
        className={css.side}
        style={{ width: narrow ? '100%' : Math.min(width, room - 380) }}
        hidden={!showSide}
      >
        <Tabs git={git} page={page} />
        <Server git={git} />
        {page === 'changes' ? (
          <>
            {narrow && git.files.length === 0 ? (
              <AllCommitted git={git} />
            ) : (
              <ChangeList git={git} visible={visible && showSide} onOpen={open} />
            )}
            <Composer git={git} />
          </>
        ) : (
          <History git={git} visible={visible && showSide} onOpen={open} />
        )}
      </div>
      {!narrow && (
        <Splitter
          axis="x"
          label="Width of the list"
          size={width}
          min={300}
          max={560}
          grows="forward"
          usual={LIST_WIDTH}
          onResize={setWidth}
        />
      )}
      {showFront && (
        <div data-front="" style={{ display: 'flex', flex: 1, minWidth: 0 }}>
          {page === 'changes' ? changes : <Commit git={git} id={commit} onBack={back} />}
        </div>
      )}
    </div>
  );
}

/** What the commit is about so far. With open files in front, what those are about. */
function Touched({ git }: { git: GitReady }) {
  const front = useGitView((s) => s.front);
  const picked = useGitView((s) => s.picked);
  if (!front) return null;
  const { side } = front;
  if (side === 'chosen') {
    const paths = git.files.filter((f) => f.chosen).map((f) => f.path);
    return <TouchMap source="chosen" paths={paths} rows={4} of="This commit" />;
  }
  const paths = [...picked].map(pathOfKey).flatMap((k) => (k.side === 'open' ? [k.path] : []));
  const several = paths.length > 1;
  return (
    <TouchMap
      source="open"
      paths={several ? paths : [front.path]}
      rows={4}
      of={several ? `The change to ${many(paths.length, 'file')}` : 'This change'}
    />
  );
}

const PAGES: Array<{ page: Page; label: string }> = [
  { page: 'changes', label: 'Changes' },
  { page: 'history', label: 'History' },
  { page: 'branches', label: 'Branches' },
];
function Tabs({ git, page }: { git: GitReady; page: Page }) {
  const count = git.files.length + (git.more ?? 0);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = PAGES[(PAGES.findIndex((p) => p.page === page) + step + PAGES.length) % PAGES.length];
    if (!next) return;
    useGitView.setState({ page: next.page });
    // The bar may be another one after that.
    requestAnimationFrame(() => document.getElementById(`git-${next.page}`)?.focus());
  };
  return (
    <div className={css.tabs} role="tablist" aria-label="Git" onKeyDown={onKeyDown}>
      {PAGES.map(({ page: to, label }) => (
        <button
          key={to}
          id={`git-${to}`}
          type="button"
          role="tab"
          className={css.tab}
          aria-selected={to === page}
          tabIndex={to === page ? 0 : -1}
          onClick={() => useGitView.setState({ page: to })}
        >
          {label} {to === 'changes' && count > 0 && <span>{count.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  );
}

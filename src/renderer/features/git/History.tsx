/** Every commit, on wires down the page: the line you're on is the strong one, others come from it and join it. */
import { GitBranch as Glyph, MagnifyingGlass, Tag, X } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { baseName, type GitCommit, type GitReady } from '../../../shared';
import { Button, dateFormat, Empty, IconButton, RightClickMenu, sayWhen, Working } from '../../ui';
import { commitMenu } from './Commit';
import css from './History.module.css';
import { type Drawn, type LogRow, MOST_LANES, toLogRows, type Wire, widestOf } from './lanes';
import { loadOlder, setFilter, useGitView } from './store';

const NODE = 16;
/** Narrower than this, the wires move together so that the words get more room. */
const NARROW = 400;
/** Where a wire runs. */
const laneAt = (lane: number, narrow: boolean) =>
  narrow ? 15 + Math.min(lane, MOST_LANES - 1) * 8 : 20 + Math.min(lane, MOST_LANES - 1) * 13;

export function History({
  git,
  visible,
  onOpen,
}: {
  git: GitReady;
  visible: boolean;
  onOpen: (withKeyboard: boolean) => void;
}) {
  const commits = useGitView((s) => s.commits);
  const more = useGitView((s) => s.more);
  const status = useGitView((s) => s.status);
  const filter = useGitView((s) => s.filter);
  const picked = useGitView((s) => s.commit);
  const filtered = Boolean(filter.text || filter.path);
  const rows = useMemo(
    () => toLogRows(commits, git.head, more, filtered),
    [commits, git.head, more, filtered],
  );
  const at = rows.findIndex((r) => r.key === picked);

  // Something is always picked, so the other half is never empty.
  useEffect(() => {
    const [first] = commits;
    if (first && !picked) useGitView.setState({ commit: first.id, commitPath: null });
  }, [commits, picked]);

  const scroller = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const has = commits.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list is only there with commits in it
  useLayoutEffect(() => {
    const list = scroller.current;
    if (!list) return;
    const measure = () => list.clientWidth > 0 && setNarrow(list.clientWidth < NARROW);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(list);
    return () => watch.disconnect();
  }, [has, status === 'reading']);
  const gutter = laneAt(widestOf(rows) - 1, narrow) + (narrow ? 16 : 20);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => rows[i]?.height ?? 0,
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 12,
    enabled: visible,
  });
  const items = virtual.getVirtualItems();
  const last = items.at(-1)?.index ?? 0;
  useEffect(() => {
    if (more && last > rows.length - 40) void loadOlder();
  }, [last, rows, more]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another one is picked
  useLayoutEffect(() => {
    if (at >= 0 && visible) virtual.scrollToIndex(at, { align: 'auto' });
  }, [picked, visible, status]);

  const pick = (id: string) => useGitView.setState({ commit: id, commitPath: null, symbol: null });
  const onKeyDown = (e: KeyboardEvent) => {
    const list = rows.flatMap((r) => (r.type === 'commit' ? [r.key] : []));
    const now = picked ? list.indexOf(picked) : -1;
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / 50));
    const to = {
      ArrowDown: now + 1,
      ArrowUp: now - 1,
      PageDown: now + page,
      PageUp: now - page,
      Home: 0,
      End: list.length - 1,
    }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      const next = list[Math.max(0, Math.min(list.length - 1, to))];
      if (next) pick(next);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onOpen(true);
    }
  };
  const one = commits.find((c) => c.id === picked);
  return (
    <>
      <Find />
      {status === 'reading' ? (
        <div className={css.more} style={{ height: 60, paddingLeft: 20 }}>
          <Working kind="read" label="Reading commits" />
        </div>
      ) : commits.length === 0 && status === 'ready' ? (
        filtered ? (
          <Empty
            title="No commit fits this"
            text="It looks in the words of a commit, who made it and its number."
          >
            <Button onClick={() => setFilter({ text: undefined, path: undefined, of: undefined })}>
              Show every commit
            </Button>
          </Empty>
        ) : (
          <Empty title="No commit yet" text="The first one starts the line." />
        )
      ) : (
        <RightClickMenu items={() => (one ? commitMenu(git, one) : [])}>
          <div
            ref={scroller}
            className={css.scroller}
            role="listbox"
            tabIndex={0}
            aria-label="Commits, newest first"
            aria-activedescendant={at >= 0 ? `commit-${picked}` : undefined}
            onKeyDown={onKeyDown}
            style={{ '--gutter': `${gutter}px` } as CSSProperties}
          >
            <div className={css.page} style={{ height: virtual.getTotalSize() }}>
              {items.map((item) => {
                const row = rows[item.index];
                if (!row) return null;
                return (
                  <div
                    key={item.key}
                    className={css.place}
                    style={{
                      height: row.height,
                      transform: `translateY(${item.start}px)`,
                    }}
                  >
                    <RowView
                      row={row}
                      narrow={narrow}
                      picked={row.key === picked}
                      head={git.head}
                      branch={git.branch}
                      server={git.remotes.length > 0}
                      onPick={(id) => {
                        pick(id);
                        onOpen(false);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </RightClickMenu>
      )}
    </>
  );
}

function Find() {
  const filter = useGitView((s) => s.filter);
  const [text, setText] = useState(filter.text ?? '');
  useEffect(() => setText(filter.text ?? ''), [filter.text]);
  useEffect(() => {
    if (text.trim() === (useGitView.getState().filter.text ?? '')) return;
    const timer = setTimeout(() => setFilter({ text: text.trim() || undefined }), 220);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div className={css.find}>
      <div className={css.search}>
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          type="text"
          value={text}
          placeholder="Search commits"
          aria-label="Search commits"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
        />
        {text && (
          <IconButton
            icon={X}
            size="s"
            label="Clear the search"
            onClick={() => {
              setText('');
              setFilter({ text: undefined });
            }}
          />
        )}
      </div>
      {(filter.path || filter.of) && (
        <div className={css.chips}>
          {filter.path && (
            <span className={css.chip}>
              changed <b title={filter.path}>{baseName(filter.path)}</b>
              <IconButton
                icon={X}
                size="s"
                label="Commits to every file"
                onClick={() => setFilter({ path: undefined })}
              />
            </span>
          )}
          {filter.of && (
            <span className={css.chip}>
              on <b>{filter.of}</b>
              <IconButton
                icon={X}
                size="s"
                label="Commits of every branch"
                onClick={() => setFilter({ of: undefined })}
              />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const RowView = memo(function RowView({
  row,
  narrow,
  picked,
  head,
  branch,
  server,
  onPick,
}: {
  row: LogRow;
  narrow: boolean;
  picked: boolean;
  head: string | null;
  branch: string | null;
  /** Without one there's nothing to say about who has a commit. */
  server: boolean;
  onPick: (id: string) => void;
}) {
  if (row.type === 'more') {
    return (
      <div className={css.more}>
        <Working kind="read" label="Reading older commits" />
      </div>
    );
  }
  if (row.type === 'day') {
    return (
      <div className={css.day} aria-hidden="true">
        <Wires height={row.height} past={row.past} narrow={narrow} />
        {sayDay(row.at)}
      </div>
    );
  }
  const { commit, drawn, height } = row;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list itself takes the keys
    <div
      id={`commit-${commit.id}`}
      className={css.commit}
      role="option"
      tabIndex={-1}
      aria-selected={picked}
      aria-label={spoken(commit, head, server)}
      data-merge={commit.parents.length > 1}
      onClick={() => onPick(commit.id)}
      onContextMenu={() => useGitView.setState({ commit: commit.id, commitPath: null, symbol: null })}
    >
      <Wires
        narrow={narrow}
        height={height}
        past={drawn.past}
        drawn={drawn}
        node={commit}
        here={commit.id === head}
        server={server}
      />
      <p className={css.title}>
        <span>{commit.title}</span>
        <NamesHere commit={commit} branch={branch} most={2} />
      </p>
      <p className={css.meta}>
        <span>{commit.author}</span>
        <time dateTime={commit.at}>
          {dateFormat({ hour: 'numeric', minute: '2-digit' }).format(new Date(commit.at))}
        </time>
      </p>
    </div>
  );
});
const sayDay = (at: string) => {
  const day = new Date(at);
  const today = new Date();
  const before = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return 'Today';
  if (day.toDateString() === before.toDateString()) return 'Yesterday';
  return dateFormat({
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  }).format(day);
};
function spoken(commit: GitCommit, head: string | null, server: boolean): string {
  return [
    commit.title,
    `by ${commit.author}`,
    sayWhen(commit.at),
    commit.id === head && "you're here",
    commit.parents.length > 1 && 'a merge',
    commit.branches.length > 0 && `branch ${commit.branches.join(' and ')}`,
    commit.tags.length > 0 && `tag ${commit.tags.join(' and ')}`,
    server && !commit.shared && 'not on the server',
  ]
    .filter(Boolean)
    .join(', ');
}

/** The branches and tags that end at a commit. The one you're on comes first. */
export function NamesHere({
  commit,
  branch,
  most,
}: {
  commit: GitCommit;
  branch: string | null;
  most: number;
}) {
  const mine = commit.branches.filter((name) => name === branch);
  // `origin/main` beside `main` says nothing that the hollow marks don't.
  const others = commit.branches.filter(
    (name) => name !== branch && !commit.branches.some((other) => name.endsWith(`/${other}`)),
  );
  const names = [
    ...mine.map((name) => ({ name, kind: 'mine' as const })),
    ...commit.tags.map((name) => ({ name, kind: 'tag' as const })),
    ...others.map((name) => ({ name, kind: 'branch' as const })),
  ];
  const rest = names.slice(most);
  return (
    <>
      {names.slice(0, most).map(({ name, kind }) => (
        <span key={`${kind}:${name}`} className={css.name} data-kind={kind} title={name}>
          {kind === 'tag' ? (
            <Tag size={10} weight="fill" aria-label="Tag" />
          ) : (
            <Glyph size={10} aria-hidden="true" />
          )}
          <span>{name}</span>
        </span>
      ))}
      {rest.length > 0 && (
        <span className={css.name} title={rest.map((r) => r.name).join(', ')}>
          +{rest.length}
        </span>
      )}
    </>
  );
}

const ROUND = 7;
/** From a wire above to a commit, or from a commit to a wire below, with one round corner. */
const turn = (from: number, to: number, y: number, side: 'above' | 'below', height: number) => {
  const step = Math.sign(from - to) * ROUND;
  return side === 'above'
    ? `M${from} 0 V${y - ROUND} Q${from} ${y} ${from - step} ${y} H${to}`
    : `M${to} ${y} H${from - step} Q${from} ${y} ${from} ${y + ROUND} V${height}`;
};
function Wires({
  narrow,
  height,
  past,
  drawn,
  node,
  here = false,
  server = false,
}: {
  narrow: boolean;
  height: number;
  past: Wire[];
  drawn?: Drawn;
  node?: GitCommit;
  here?: boolean;
  server?: boolean;
}) {
  const x = (lane: number) => laneAt(lane, narrow);
  const at = drawn ? x(drawn.lane) : 0;
  const width = x(MOST_LANES);
  // The strong line goes on top of the ones it crosses.
  const paths = [
    ...past.map((w) => ({ key: `p${w.lane}`, own: w.own, d: `M${x(w.lane)} 0 V${height}` })),
    ...(drawn?.into ?? []).map((w) => ({
      key: `i${w.lane}`,
      own: w.own,
      d: x(w.lane) === at ? `M${at} 0 V${NODE}` : turn(x(w.lane), at, NODE, 'above', height),
    })),
    ...(drawn?.out ?? []).map((w) => ({
      key: `o${w.lane}`,
      own: w.own,
      d: x(w.lane) === at ? `M${at} ${NODE} V${height}` : turn(x(w.lane), at, NODE, 'below', height),
    })),
  ].sort((a, b) => Number(a.own) - Number(b.own));
  return (
    <svg className={css.wires} width={width} height={height} aria-hidden="true">
      {paths.map(({ key, own, d }) => (
        <path key={key} d={d} data-own={own} />
      ))}
      {node && drawn && (
        <>
          <circle
            cx={at}
            cy={NODE}
            r={node.parents.length > 1 ? 4 : 5.5}
            data-own={drawn.own}
            data-shared={node.shared || !server}
          />
          {here && <circle className={css.here} cx={at} cy={NODE} r="9" />}
        </>
      )}
    </svg>
  );
}

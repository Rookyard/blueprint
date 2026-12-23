/** The file organizer in the sidebar. */
import {
  ArrowsInLineVertical,
  CaretDown,
  ClockCounterClockwise,
  DotsThree,
  Eye,
  FilePlus,
  FolderPlus,
  MagnifyingGlass,
  Shapes,
  TreeStructure,
  X,
} from '@phosphor-icons/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useGraph } from '../../state/graph';
import { changeSettings, useSettings } from '../../state/settings';
import { IconButton, Menu, type MenuItem, RightClickMenu, toastError } from '../../ui';
import { useKeysOf, withCtrl } from '../../workspace/keys';
import { useWorkspace } from '../../workspace/store';
import { askAgent } from '../chat/public';
import { finishNaming } from './actions';
import { useDragging } from './dragging';
import css from './Files.module.css';
import { onTreeKey } from './keyboard';
import { useMarks, useNow } from './marks';
import { menuFor } from './menu';
import { openRow } from './open';
import { FileRow, rowId } from './Row';
import { type Arrange, areaRows, findRows, placesOf, type Row, recentRows, treeRows } from './rows';
import {
  arrangeBy,
  collapseAll,
  find,
  keepTree,
  lookAgain,
  placeForNew,
  selectOnly,
  selectTo,
  startNew,
  stopFinding,
  toggleSelected,
  useTree,
} from './tree';

const ARRANGEMENTS: Array<{ value: Arrange; label: string; icon: typeof TreeStructure }> = [
  { value: 'folders', label: 'Folders', icon: TreeStructure },
  { value: 'areas', label: 'By what they are', icon: Shapes },
  { value: 'recent', label: 'Recently changed', icon: ClockCounterClockwise },
];
const ROW = 26;

function useRows(now: number, marks: ReturnType<typeof useMarks>): Row[] {
  const { arrange, folders, open, closedGroups, files, naming, finding, exception } = useTree();
  const showIgnored = useSettings((s) => s.files.showIgnored);
  const areas = useGraph((s) => s.graph.areas);
  const { changes } = marks;
  return useMemo(() => {
    if (finding !== null && finding.trim() !== '') return findRows(finding, files ?? []);
    if (arrange === 'areas') return areaRows(areas, files ?? [], closedGroups);
    if (arrange === 'recent') {
      return recentRows(changes, files && new Set(files), closedGroups, new Date(now));
    }
    return treeRows({ folders, open, showIgnored, exception, naming });
  }, [
    arrange,
    folders,
    open,
    closedGroups,
    files,
    naming,
    finding,
    exception,
    showIgnored,
    areas,
    changes,
    now,
  ]);
}

export function Organizer() {
  useEffect(keepTree, []);
  const now = useNow();
  const marks = useMarks(now);
  const rows = useRows(now, marks);
  const { arrange, selected, focus, held, naming, finding, shown, asked, problem } = useTree();
  const current = useWorkspace((s) => {
    const active = s.panes.find((p) => p.id === s.activePane)?.active;
    const tab = active ? s.tabs[active] : undefined;
    return tab?.type === 'editor' ? (tab.params as { path: string }).path : null;
  });

  const scroller = useRef<HTMLDivElement>(null);
  const index = useMemo(() => new Map(rows.map((row, i) => [row.key, i])), [rows]);
  const places = useMemo(() => placesOf(rows), [rows]);
  const focused = focus === null ? -1 : (index.get(focus) ?? -1);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
    getItemKey: (i) => rows[i]?.key ?? i,
    // The row with the keyboard stays, even when it's scrolled away, so focus is never lost.
    rangeExtractor: (range) => {
      const seen = defaultRangeExtractor(range);
      return focused === -1 || seen.includes(focused) ? seen : [...seen, focused].sort((a, b) => a - b);
    },
  });

  const isFinding = finding !== null && finding.trim() !== '';
  const best = rows[0]?.key;
  useEffect(() => {
    if (isFinding && focus === null && best !== undefined) selectOnly(best);
  }, [isFinding, focus, best]);

  // Arrow keys move the focus, and the list follows.
  const keyboard = useRef(false);
  const pressed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (focused === -1 || !keyboard.current) return;
    virtual.scrollToIndex(focused);
    const tree = scroller.current;
    if (tree?.contains(document.activeElement)) focusRow(focus);
  }, [focus, focused, virtual]);
  const answered = useRef(0);
  useEffect(() => {
    if (asked === answered.current) return;
    if (focused === -1) scroller.current?.focus({ preventScroll: true });
    else {
      answered.current = asked;
      focusRow(focus);
    }
  }, [asked, focus, focused]);

  const shownAt = shown ? (index.get(shown.path) ?? -1) : -1;
  const lastShown = useRef<typeof shown>(null);
  useEffect(() => {
    if (!shown || shownAt === -1 || lastShown.current === shown) return;
    lastShown.current = shown;
    virtual.scrollToIndex(shownAt, { align: 'center' });
  }, [shown, shownAt, virtual]);
  const namingAt = naming ? (index.get(naming.kind === 'rename' ? naming.path : 'naming') ?? -1) : -1;
  useEffect(() => {
    if (namingAt !== -1) virtual.scrollToIndex(namingAt);
  }, [namingAt, virtual]);

  const [menu, setMenu] = useState<MenuItem[]>([]);
  const dragging = useDragging(rows, scroller);
  const keyOf = (target: EventTarget) => (target as Element).closest<HTMLElement>('[data-row]')?.dataset.key;
  const rowOf = (target: EventTarget) => {
    const key = keyOf(target);
    const at = key === undefined ? undefined : index.get(key);
    return at === undefined ? undefined : rows[at];
  };
  const picked = () => rows.filter((row) => selected.has(row.key) && row.kind !== 'group');

  const onKeyDown = (event: KeyboardEvent) => {
    keyboard.current = true;
    onTreeKey(event, { rows, focused, page: Math.floor((scroller.current?.clientHeight ?? 0) / ROW) - 1 });
  };
  const tabStop = focused === -1 ? 0 : focused;

  /**
   * The first click opens a tab, and the list of tabs above this one grows, so the second click of two falls
   * on the row next to it. It's still meant for the first.
   */
  const rowPressed = (event: MouseEvent): Row | undefined => {
    if (event.detail < 2) pressed.current = rowOf(event.target)?.key ?? null;
    return rows.find((row) => row.key === pressed.current);
  };
  return (
    <section className={css.files} aria-label="Files" data-finding={isFinding}>
      <Head rows={rows} onKeyDown={onKeyDown} />
      {problem ? (
        <div className={css.quiet} role="alert">
          <strong>{problem.message}</strong>
          {problem.hint && <p>{problem.hint}</p>}
          <FrameButton label="Look again" onClick={() => void lookAgain()} />
        </div>
      ) : (
        <RightClickMenu items={menu}>
          <div
            ref={scroller}
            role="tree"
            aria-label={ARRANGEMENTS.find((a) => a.value === arrange)?.label}
            aria-multiselectable="true"
            tabIndex={rows.length === 0 ? 0 : -1}
            className={css.scroll}
            onKeyDown={onKeyDown}
            onFocus={(event) => {
              const row = rowOf(event.target);
              if (row && row.key !== focus) useTree.setState({ focus: row.key, anchor: row.key });
            }}
            onPointerDown={() => {
              keyboard.current = false;
            }}
            onClick={(event) => {
              const row = rowPressed(event);
              if (!row || row.kind === 'naming') {
                if (!row && !naming) selectOnly(null);
                return;
              }
              if (event.shiftKey) {
                selectTo(
                  row.key,
                  rows.map((r) => r.key),
                );
              } else if (withCtrl(event)) toggleSelected(row.key);
              else {
                selectOnly(row.key);
                if (event.detail < 2) openRow(row, 'glance');
              }
            }}
            onDoubleClick={(event) => {
              const row = rowPressed(event);
              if (row?.kind === 'file' && !event.shiftKey && !withCtrl(event)) openRow(row, 'stay');
            }}
            // Windows starts scrolling with the middle button, and then there's no click.
            onMouseDown={(event) => event.button === 1 && event.preventDefault()}
            onAuxClick={(event) => {
              const row = rowOf(event.target);
              if (event.button === 1 && row?.kind === 'file') openRow(row, 'stay');
            }}
            onContextMenuCapture={(event) => {
              const row = rowOf(event.target);
              if (row && !selected.has(row.key)) selectOnly(row.key);
              const chosen = row && selected.has(row.key) ? picked() : row ? [row] : [];
              setMenu(menuFor(chosen, { arrange, isFinding, all: rows }));
            }}
            {...dragging.handlers}
          >
            <div className={css.sizer} style={{ height: virtual.getTotalSize() }}>
              {virtual.getVirtualItems().map((item) => {
                const row = rows[item.index];
                if (!row) return null;
                return (
                  <FileRow
                    key={item.key}
                    row={row}
                    top={item.start}
                    place={places[item.index]}
                    tabStop={item.index === tabStop}
                    selected={selected.has(row.key)}
                    current={row.path === current && row.kind === 'file'}
                    hasCurrent={Boolean(
                      row.kind === 'folder' && !row.open && current?.startsWith(`${row.path}/`),
                    )}
                    cut={Boolean(held?.cut && held.paths.includes(row.path))}
                    shown={shownAt === item.index}
                    drop={dragging.over(row)}
                    marks={marks}
                    now={now}
                    naming={
                      naming &&
                      (row.kind === 'naming' || (naming.kind === 'rename' && naming.path === row.key))
                        ? naming
                        : null
                    }
                    onName={(name) => naming && void finishNaming(naming, name)}
                  />
                );
              })}
            </div>
            <Nothing rows={rows.length} />
          </div>
        </RightClickMenu>
      )}
      {dragging.hint && (
        <p className={css.dropHint} role="status">
          {dragging.hint}
        </p>
      )}
    </section>
  );
}

function Head({ rows, onKeyDown }: { rows: Row[]; onKeyDown: (event: KeyboardEvent) => void }) {
  const newKeys = useKeysOf('files.new-file');
  const arrange = useTree((s) => s.arrange);
  const finding = useTree((s) => s.finding);
  const focus = useTree((s) => s.focus);
  const { showIgnored } = useSettings((s) => s.files);
  const field = useRef<HTMLInputElement>(null);
  const isOpen = finding !== null;
  useEffect(() => {
    if (!isOpen || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(field.current.value.length, field.current.value.length);
  }, [isOpen]);
  const now = ARRANGEMENTS.find((a) => a.value === arrange) ?? ARRANGEMENTS[0]!;

  if (isOpen) {
    const count = finding.trim() === '' ? '' : `${rows.length}`;
    return (
      <header className={css.head}>
        <label className={css.find}>
          <MagnifyingGlass size={14} aria-hidden="true" />
          <span className="visually-hidden">Find a file by name</span>
          <input
            ref={field}
            value={finding}
            placeholder="Find a file"
            spellCheck={false}
            autoComplete="off"
            aria-activedescendant={focus && finding.trim() !== '' ? rowId(focus) : undefined}
            onChange={(event) => find(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <output aria-label="Files found">{count}</output>
        </label>
        <IconButton icon={X} label="Back to all files" keys="Esc" size="s" onFrame onClick={stopFinding} />
      </header>
    );
  }
  const groups = rows.filter((row) => row.kind === 'group').map((row) => row.key);
  const canCollapse = rows.some((row) => row.open);
  const collapse = () => collapseAll(groups);
  const toggleIgnored = () => void changeSettings({ files: { showIgnored: !showIgnored } }).catch(toastError);
  return (
    <header className={css.head}>
      <Menu
        items={ARRANGEMENTS.map(({ value, label, icon }) => ({
          label,
          icon,
          checked: value === arrange,
          run: () => arrangeBy(value),
        }))}
      >
        <button type="button" className={css.arrange} aria-label={`Files, arranged: ${now.label}`}>
          <span>{now.label}</span>
          <CaretDown size={10} weight="bold" aria-hidden="true" />
        </button>
      </Menu>
      <div className={css.tools}>
        <IconButton icon={MagnifyingGlass} label="Find a file" size="s" onFrame onClick={() => find('')} />
        <IconButton
          icon={FilePlus}
          label="New file"
          keys={newKeys}
          size="s"
          onFrame
          onClick={() => void startNew('new-file', placeForNew())}
        />
        <IconButton
          icon={FolderPlus}
          label="New folder"
          size="s"
          onFrame
          onClick={() => void startNew('new-folder', placeForNew())}
        />
        <Menu
          align="end"
          items={[
            {
              label: arrange === 'folders' ? 'Close all folders' : 'Close all groups',
              icon: ArrowsInLineVertical,
              disabled: !canCollapse,
              run: collapse,
            },
            { label: 'Show ignored files', icon: Eye, checked: showIgnored, run: toggleIgnored },
          ]}
        >
          <button type="button" className={css.more} aria-label="More for files">
            <DotsThree size={16} weight="bold" aria-hidden="true" />
          </button>
        </Menu>
      </div>
    </header>
  );
}

/** Nothing to show always has a reason. Say which. */
function Nothing({ rows }: { rows: number }) {
  const { arrange, finding, folders, files } = useTree();
  if (rows > 0) return null;
  if (finding !== null && finding.trim() !== '') {
    return files && <p className={css.quiet}>No file is called anything like that.</p>;
  }
  if (arrange === 'recent') {
    return (
      <p className={css.quiet}>
        Nothing has changed yet. When you or an agent change a file, it shows up here first.
      </p>
    );
  }
  if (arrange === 'folders' ? !folders[''] : !files) return null;
  return (
    <div className={css.quiet}>
      <strong>This folder is empty.</strong>
      <p>Make the first file, or ask an agent to start something.</p>
      <FrameButton label="New file" onClick={() => void startNew('new-file', '')} />
      <FrameButton label="Ask an agent" onClick={() => askAgent()} />
    </div>
  );
}
const focusRow = (key: string | null) =>
  key !== null && document.getElementById(rowId(key))?.focus({ preventScroll: true });
const FrameButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className={css.frameButton} onClick={onClick}>
    {label}
  </button>
);

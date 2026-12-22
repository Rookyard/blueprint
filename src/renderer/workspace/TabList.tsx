/** The tab manager: every open tab as a row, grouped by side when there are two. */
import { X } from '@phosphor-icons/react';
import { type KeyboardEvent, type LiHTMLAttributes, memo, useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { system } from '../../shared';
import { api } from '../api';
import { closeTabsSafely } from '../app/closing';
import { showInFiles } from '../features/files/public';
import { About } from '../features/notes/public';
import { useAgents } from '../state/agents';
import { useProject } from '../state/project';
import { cx, type MenuItem, RightClickMenu, Tooltip, toast, toastError } from '../ui';
import { moveToOtherSide } from './commands';
import { useDrag, useTabDrag } from './drag';
import { isDelete, keysNow } from './keys';
import { hintsFor, titleOf } from './names';
import { openView, patchTab, pathOfTab, reopenTab, showTab, type Tab, useWorkspace } from './store';
import { TabIcon } from './TabIcon';
import css from './TabList.module.css';

export function TabList() {
  const { tabs, panes, activePane } = useWorkspace(
    useShallow((s) => ({ tabs: s.tabs, panes: s.panes, activePane: s.activePane })),
  );
  const list = useRef<HTMLDivElement>(null);
  const front = panes.find((p) => p.id === activePane)?.active ?? null;
  const hints = useMemo(() => hintsFor(Object.values(tabs)), [tabs]);
  const two = panes.length > 1;

  useEffect(() => {
    if (!front) return;
    list.current?.querySelector(`[data-tab="${CSS.escape(front)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [front]);

  const onKeyDown = (e: KeyboardEvent) => {
    const row = (e.target as Element).closest<HTMLElement>('[data-tab]');
    if (!row || e.ctrlKey || e.altKey || e.metaKey) return;
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('[data-tab] > [data-main]') ?? [])];
    const at = buttons.findIndex((b) => row.contains(b));
    const to = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      Home: 0,
      End: buttons.length - 1,
    }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus();
    } else if (isDelete(e)) {
      e.preventDefault();
      const next = buttons[at + 1]?.parentElement?.dataset.tab ?? buttons[at - 1]?.parentElement?.dataset.tab;
      void closeTabsSafely([row.dataset.tab ?? '']).then(() =>
        requestAnimationFrame(() =>
          list.current?.querySelector<HTMLElement>(`[data-tab="${next}"] > [data-main]`)?.focus(),
        ),
      );
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside
    <div ref={list} className={css.list} data-tab-list onKeyDown={onKeyDown}>
      {panes.map((pane, side) => (
        <section
          key={pane.id}
          aria-label={two ? `Tabs on the ${side === 0 ? 'left' : 'right'}` : 'Open tabs'}
        >
          {two && (
            <p className={css.side} data-front={pane.id === activePane}>
              {side === 0 ? 'Left' : 'Right'}
            </p>
          )}
          <ul>
            {pane.tabs.map((id) => {
              const tab = tabs[id];
              return (
                tab && (
                  <TabRow
                    key={id}
                    tab={tab}
                    paneId={pane.id}
                    hint={hints.get(id)}
                    shown={pane.active === id}
                    front={front === id}
                  />
                )
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

interface RowProps {
  tab: Tab;
  paneId: string;
  hint: string | undefined;
  /** In front on its side. */
  shown: boolean;
  /** In front on the side that has the keyboard. */
  front: boolean;
}
const TabRow = memo(function TabRow(props: RowProps) {
  const path = pathOfTab(props.tab);
  const { symbolId } = (props.tab.params ?? {}) as { symbolId?: unknown };
  const target = path
    ? { path }
    : props.tab.type === 'parts' && typeof symbolId === 'string'
      ? symbolId.includes('#')
        ? { symbolId }
        : { path: symbolId }
      : null;
  // The card about a file stands beside the whole row, so it never covers the close button.
  return target ? (
    <About target={target} side="right">
      <Row {...props} />
    </About>
  ) : (
    <Row {...props} />
  );
});

/** Passes on what it's given to the list item: `About` listens through these. */
function Row({ tab, paneId, hint, shown, front, ...rest }: RowProps & LiHTMLAttributes<HTMLLIElement>) {
  const { id } = tab;
  const title = titleOf(tab);
  const path = pathOfTab(tab);
  const dragged = useDrag((s) => s.id === id);
  const { onPointerDown, wasDrag } = useTabDrag(id);
  const close = () => void closeTabsSafely([id]);
  return (
    <RightClickMenu items={() => menuFor(tab, paneId)}>
      <li
        {...rest}
        className={cx(css.tab, dragged && css.dragged)}
        data-tab={id}
        data-pane={paneId}
        data-front={front}
        data-shown={shown}
        data-preview={tab.preview}
        data-dirty={tab.dirty}
        onPointerDown={(e) => {
          rest.onPointerDown?.(e);
          onPointerDown(e);
        }}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onAuxClick={(e) => e.button === 1 && close()}
      >
        <button
          type="button"
          data-main
          className={css.main}
          aria-current={front ? 'page' : undefined}
          tabIndex={front ? 0 : -1}
          onClick={() => !wasDrag() && showTab(id)}
          onDoubleClick={() => patchTab(id, { preview: false })}
        >
          <TabIcon tab={tab} />
          <span className={css.title}>{title}</span>
          {hint && <span className={css.hint}>{hint}</span>}
          {tab.dirty && <span className="visually-hidden">, not saved</span>}
        </button>
        {path && <EditedBy path={path} />}
        <Tooltip
          text={tab.dirty ? 'Not saved yet. Close tab' : 'Close tab'}
          keys={front ? keysNow('tab.close') : undefined}
        >
          <button
            type="button"
            className={css.close}
            data-no-drag
            tabIndex={-1}
            aria-label={`Close ${title}`}
            onClick={close}
          >
            <X size={12} aria-hidden="true" />
            <span className={css.unsaved} />
          </button>
        </Tooltip>
      </li>
    </RightClickMenu>
  );
}

/** A square in the color of each agent that's changing this file right now. */
function EditedBy({ path }: { path: string }) {
  const agents = useAgents(
    useShallow((s) => {
      const busy = Object.values(s.focus)
        .filter((f) => f.path === path && ['edit', 'delete', 'move'].includes(f.doing))
        .map((f) => f.agentId);
      return s.connected.filter((a) => busy.includes(a.id));
    }),
  );
  if (agents.length === 0) return null;
  const names = agents.map((a) => a.name).join(' and ');
  return (
    <span
      className={css.agents}
      role="img"
      aria-label={`${names} ${agents.length > 1 ? 'are' : 'is'} editing this`}
    >
      {agents.slice(0, 3).map((a) => (
        <i key={a.id} style={{ background: `var(--agent-${a.color})` }} />
      ))}
    </span>
  );
}

function menuFor(tab: Tab, paneId: string): MenuItem[] {
  const { panes, closed } = useWorkspace.getState();
  const pane = panes.find((p) => p.id === paneId);
  const others = pane?.tabs.filter((id) => id !== tab.id) ?? [];
  const below = pane?.tabs.slice(pane.tabs.indexOf(tab.id) + 1) ?? [];
  const path = pathOfTab(tab);
  const inWindows = path !== null && useProject.getState().app.platform !== 'web';
  const items: Array<MenuItem | false> = [
    { label: 'Close', keys: keysNow('tab.close'), run: () => void closeTabsSafely([tab.id]) },
    others.length > 0 && { label: 'Close others', run: () => void closeTabsSafely(others) },
    below.length > 0 && { label: 'Close the ones below', run: () => void closeTabsSafely(below) },
    closed.length > 0 && {
      label: 'Open last closed tab again',
      keys: keysNow('tab.reopen'),
      run: () => void reopenTab(),
    },
    'divider',
    tab.preview && { label: 'Keep open', run: () => patchTab(tab.id, { preview: false }) },
    {
      label: 'Open side by side',
      keys: keysNow('side.split'),
      run: () => {
        showTab(tab.id);
        openView(tab.type, tab.params, { beside: true });
      },
    },
    (panes.length > 1 || others.length > 0) && {
      label: 'Move to the other side',
      run: () => moveToOtherSide(tab.id),
    },
    path !== null && 'divider',
    path !== null && { label: 'Show in the file list', run: () => showInFiles(path) },
    inWindows && {
      label: system.showInFolders,
      run: () => void api.app.revealInFolder(path).catch(toastError),
    },
    path !== null && {
      label: 'Copy path',
      run: () =>
        void navigator.clipboard.writeText(path).then(
          () => toast('Copied the path.'),
          () => toast("The path couldn't be copied.", { tone: 'problem' }),
        ),
    },
  ];
  return items.filter((item) => item !== false);
}

/** What follows the pointer while a tab is dragged, and the line where it would land. */
export function DragGhost() {
  const { id, x, y, drop } = useDrag();
  const tab = useWorkspace((s) => (id ? s.tabs[id] : undefined));
  if (!id || !tab) return null;
  // The pointer is in screen pixels, this layer is drawn before the interface scale.
  const scale = document.body.currentCSSZoom || 1;
  return (
    <div className={css.dragLayer} aria-hidden="true">
      {drop?.kind === 'list' && (
        <div
          className={css.gap}
          style={{
            translate: `${drop.line.x / scale}px ${drop.line.y / scale - 1}px`,
            width: drop.line.width / scale - 8,
          }}
        />
      )}
      <div className={css.ghost} style={{ translate: `${x / scale + 10}px ${y / scale + 8}px` }}>
        <TabIcon tab={tab} />
        {titleOf(tab)}
      </div>
    </div>
  );
}

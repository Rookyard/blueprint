import { ArrowDown, ArrowUp, CaretDown, DotsThree, MagnifyingGlass, Plus, X } from '@phosphor-icons/react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { TerminalInfo } from '../../../shared';
import { isMac } from '../../../shared';
import { api } from '../../api';
import { changeSettings, useSettings } from '../../state/settings';
import { useTheme } from '../../styles/ThemeProvider';
import {
  Button,
  Empty,
  IconButton,
  Menu,
  type MenuItem,
  RightClickMenu,
  Tooltip,
  toastError,
} from '../../ui';
import { isDelete, useKeysOf } from '../../workspace/keys';
import { terminalTheme } from './colors';
import css from './Terminal.module.css';
import {
  activeScreen,
  closeOthers,
  closeTerminal,
  giveFocus,
  haveOne,
  nameOf,
  newTerminal,
  renameTerminal,
  screenOf,
  setFinding,
  setLook,
  showOne,
  takeFocus,
  useTerminals,
} from './terminals';

export function TerminalPanel({ visible }: { visible: boolean }) {
  const { theme } = useTheme();
  const fontSize = useSettings((s) => s.terminal.fontSize);
  const scale = usePageZoom();
  const active = useTerminals((s) => s.active);
  const finding = useTerminals((s) => s.finding);
  const problem = useTerminals((s) => s.problem);
  const empty = useTerminals((s) => s.list.length === 0);

  // The terminal undoes a zoomed page and grows its letters instead, so clicks land on the right cell.
  useEffect(
    () => setLook({ theme: terminalTheme(theme), fontSize: fontSize * scale }),
    [theme, fontSize, scale],
  );
  useEffect(() => {
    if (!visible) return;
    // Opened with the button in the title bar: the next thing they do is type.
    if (document.activeElement?.closest('header')) takeFocus();
    void haveOne().catch(toastError);
  }, [visible]);

  return (
    <div className={css.panel}>
      <Bar />
      {finding && !empty && <Find />}
      {active && visible ? (
        <ScreenHost key={active} id={active} scale={scale} />
      ) : (
        empty &&
        problem && (
          <div className={css.problem} role="alert">
            <Empty title={problem.message} text={problem.hint}>
              {problem.code !== 'preview' && (
                <Button onClick={() => void newTerminal().then(takeFocus)}>Try again</Button>
              )}
            </Empty>
          </div>
        )
      )}
      <LinkHint />
    </div>
  );
}

/** Control is the shell's on a Mac, so there Command doesn't need Shift with it. */
const FIND_KEYS = isMac ? 'Ctrl+F' : 'Ctrl+Shift+F';

/** How much the page itself is zoomed with CSS. A zoomed window doesn't count: it needs no help. */
function usePageZoom(): number {
  const chosen = useSettings((s) => s.appearance.uiScale);
  const [zoom, setZoom] = useState(1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new choice is what changes the zoom
  useEffect(() => {
    // The theme sets it after this runs.
    const frame = requestAnimationFrame(() => setZoom(document.documentElement.currentCSSZoom ?? 1));
    return () => cancelAnimationFrame(frame);
  }, [chosen]);
  return zoom;
}

function ScreenHost({ id, scale }: { id: string; scale: number }) {
  const host = useRef<HTMLDivElement>(null);
  const label = useTerminals((s) => {
    const info = s.list.find((t) => t.id === id);
    return info ? nameOf(info, s.running[id]) : 'Terminal';
  });
  useEffect(() => {
    const box = host.current;
    const screen = screenOf(id);
    if (!box || !screen) return;
    void screen.open(box).then(giveFocus);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Dragging the panel's edge sends one size at the end, not a hundred on the way.
    const watcher = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => screen.resize(), 60);
    });
    watcher.observe(box);
    return () => {
      clearTimeout(timer);
      watcher.disconnect();
      screen.leave();
    };
  }, [id]);
  return (
    <div
      ref={host}
      id="terminal-screen"
      role="tabpanel"
      aria-label={label}
      className={css.screen}
      style={scale === 1 ? undefined : { zoom: 1 / scale }}
    />
  );
}

function Bar() {
  const newKeys = useKeysOf('terminal.new');
  const list = useTerminals((s) => s.list);
  const active = useTerminals((s) => s.active);
  const finding = useTerminals((s) => s.finding);
  const [renaming, setRenaming] = useState<string | null>(null);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'tab') return;
    const at = list.findIndex((t) => t.id === active);
    const go = (index: number) => {
      const next = list[(index + list.length) % list.length];
      if (!next) return;
      event.preventDefault();
      showOne(next.id);
      requestAnimationFrame(() => document.getElementById(`tab-${next.id}`)?.focus());
    };
    if (event.key === 'ArrowRight') go(at + 1);
    else if (event.key === 'ArrowLeft') go(at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(list.length - 1);
    else if (event.key === 'F2') setRenaming(active);
    else if (isDelete(event) && active) {
      event.preventDefault();
      void closeTerminal(active);
    }
  };
  return (
    <div className={css.bar}>
      <div className={css.tabs}>
        <div className={css.list} role="tablist" aria-label="Terminals" onKeyDown={onKeyDown}>
          {list.map((info) =>
            renaming === info.id ? (
              <Rename key={info.id} info={info} onDone={() => setRenaming(null)} />
            ) : (
              <Tab
                key={info.id}
                info={info}
                active={info.id === active}
                alone={list.length === 1}
                onRename={() => setRenaming(info.id)}
              />
            ),
          )}
        </div>
        <span className={css.new}>
          <IconButton
            icon={Plus}
            size="s"
            label="New terminal"
            keys={newKeys}
            onClick={() => void newTerminal().then(takeFocus)}
          />
          <ShellMenu />
        </span>
      </div>
      {list.length > 0 && (
        <div className={css.tools}>
          <IconButton
            icon={MagnifyingGlass}
            size="s"
            label="Find in this terminal"
            keys={FIND_KEYS}
            pressed={finding}
            onClick={() => setFinding(!finding)}
          />
          <MoreMenu onRename={() => setRenaming(active)} />
        </div>
      )}
    </div>
  );
}

function Tab({
  info,
  active,
  alone,
  onRename,
}: {
  info: TerminalInfo;
  active: boolean;
  alone: boolean;
  onRename: () => void;
}) {
  const running = useTerminals((s) => s.running[info.id]);
  const self = useRef<HTMLButtonElement>(null);
  const name = nameOf(info, running);
  useEffect(() => {
    if (active) self.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  const menu: MenuItem[] = [
    { label: 'Rename', keys: 'F2', run: () => setTimeout(onRename) },
    'divider',
    { label: 'Close', run: () => void closeTerminal(info.id) },
    { label: 'Close the others', disabled: alone, run: () => void closeOthers(info.id) },
  ];
  return (
    <RightClickMenu items={menu}>
      <div className={css.tab} data-active={active}>
        <Tooltip text={info.cwd} side="top">
          <button
            ref={self}
            type="button"
            role="tab"
            id={`tab-${info.id}`}
            aria-selected={active}
            aria-controls="terminal-screen"
            aria-keyshortcuts={isMac ? 'Backspace F2' : 'Delete F2'}
            tabIndex={active ? 0 : -1}
            onClick={() => {
              showOne(info.id);
              takeFocus();
            }}
            onDoubleClick={onRename}
            // Windows starts scrolling with the middle button, and then there's no click.
            onMouseDown={(event) => event.button === 1 && event.preventDefault()}
            onAuxClick={(event) => event.button === 1 && void closeTerminal(info.id)}
          >
            <span>{name}</span>
            {!info.running && <small>ended</small>}
          </button>
        </Tooltip>
        {/* Only for the mouse. The keyboard has Delete and the menu, and a list of tabs may only hold tabs. */}
        <button
          type="button"
          className={css.close}
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => void closeTerminal(info.id)}
        >
          <X size={11} aria-hidden="true" />
        </button>
      </div>
    </RightClickMenu>
  );
}

function Rename({ info, onDone }: { info: TerminalInfo; onDone: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => field.current?.select(), []);
  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (save && field.current) void renameTerminal(info.id, field.current.value);
    onDone();
    takeFocus();
  };
  return (
    <input
      ref={field}
      className={css.rename}
      aria-label="New name"
      defaultValue={info.title}
      maxLength={60}
      spellCheck={false}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** Which shell to open now, and which one from now on. */
function ShellMenu() {
  const chosen = useSettings((s) => s.terminal.shell);
  const [shells, setShells] = useState<Array<{ id: string; name: string }>>([]);
  const load = () => {
    api.terminal.shells().then(setShells, () => {});
  };
  useEffect(load, []);
  if (shells.length === 0) return null;
  const usual = shells.some((s) => s.id === chosen) ? chosen : shells[0]?.id;
  const items = (): MenuItem[] => [
    { heading: 'Open now' },
    ...shells.map((s) => ({ label: s.name, run: () => void newTerminal(s.id).then(takeFocus) })),
    ...(shells.length > 1
      ? [
          'divider' as const,
          { heading: 'Start new terminals with' },
          ...shells.map((s) => ({
            label: `Always ${s.name}`,
            checked: s.id === usual,
            run: () => void changeSettings({ terminal: { shell: s.id } }).catch(toastError),
          })),
        ]
      : []),
  ];
  return (
    <Menu items={items} side="top">
      <button type="button" className={css.caret} aria-label="Choose a shell" onPointerEnter={load}>
        <CaretDown size={11} aria-hidden="true" />
      </button>
    </Menu>
  );
}

function MoreMenu({ onRename }: { onRename: () => void }) {
  const items = (): MenuItem[] => {
    const screen = activeScreen();
    const id = useTerminals.getState().active;
    return [
      {
        label: 'Copy',
        keys: 'Ctrl+C',
        disabled: !screen?.term.hasSelection(),
        run: () => screen?.copy(),
      },
      { label: 'Paste', keys: 'Ctrl+V', run: () => void screen?.pasteFromClipboard() },
      {
        label: 'Select everything',
        keys: isMac ? 'Ctrl+A' : 'Ctrl+Shift+A',
        run: () => screen?.term.selectAll(),
      },
      'divider',
      { label: 'Clear', keys: isMac ? 'Ctrl+K' : undefined, run: () => screen?.term.clear() },
      { label: 'Rename', run: () => setTimeout(onRename) },
      { label: 'Close', run: () => id && void closeTerminal(id) },
    ];
  };
  return (
    <Menu items={items} side="top" align="end">
      <button type="button" className={css.more} aria-label="More for this terminal">
        <DotsThree size={16} weight="bold" aria-hidden="true" />
      </button>
    </Menu>
  );
}

function Find() {
  const { at, count } = useTerminals((s) => s.matches);
  const active = useTerminals((s) => s.active);
  const [text, setText] = useState('');
  const [exact, setExact] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  // Looks again while typing, when the capitals rule changes, and in another terminal.
  useEffect(() => {
    if (active) activeScreen()?.find(text, 1, { caseSensitive: exact, typing: true });
  }, [text, exact, active]);
  const go = (by: 1 | -1) => activeScreen()?.find(text, by, { caseSensitive: exact });
  const close = () => {
    setFinding(false);
    activeScreen()?.focus();
  };
  return (
    <search className={css.find}>
      <input
        ref={field}
        aria-label="Find in this terminal"
        placeholder="Find"
        value={text}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') go(event.shiftKey ? -1 : 1);
          else if (event.key === 'Escape') close();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <output>{text && (count ? `${at || '…'} of ${count}` : 'Nothing')}</output>
      <Tooltip text="Match capitals" side="top">
        <button type="button" className={css.exact} aria-pressed={exact} onClick={() => setExact(!exact)}>
          Aa
        </button>
      </Tooltip>
      <IconButton
        icon={ArrowUp}
        size="s"
        label="Previous"
        keys="Shift+Enter"
        disabled={!count}
        onClick={() => go(-1)}
      />
      <IconButton
        icon={ArrowDown}
        size="s"
        label="Next"
        keys="Enter"
        disabled={!count}
        onClick={() => go(1)}
      />
      <IconButton icon={X} size="s" label="Stop finding" keys="Escape" onClick={close} />
    </search>
  );
}

/** Says what Ctrl+click does, beside the pointer. */
function LinkHint() {
  const hint = useTerminals((s) => s.hint);
  if (!hint) return null;
  const right = hint.x > innerWidth - 340;
  return (
    <div
      className={`${css.hint} xterm-hover`}
      role="tooltip"
      style={{ top: hint.y - 38, ...(right ? { right: innerWidth - hint.x } : { left: hint.x + 10 }) }}
    >
      {hint.text}
    </div>
  );
}

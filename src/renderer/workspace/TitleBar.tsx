/** The top of the window: where you are, a box to go anywhere, and the panels. */
import {
  ArrowLeft,
  ArrowRight,
  CaretDown,
  CornersIn,
  FolderOpen,
  GearSix,
  House,
  ListBullets,
  MagnifyingGlass,
  Plus,
  SidebarSimple,
} from '@phosphor-icons/react';
import { type CSSProperties, useMemo } from 'react';
import { system } from '../../shared';
import { api } from '../api';
import { goHome, switchProject } from '../app/closing';
import { Logo } from '../app/Logo';
import { BranchButton } from '../features/git/public';
import { showProjects } from '../features/home/public';
import { newProject } from '../features/new-project/public';
import { openSettings } from '../features/settings/public';
import { UpdateMark } from '../features/updates/public';
import { useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { IconButton, Keys, Menu, type MenuItem, Tooltip, toastError } from '../ui';
import { useCommandBox } from './box-state';
import { openAnotherFolder } from './commands';
import { keysNow, useKeysOf, useKeysTo } from './keys';
import { allPanels, type PanelType } from './registry';
import {
  canGoBack,
  canGoForward,
  retrace,
  toggleFocusMode,
  togglePanel,
  toggleSidebar,
  useWorkspace,
} from './store';
import css from './TitleBar.module.css';

const RECENT = 8;

export function TitleBar({ sidebarFloats, sidebarWidth }: { sidebarFloats: boolean; sidebarWidth: number }) {
  const project = useProject((s) => s.current);
  const scale = useSettings((s) => s.appearance.uiScale);
  const sidebar = useWorkspace((s) => s.sidebar);
  const focusMode = useWorkspace((s) => s.focusMode);
  const back = useWorkspace(canGoBack);
  const forward = useWorkspace(canGoForward);
  const beside = sidebar.open && !sidebarFloats && !focusMode;
  const style = { '--scale': scale, '--sidebar': `${beside ? sidebarWidth : 0}px` } as CSSProperties;
  const keys = {
    sidebar: useKeysOf('view.sidebar'),
    back: useKeysOf('go.back'),
    forward: useKeysOf('go.forward'),
    focus: useKeysOf('view.focus'),
    settings: useKeysOf('settings.open'),
  };
  const panels = useMemo(() => [...allPanels('bottom'), ...allPanels('right')], []);

  return (
    <header className={`${css.bar} on-frame`} style={style} data-part="title">
      <div className={css.left}>
        <div className={css.place}>
          <Tooltip text="Back to the home screen">
            <button
              type="button"
              className={css.home}
              onClick={() => void goHome()}
              aria-label="Back to the home screen"
            >
              <Logo size={18} />
            </button>
          </Tooltip>
          <ProjectMenu name={project?.name ?? ''} />
          <BranchButton />
          {!focusMode && (
            <IconButton
              icon={SidebarSimple}
              label={sidebar.open ? 'Hide the sidebar' : 'Show the sidebar'}
              keys={keys.sidebar}
              onFrame
              aria-expanded={sidebar.open}
              onClick={toggleSidebar}
            />
          )}
        </div>
        <div className={css.trail}>
          <IconButton
            icon={ArrowLeft}
            label="Back to where you were"
            keys={keys.back}
            onFrame
            disabled={!back}
            onClick={() => retrace(-1)}
          />
          <IconButton
            icon={ArrowRight}
            label="Forward again"
            keys={keys.forward}
            onFrame
            disabled={!forward}
            onClick={() => retrace(1)}
          />
        </div>
      </div>
      <SearchField />
      <div className={css.right}>
        {focusMode ? (
          <button type="button" className={css.leave} onClick={toggleFocusMode}>
            <CornersIn size={15} aria-hidden="true" />
            Leave focus mode
            {keys.focus && <Keys keys={keys.focus} />}
          </button>
        ) : (
          <>
            <UpdateMark />
            {panels.map((panel) => (
              <PanelButton key={panel.id} panel={panel} />
            ))}
            <IconButton
              icon={GearSix}
              label="Settings"
              keys={keys.settings}
              onFrame
              onClick={() => openSettings()}
            />
          </>
        )}
      </div>
    </header>
  );
}

function ProjectMenu({ name }: { name: string }) {
  const items = (): MenuItem[] => {
    const { app, current, recent } = useProject.getState();
    const others = recent.filter((p) => p.id !== current?.id && p.exists).slice(0, RECENT);
    return [
      ...(others.length > 0 ? [{ heading: 'Switch to' }] : []),
      ...others.map((p) => ({ label: p.name, run: () => switchProject(p.root).catch(toastError) })),
      ...(others.length > 0 ? ['divider' as const] : []),
      {
        label: 'Open another folder',
        icon: FolderOpen,
        keys: keysNow('project.open'),
        run: () => openAnotherFolder().catch(toastError),
      },
      { label: 'Make a new project', icon: Plus, run: newProject },
      { label: 'All projects', icon: ListBullets, run: showProjects },
      ...(app.platform === 'web'
        ? []
        : [{ label: system.showInFolders, run: () => api.app.revealInFolder('').catch(toastError) }]),
      'divider',
      {
        label: 'Close project and go home',
        icon: House,
        keys: keysNow('project.close'),
        run: () => void goHome(),
      },
    ];
  };
  return (
    <Menu items={items}>
      <button type="button" className={css.project} aria-label={`${name}, project menu`}>
        <span>{name}</span>
        <CaretDown size={11} weight="bold" aria-hidden="true" />
      </button>
    </Menu>
  );
}

function SearchField() {
  const open = useCommandBox((s) => s.open);
  const show = useCommandBox((s) => s.show);
  const keys = useKeysOf('go.anywhere');
  return (
    <button
      type="button"
      className={css.search}
      aria-label="Go to a file or function"
      aria-haspopup="dialog"
      aria-expanded={open}
      data-command-field
      onClick={() => show('')}
    >
      <MagnifyingGlass size={14} aria-hidden="true" />
      <span>Go to a file or function</span>
      {keys && <Keys keys={keys} />}
    </button>
  );
}

const noBadge = () => 0;
function PanelButton({ panel }: { panel: PanelType }) {
  const { side, id } = panel;
  const pressed = useWorkspace((s) => s[side].open && s[side].panel === id);
  const count = (panel.useBadge ?? noBadge)();
  const keys = useKeysTo(id);
  return (
    <span className={css.panelButton}>
      <IconButton
        icon={panel.icon}
        label={count > 0 ? `${panel.title} (${count})` : panel.title}
        keys={keys}
        onFrame
        pressed={pressed}
        data-tour={`panel-${id}`}
        onClick={() => togglePanel(side, id)}
      />
      {count > 0 && (
        <span className={css.badge} aria-hidden="true">
          {count > 9 ? '9+' : count}
        </span>
      )}
    </span>
  );
}

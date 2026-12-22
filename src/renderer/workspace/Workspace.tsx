/** The IDE around the panels. v0, owned by the `workspace` area. */
import { SidebarSimple } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { type ReactNode, useEffect } from 'react';
import { api } from '../api';
import { Logo } from '../app/Logo';
import { FileOrganizer } from '../features/files';
import { useProject } from '../state/project';
import { IconButton, Splitter } from '../ui';
import { PaneView } from './PaneView';
import { allPanels, allTiles, viewType } from './registry';
import { closeTab, openView, showTab, togglePanel, toggleSidebar, useWorkspace } from './store';
import css from './Workspace.module.css';

export function Workspace() {
  const project = useProject((s) => s.current);
  const { sidebar, right, bottom, panes } = useWorkspace();

  useEffect(() => {
    if (Object.keys(useWorkspace.getState().tabs).length === 0) openView('blueprint', { focus: null });
  }, []);

  const rightPanels = allPanels('right');
  const bottomPanels = allPanels('bottom');
  return (
    <motion.div
      className={css.window}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <header className={`${css.titleBar} on-frame`}>
        <button
          type="button"
          className={css.home}
          onClick={() => void api.projects.close()}
          aria-label="Back to the home screen"
        >
          <Logo size={18} />
        </button>
        <IconButton
          icon={SidebarSimple}
          label={sidebar.open ? 'Hide the sidebar' : 'Show the sidebar'}
          keys="Ctrl+B"
          onFrame
          onClick={toggleSidebar}
        />
        <strong>{project?.name}</strong>
        <div className={css.drag} />
        {[...bottomPanels, ...rightPanels].map((panel) => (
          <IconButton
            key={panel.id}
            icon={panel.icon}
            label={panel.title}
            onFrame
            pressed={
              panel.side === 'right'
                ? right.open && right.panel === panel.id
                : bottom.open && bottom.panel === panel.id
            }
            onClick={() => togglePanel(panel.side, panel.id)}
          />
        ))}
        <div className={css.windowButtons} />
      </header>
      <div className={css.body}>
        {sidebar.open && (
          <>
            <aside className={`${css.sidebar} on-frame`} style={{ width: sidebar.width }}>
              <Tiles />
              <OpenTabs />
              <FileOrganizer />
            </aside>
            <Splitter
              axis="x"
              label="Sidebar width"
              size={sidebar.width}
              min={200}
              max={460}
              grows="forward"
              onResize={(width) => useWorkspace.setState({ sidebar: { open: true, width } })}
            />
          </>
        )}
        <main className={css.stage}>
          <div className={css.panes}>
            {panes.map((pane) => (
              <PaneView key={pane.id} pane={pane} />
            ))}
          </div>
          {bottom.open && (
            <>
              <Splitter
                axis="y"
                label="Bottom panel height"
                size={bottom.height}
                min={120}
                max={620}
                grows="backward"
                onResize={(height) => useWorkspace.setState({ bottom: { ...bottom, height } })}
              />
              <Panel style={{ height: bottom.height }}>
                {bottomPanels.map((p) => p.id === bottom.panel && <p.component key={p.id} visible />)}
              </Panel>
            </>
          )}
        </main>
        {right.open && (
          <>
            <Splitter
              axis="x"
              label="Right panel width"
              size={right.width}
              min={280}
              max={680}
              grows="backward"
              onResize={(width) => useWorkspace.setState({ right: { ...right, width } })}
            />
            <Panel style={{ width: right.width }}>
              {rightPanels.map((p) => p.id === right.panel && <p.component key={p.id} visible />)}
            </Panel>
          </>
        )}
      </div>
    </motion.div>
  );
}

const Panel = ({ children, style }: { children: ReactNode; style: { width?: number; height?: number } }) => (
  <section className={css.panel} style={style}>
    {children}
  </section>
);

function Tiles() {
  const { tabs, panes, activePane } = useWorkspace();
  const active = panes.find((p) => p.id === activePane)?.active;
  return (
    <nav className={css.tiles} aria-label="Views">
      {allTiles().map((view) => (
        <IconButton
          key={view.type}
          icon={view.icon}
          label={view.tile?.label ?? view.type}
          size="l"
          onFrame
          pressed={Boolean(active && tabs[active]?.type === view.type)}
          onClick={() => openView(view.type, view.tile?.params)}
        />
      ))}
    </nav>
  );
}
function OpenTabs() {
  const { tabs, panes, activePane } = useWorkspace();
  const active = panes.find((p) => p.id === activePane)?.active;
  return (
    <section className={css.tabs} aria-label="Open tabs">
      {panes.flatMap((p) =>
        p.tabs.map((id) => {
          const tab = tabs[id];
          const view = tab && viewType(tab.type);
          if (!tab || !view) return null;
          return (
            <div key={id} className={css.tab} data-active={id === active} data-preview={tab.preview}>
              <button type="button" onClick={() => showTab(id)}>
                <view.icon size={15} aria-hidden="true" />
                <span>{view.title(tab.params)}</span>
              </button>
              <button type="button" className={css.close} aria-label="Close tab" onClick={() => closeTab(id)}>
                ×
              </button>
            </div>
          );
        }),
      )}
    </section>
  );
}

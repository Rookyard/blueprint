/** On the window's frame: the big views as tiles, then the open tabs, then the files. */
import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileOrganizer } from '../features/files';
import { IconButton, Splitter } from '../ui';
import { useKeysTo } from './keys';
import { allTiles, type ViewType } from './registry';
import { Safe } from './Safe';
import css from './Sidebar.module.css';
import { activeTab, openView, useWorkspace } from './store';
import { TabList } from './TabList';

export function Sidebar() {
  return (
    <>
      <Tiles />
      <OpenTabs />
      <div className={css.files} data-part="files">
        <Safe name="Files">
          <FileOrganizer />
        </Safe>
      </div>
    </>
  );
}

function Tiles() {
  const active = useWorkspace((s) => activeTab(s)?.type);
  const views = useMemo(allTiles, []);
  return (
    <nav className={css.tiles} aria-label="Views" data-part="views">
      {views.map((view) => (
        <Tile key={view.type} view={view} active={active === view.type} />
      ))}
    </nav>
  );
}
function Tile({ view, active }: { view: ViewType; active: boolean }) {
  const keys = useKeysTo(view.type);
  return (
    <IconButton
      icon={view.icon}
      label={view.tile?.label ?? view.type}
      keys={keys}
      size="l"
      onFrame
      pressed={active}
      data-tour={`view-${view.type}`}
      onClick={() => openView(view.type, view.tile?.params)}
    />
  );
}

const TABS_HEIGHT = 236;
/** The list grows with its tabs up to a height the person can change, then it scrolls. */
function OpenTabs() {
  const tabs = useWorkspace((s) => s.tabs);
  const most = useWorkspace((s) => s.sidebar.tabsHeight ?? TABS_HEIGHT);
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const count = Object.keys(tabs).length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new tab or height changes whether it's full
  useLayoutEffect(() => {
    const list = box.current?.querySelector('[data-tab-list]');
    setFull(list ? list.scrollHeight >= most : false);
  }, [count, most]);
  if (count === 0) return <div className={css.line} />;
  return (
    <>
      <div ref={box} className={css.tabs} style={{ '--most': `${most}px` } as CSSProperties} data-part="tabs">
        <TabList />
      </div>
      {full ? (
        <div className={css.grip}>
          <Splitter
            axis="y"
            label="Height of the list of open tabs"
            size={most}
            min={106}
            max={620}
            grows="forward"
            usual={TABS_HEIGHT}
            onResize={(tabsHeight) =>
              useWorkspace.setState((s) => ({ sidebar: { ...s.sidebar, tabsHeight } }))
            }
          />
        </div>
      ) : (
        <div className={css.line} />
      )}
    </>
  );
}

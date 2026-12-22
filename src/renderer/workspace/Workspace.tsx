/** The IDE around the work: the window's frame, the sidebar on it, and cards for everything else. */
import { motion, type Variants } from 'motion/react';
import { useEffect, useRef } from 'react';
import { Splitter } from '../ui';
import { Panels } from './Panels';
import { useRoom } from './room';
import { Safe } from './Safe';
import { Sidebar } from './Sidebar';
import { Stage } from './Stage';
import { Switcher } from './Switcher';
import { togglePanel, toggleSidebar, useWorkspace } from './store';
import { DragGhost } from './TabList';
import { TitleBar } from './TitleBar';
import css from './Workspace.module.css';

const OUT = [0.2, 0.8, 0.2, 1] as const;
const IN = [0.5, 0, 0.9, 0.4] as const;
/** The frame closes over the sky, then the cards come up from the ground. Under half a second. */
const frame: Variants = {
  away: { opacity: 0 },
  here: { opacity: 1, transition: { duration: 0.14, ease: 'linear' } },
  gone: { opacity: 0, transition: { duration: 0.14, delay: 0.09, ease: 'linear' } },
};
const card: Variants = {
  away: { opacity: 0, y: 26 },
  here: (order: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.26, delay: 0.06 + order * 0.035, ease: OUT },
  }),
  gone: { opacity: 0, y: 18, transition: { duration: 0.15, ease: IN } },
};

export function Workspace({ onArrived }: { onArrived?: () => void }) {
  const sidebar = useWorkspace((s) => s.sidebar);
  const right = useWorkspace((s) => s.right);
  const bottom = useWorkspace((s) => s.bottom);
  const focusMode = useWorkspace((s) => s.focusMode);
  const body = useRef<HTMLDivElement>(null);
  const { sidebarFloats, rightFloats } = useRoom(body);
  const sidebarOpen = sidebar.open && !focusMode;
  const rightOpen = right.open && !focusMode;
  const bottomOpen = bottom.open && !focusMode;

  return (
    <motion.div
      className={css.window}
      variants={frame}
      initial="away"
      animate="here"
      exit="gone"
      onAnimationComplete={(name) => name === 'here' && onArrived?.()}
    >
      <TitleBar sidebarFloats={sidebarFloats} />
      <div ref={body} className={css.body}>
        <motion.aside
          className={`${css.sidebar} on-frame`}
          style={{ width: sidebar.width }}
          variants={card}
          custom={0}
          hidden={!sidebarOpen}
          data-floats={sidebarFloats}
          aria-label="Sidebar"
        >
          <Sidebar />
        </motion.aside>
        {sidebarOpen && !sidebarFloats && (
          <Splitter
            axis="x"
            label="Sidebar width"
            size={sidebar.width}
            min={200}
            max={460}
            grows="forward"
            onResize={(width) => useWorkspace.setState((s) => ({ sidebar: { ...s.sidebar, width } }))}
          />
        )}
        <motion.main className={css.middle} variants={card} custom={1}>
          <Safe name="This part">
            <Stage />
          </Safe>
          {bottomOpen && (
            <Splitter
              axis="y"
              label="Height of the panel at the bottom"
              size={bottom.height}
              min={120}
              max={620}
              grows="backward"
              onResize={(height) => useWorkspace.setState((s) => ({ bottom: { ...s.bottom, height } }))}
            />
          )}
          <div
            className={css.bottom}
            style={{ height: bottom.height }}
            hidden={!bottomOpen}
            data-part="bottom"
          >
            <Panels side="bottom" open={bottomOpen} />
          </div>
        </motion.main>
        {rightOpen && !rightFloats && (
          <Splitter
            axis="x"
            label="Width of the panel on the right"
            size={right.width}
            min={280}
            max={680}
            grows="backward"
            onResize={(width) => useWorkspace.setState((s) => ({ right: { ...s.right, width } }))}
          />
        )}
        <motion.div
          className={css.right}
          style={{ width: right.width }}
          variants={card}
          custom={2}
          hidden={!rightOpen}
          data-floats={rightFloats}
          data-part="right"
        >
          <Panels side="right" open={rightOpen} />
        </motion.div>
        {sidebarOpen && sidebarFloats && <PutAway inside={css.sidebar} onAway={toggleSidebar} />}
        {rightOpen && rightFloats && (
          <PutAway inside={css.right} onAway={() => togglePanel('right', undefined, false)} />
        )}
      </div>
      <DragGhost />
      <Switcher />
    </motion.div>
  );
}

/** A floating panel goes away on Escape or when the person goes back to the work beside it. */
function PutAway({ inside, onAway }: { inside: string | undefined; onAway: () => void }) {
  const away = useRef(onAway);
  away.current = onAway;
  useEffect(() => {
    const press = (e: PointerEvent) => {
      const target = e.target as Element;
      // Only the work itself counts: menus and the title bar have their own business.
      if (target.closest('[data-stage]') && !target.closest(`.${CSS.escape(inside ?? '')}`)) away.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) away.current();
    };
    addEventListener('pointerdown', press);
    addEventListener('keydown', key);
    return () => {
      removeEventListener('pointerdown', press);
      removeEventListener('keydown', key);
    };
  }, [inside]);
  return null;
}

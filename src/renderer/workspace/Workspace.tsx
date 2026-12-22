/** The IDE around the work: the window's frame, the sidebar on it, and cards for everything else. */
import { motion, type Variants } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useMotion } from '../app/motion';
import { Splitter } from '../ui';
import { Panels } from './Panels';
import { useRoom } from './room';
import { Safe } from './Safe';
import { Sidebar } from './Sidebar';
import { Stage } from './Stage';
import { Switcher } from './Switcher';
import { activeTab, togglePanel, toggleSidebar, useWorkspace } from './store';
import { DragGhost } from './TabList';
import { TitleBar } from './TitleBar';
import css from './Workspace.module.css';

const OUT = [0.22, 0.9, 0.24, 1] as const;
const BOTH = [0.5, 0, 0.2, 1] as const;
/**
 * The workspace is a sheet of paper pulled up over the view from the window, and going home lets it
 * slide down again. The sky and the town stay where they are the whole time.
 */
const sheet: Variants = {
  // As `transform`, so the browser moves it by itself and a busy moment can't make it stutter.
  away: { transform: 'translateY(100%)' },
  here: {
    transform: 'translateY(0%)',
    transition: { duration: 0.36, ease: OUT },
    transitionEnd: { transform: 'none' },
  },
  gone: { transform: 'translateY(101%)', transition: { duration: 0.3, ease: BOTH } },
};
const card: Variants = {
  away: { y: 56 },
  here: (order: number) => ({
    y: 0,
    transition: { duration: 0.32, delay: 0.03 + order * 0.03, ease: OUT },
  }),
  gone: {},
};
const calmSheet: Variants = {
  away: { opacity: 0 },
  here: { opacity: 1, transition: { duration: 0.12 } },
  gone: { opacity: 0, transition: { duration: 0.1 } },
};

export function Workspace({ onArrived }: { onArrived?: () => void }) {
  const sidebar = useWorkspace((s) => s.sidebar);
  const right = useWorkspace((s) => s.right);
  const bottom = useWorkspace((s) => s.bottom);
  const focusMode = useWorkspace((s) => s.focusMode);
  const { calm } = useMotion();
  const drawn = useDrawn();
  const body = useRef<HTMLDivElement>(null);
  const { sidebarFloats, rightFloats } = useRoom(body);
  const sidebarOpen = sidebar.open && !focusMode;
  const rightOpen = right.open && !focusMode;
  const bottomOpen = bottom.open && !focusMode;

  return (
    <motion.div
      className={css.window}
      variants={calm ? calmSheet : sheet}
      initial="away"
      animate={drawn ? 'here' : 'away'}
      exit="gone"
      onAnimationComplete={(name) => name === 'here' && onArrived?.()}
    >
      <TitleBar sidebarFloats={sidebarFloats} />
      <div ref={body} className={css.body}>
        <motion.aside
          className={`${css.sidebar} on-frame`}
          style={{ width: sidebar.width }}
          variants={calm ? undefined : card}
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
        <motion.main className={css.middle} variants={calm ? undefined : card} custom={1}>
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
          variants={calm ? undefined : card}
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

/** Everything is on the page and painted once. Moving before that would skip the start. */
function useDrawn(): boolean {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setDrawn(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return drawn;
}

/**
 * A floating panel goes away on Escape, when the person goes back to the work beside it, and when
 * something they clicked in it opened there.
 */
function PutAway({ inside, onAway }: { inside: string | undefined; onAway: () => void }) {
  const away = useRef(onAway);
  away.current = onAway;
  useEffect(() => {
    let pressed = 0;
    const press = (e: PointerEvent) => {
      const target = e.target as Element;
      if (target.closest(`.${CSS.escape(inside ?? '')}`)) pressed = e.timeStamp;
      // Only the work itself counts: menus and the title bar have their own business.
      else if (target.closest('[data-stage]')) away.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) away.current();
    };
    addEventListener('pointerdown', press);
    addEventListener('keydown', key);
    const stop = useWorkspace.subscribe((s, before) => {
      const moved = activeTab(s)?.id !== activeTab(before)?.id || s.reveals !== before.reveals;
      if (moved && performance.now() - pressed < 600) away.current();
    });
    return () => {
      removeEventListener('pointerdown', press);
      removeEventListener('keydown', key);
      stop();
    };
  }, [inside]);
  return null;
}

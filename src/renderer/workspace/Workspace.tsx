/** The IDE around the work: the window's frame, the sidebar on it, and cards for everything else. */
import { motion, type Variants } from 'motion/react';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMotion } from '../app/motion';
import { AgentsAloud } from '../features/chat/public';
import { DebugStrip } from '../features/debug/public';
import { Walkthrough } from '../features/walkthrough/public';
import { Splitter } from '../ui';
import { focusSettles } from './focus';
import { Panels } from './Panels';
import { GAP, useRoom } from './room';
import { Safe } from './Safe';
import { Sidebar } from './Sidebar';
import { Stage } from './Stage';
import { Switcher } from './Switcher';
import {
  activeTab,
  BOTTOM_HEIGHT,
  RIGHT_WIDTH,
  retrace,
  SIDEBAR_WIDTH,
  togglePanel,
  toggleSidebar,
  useWorkspace,
} from './store';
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
  const { sidebarFloats, rightFloats, sidebarWidth, rightWidth } = useRoom(body);
  const sidebarOpen = sidebar.open && !focusMode;
  const rightOpen = right.open && !focusMode;
  const aside = useRef<HTMLElement>(null);
  const [peeking, peek] = usePeek(aside, !sidebarOpen);
  const bottomOpen = bottom.open && !focusMode;
  const rightSide = useRef<HTMLDivElement>(null);
  const settled = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: whenever something came, went or changed
  useLayoutEffect(() => {
    // At the start nothing was left behind yet.
    if (!settled.current) {
      settled.current = true;
      return;
    }
    const onTop = rightOpen && rightFloats ? rightSide : sidebarOpen && sidebarFloats ? aside : null;
    focusSettles(onTop?.current ?? null);
  }, [sidebarOpen, rightOpen, bottomOpen, right.panel, bottom.panel]);

  // Messages come up over the work, not over the field where someone is writing to an agent.
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    style.setProperty('--panel-on-right', `${rightOpen ? rightWidth + GAP : 0}px`);
    return () => void style.removeProperty('--panel-on-right');
  }, [rightOpen, rightWidth]);

  // The two buttons at the side of a mouse, as in a browser.
  useEffect(() => {
    const press = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      retrace(e.button === 3 ? -1 : 1);
    };
    addEventListener('mouseup', press);
    return () => removeEventListener('mouseup', press);
  }, []);

  return (
    <motion.div
      className={css.window}
      variants={calm ? calmSheet : sheet}
      initial="away"
      animate={drawn ? 'here' : 'away'}
      exit="gone"
      onAnimationComplete={(name) => name === 'here' && onArrived?.()}
    >
      <TitleBar sidebarFloats={sidebarFloats} sidebarWidth={sidebarWidth} />
      <div ref={body} className={css.body}>
        {!sidebarOpen && <div className={css.edge} onPointerEnter={peek} aria-hidden="true" />}
        <motion.aside
          ref={aside}
          className={`${css.sidebar} on-frame`}
          style={{ width: sidebarWidth }}
          variants={calm ? undefined : card}
          custom={0}
          hidden={!sidebarOpen && !peeking}
          data-floats={sidebarFloats || !sidebarOpen}
          data-peeking={peeking}
          aria-label="Sidebar"
        >
          <Sidebar />
        </motion.aside>
        {sidebarOpen && !sidebarFloats && (
          <Splitter
            axis="x"
            label="Sidebar width"
            size={sidebarWidth}
            min={200}
            max={460}
            grows="forward"
            usual={SIDEBAR_WIDTH}
            onResize={(width) => useWorkspace.setState((s) => ({ sidebar: { ...s.sidebar, width } }))}
          />
        )}
        <motion.main className={css.middle} variants={calm ? undefined : card} custom={1}>
          <Safe name="The debugger">
            <DebugStrip />
          </Safe>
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
              usual={BOTTOM_HEIGHT}
              onResize={(height) => useWorkspace.setState((s) => ({ bottom: { ...s.bottom, height } }))}
            />
          )}
          <div
            className={css.bottom}
            style={{ height: bottom.height }}
            data-usual={bottom.height === BOTTOM_HEIGHT || undefined}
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
            size={rightWidth}
            min={280}
            max={680}
            grows="backward"
            usual={RIGHT_WIDTH}
            onResize={pullRight}
          />
        )}
        <motion.div
          ref={rightSide}
          className={css.right}
          style={{ width: rightWidth }}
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
      <AgentsAloud />
      <Switcher />
      <Walkthrough />
    </motion.div>
  );
}

/**
 * With the sidebar put away, resting the pointer at the window's left edge brings it out for a look.
 * It goes back when the pointer moves off, unless a menu or a text field in it is still in use.
 */
function usePeek(aside: RefObject<HTMLElement | null>, allowed: boolean): [boolean, () => void] {
  const [peeking, setPeeking] = useState(false);
  const timer = useRef(0);
  useEffect(() => {
    if (!allowed) setPeeking(false);
    return () => clearTimeout(timer.current);
  }, [allowed]);
  useEffect(() => {
    if (!peeking) return;
    const move = (e: PointerEvent) => {
      const box = aside.current?.getBoundingClientRect();
      const inUse = aside.current?.querySelector('[data-state="open"], input:focus, textarea:focus');
      if (!box || e.clientX < box.right + 20 || inUse || e.buttons > 0) return;
      setPeeking(false);
    };
    const leave = () => setPeeking(false);
    addEventListener('pointermove', move);
    document.addEventListener('pointerleave', leave);
    return () => {
      removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
    };
  }, [peeking, aside]);
  const peek = () => {
    clearTimeout(timer.current);
    // Long enough that throwing the pointer at the edge by accident does nothing.
    timer.current = window.setTimeout(() => setPeeking(true), 140);
    addEventListener(
      'pointermove',
      (e) => {
        if (e.clientX > 12) clearTimeout(timer.current);
      },
      { once: true },
    );
  };
  return [peeking && allowed, peek];
}

/** Pulled to exactly the width it starts with still counts as chosen by hand. */
function pullRight(size: number) {
  const width = size === RIGHT_WIDTH ? size + 1 : size;
  useWorkspace.setState((s) => ({ right: { ...s.right, width } }));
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
 * A floating panel goes away on Escape, when the person goes back to the work under it, by mouse or
 * by keyboard, and when something they clicked in it or asked for with a shortcut opened there.
 */
function PutAway({ inside, onAway }: { inside: string | undefined; onAway: () => void }) {
  const away = useRef(onAway);
  away.current = onAway;
  useEffect(() => {
    let pressed = 0;
    let moving = Number.NEGATIVE_INFINITY;
    const since = performance.now();
    const focus = (e: FocusEvent) => {
      // A menu that opened this panel gives the keyboard back to the work first. That's not going back.
      if (performance.now() - since < 400) return;
      // Neither is a note or a menu that closes later and leaves the keyboard there: only a key that moves.
      if (performance.now() - moving > 600) return;
      if (e.target instanceof Element && e.target.closest('[data-stage]')) away.current();
    };
    const press = (e: PointerEvent) => {
      const target = e.target as Element;
      if (target.closest(`.${CSS.escape(inside ?? '')}`)) pressed = e.timeStamp;
      // Only the work itself counts: menus and the title bar have their own business.
      else if (target.closest('[data-stage]')) away.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) away.current();
    };
    const shortcut = (e: KeyboardEvent) => {
      const held = e.ctrlKey || e.altKey || e.metaKey;
      if (held) pressed = e.timeStamp;
      if (held || e.key === 'Tab' || e.key === 'F6') moving = e.timeStamp;
    };
    addEventListener('pointerdown', press);
    addEventListener('keydown', key);
    addEventListener('keydown', shortcut, { capture: true });
    addEventListener('focusin', focus);
    const stop = useWorkspace.subscribe((s, before) => {
      const moved = activeTab(s)?.id !== activeTab(before)?.id || s.reveals !== before.reveals;
      if (moved && performance.now() - pressed < 600) away.current();
    });
    return () => {
      removeEventListener('pointerdown', press);
      removeEventListener('keydown', key);
      removeEventListener('keydown', shortcut, { capture: true });
      removeEventListener('focusin', focus);
      stop();
    };
  }, [inside]);
  return null;
}

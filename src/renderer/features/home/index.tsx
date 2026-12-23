/** The home screen: a word of welcome, two ways in, and the town where the projects stand. */
import {
  CaretDown,
  ChatCircle,
  FolderOpen,
  GearSix,
  ListBullets,
  Plugs,
  Plus,
  Toolbox,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { type CSSProperties, type MouseEvent, useEffect, useRef, useState } from 'react';
import { useBackdrop, useClearSky } from '../../app/Backdrop';
import { useMotion } from '../../app/motion';
import type { Field } from '../../field';
import { agentColor, useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { useTheme } from '../../styles/ThemeProvider';
import { Button, cx, IconButton, Menu, Tooltip } from '../../ui';
import { registerCommands } from '../../workspace/registry';
import { connectAgent } from '../agents/public';
import { newProject } from '../new-project/public';
import { openSettings } from '../settings/public';
import { UpdateMark } from '../updates/public';
import css from './Home.module.css';
import './host';
import { chatWithAgents, lastProject, openPractice, pickAndOpen, showDialog, useProjects } from './projects';
import { ShuffleText, sizeFor, type WordsSize } from './ShuffleText';
import { Town } from './Town';
import { useDrop } from './useDrop';
import { useGreeting } from './useGreeting';

registerCommands(
  {
    id: 'project.list',
    title: 'Switch to another project',
    group: 'Project',
    icon: ListBullets,
    run: () => showDialog('list'),
  },
  {
    id: 'project.new',
    title: 'Make a new project',
    group: 'Project',
    icon: Plus,
    run: () => newProject(),
  },
  {
    id: 'project.practice',
    title: 'Open the practice project',
    group: 'Project',
    icon: Toolbox,
    run: () => openPractice(),
  },
);

export function Home() {
  const room = useRef<HTMLElement>(null);
  const { field } = useBackdrop();
  useEffect(() => {
    // The next Tab starts here, without a ring around anything yet.
    room.current?.focus({ preventScroll: true });
  }, []);
  const ripple = (event: MouseEvent) => {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    (field as (Field & { ripple?: (x: number, y: number) => void }) | null)?.ripple?.(
      event.clientX - box.x,
      event.clientY - box.y,
    );
  };
  const { over, handlers } = useDrop();
  return (
    <motion.main
      ref={room}
      tabIndex={-1}
      className={css.home}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.24 } }}
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
      onClick={ripple}
      data-over={over || undefined}
      {...handlers}
    >
      <Welcome />
      <Town />
      <Corner />
    </motion.main>
  );
}

function Welcome() {
  const greetings = useSettings((s) => s.home.greetings);
  const opening = useProjects((s) => s.opening);
  const last = useProject((s) => lastProject(s.recent));
  const split = useRef<HTMLDivElement>(null);
  return (
    <section className={cx(css.welcome, 'on-frame')}>
      {greetings ? <Greeting /> : <Still text="What are we working on?" />}
      <div className={css.ways}>
        <div ref={split} className={css.split}>
          <Button
            look="primary"
            size="l"
            icon={FolderOpen}
            disabled={opening !== null}
            onClick={() => void pickAndOpen()}
          >
            Open a project
          </Button>
          <Menu
            items={() => [
              { label: 'New project', icon: Plus, run: () => newProject() },
              { label: 'Practice project', icon: Toolbox, run: () => void openPractice() },
            ]}
            align="end"
            under={split}
          >
            <button
              type="button"
              className={css.more}
              aria-label="More ways to start"
              disabled={opening !== null}
            >
              <CaretDown size={14} weight="bold" aria-hidden="true" />
            </button>
          </Menu>
        </div>
        <Tooltip text={last ? `Opens ${last.name} with the chat ready` : 'First, pick a project to work in'}>
          <Button
            size="l"
            icon={ChatCircle}
            disabled={opening !== null}
            onClick={() => void chatWithAgents()}
          >
            Chat with your agents
          </Button>
        </Tooltip>
      </div>
    </section>
  );
}

function Still({ text }: { text: string }) {
  return (
    <div className={css.greeting}>
      <h1 className={cx('voice', css.still)} data-size={sizeFor(text)}>
        {text}
      </h1>
    </div>
  );
}
function Greeting() {
  const { calm, liveArt } = useMotion();
  const { theme } = useTheme();
  const opening = useOpeningWords();
  const [held, setHeld] = useState({ pointer: false, focus: false });
  /** Someone asked for these words, so they're read out. The ones that come by themselves aren't. */
  const [asked, setAsked] = useState(false);
  const [size, setSize] = useState<WordsSize>({ width: 1, height: 1 });
  const { greeting, first, another } = useGreeting(held.pointer || held.focus || opening !== null);
  const words = useRef<HTMLButtonElement>(null);
  useClearSky(words);
  return (
    <div className={css.greeting}>
      <h1 className="visually-hidden">{first}</h1>
      <div className={cx('voice', css.words)} style={{ '--edge': theme.sky.bands[1] } as CSSProperties}>
        <ShuffleText
          className={css.lines}
          text={opening ?? greeting.text}
          calm={calm || !liveArt}
          onSize={setSize}
        />
        <Tooltip text={greeting.about ?? 'Click for another one'} side="top">
          <button
            ref={words}
            type="button"
            className={css.another}
            style={{ width: `${size.width * 100}%`, height: `${size.height * 100}%` }}
            aria-label="Say something else"
            onClick={() => {
              setAsked(true);
              another();
            }}
            onPointerEnter={() => setHeld((h) => ({ ...h, pointer: true }))}
            onPointerLeave={() => setHeld((h) => ({ ...h, pointer: false }))}
            onFocus={(e) => {
              // A click also lands here. Only the keyboard stays to read.
              const stays = e.currentTarget.matches(':focus-visible');
              setHeld((h) => ({ ...h, focus: stays }));
            }}
            onBlur={() => {
              setAsked(false);
              setHeld((h) => ({ ...h, focus: false }));
            }}
          />
        </Tooltip>
      </div>
      <p role="status" className="visually-hidden">
        {opening ?? (asked ? greeting.text : '')}
      </p>
    </div>
  );
}
/** "Opening Kettle", but only when it takes long enough to wonder. */
function useOpeningWords(): string | null {
  const name = useProjects((s) => s.opening?.name ?? null);
  const over = useProjects((s) => s.over);
  const [words, setWords] = useState<string | null>(null);
  useEffect(() => {
    if (!name) return setWords(null);
    const timer = setTimeout(() => setWords(`Opening ${name}`), 350);
    return () => clearTimeout(timer);
  }, [name]);
  return words ?? (over ? 'Drop it, and it opens' : null);
}

/** Agents and settings, up in the title bar beside the window's own buttons. */
function Corner() {
  const agents = useAgents((s) => s.connected);
  const names = agents.map((a) => a.name).join(', ');
  const words = useRef<HTMLDivElement>(null);
  useClearSky(words);
  return (
    <header className={cx(css.bar, 'on-frame')}>
      <div ref={words} className={css.corner}>
        <UpdateMark />
        <Tooltip text={agents.length > 0 ? names : 'Agents you connect work in your projects'}>
          <button type="button" className={css.agents} onClick={connectAgent}>
            {agents.length > 0 ? (
              <>
                <span className={css.dots} aria-hidden="true">
                  {agents.slice(0, 5).map((agent) => (
                    <i key={agent.id} style={{ background: agentColor(agents, agent.id) }} />
                  ))}
                </span>
                <span className={css.names}>{agents.length === 1 ? names : `${agents.length} agents`}</span>
              </>
            ) : (
              <>
                <Plugs size={16} aria-hidden="true" />
                Connect an agent
              </>
            )}
          </button>
        </Tooltip>
        <IconButton
          icon={GearSix}
          label="Settings"
          onFrame
          className={css.gear}
          onClick={() => openSettings()}
        />
      </div>
    </header>
  );
}

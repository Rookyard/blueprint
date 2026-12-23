/**
 * What the walkthrough shows, in order. Each stop knows when it makes sense for this project, what it
 * says right now, what on the screen it's about, and how to tell that the person did it.
 */
import type { LanguageId, SymbolId, SymbolNode } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { useDebug } from '../../state/debug';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { toastError } from '../../ui';
import { useCommandBox } from '../../workspace/box-state';
import { runCommand } from '../../workspace/keys';
import { allCommands, commandById } from '../../workspace/registry';
import { goTo, openView, togglePanel, useWorkspace } from '../../workspace/store';
import { connectAgent } from '../agents/public';
import { draftMessage } from '../chat/public';
import { type Code, isFunction, sayTies } from './examples';
import type { Box } from './place';
import { firstStep, frontTab, marginAt, nameInCode, seen, seenAt, wayTo } from './places';

export const STOP_IDS = ['drawing', 'code', 'ties', 'halt', 'agent', 'timeline', 'rest'] as const;
export type StopId = (typeof STOP_IDS)[number];

export interface Words {
  title: string;
  /** Names between backticks are shown as code. */
  text: string;
  /** Keys that do the same. */
  keys?: string;
  /** Does it for them. */
  act?: { label: string; run: () => void };
  /** Goes on without doing it. */
  pass?: string;
}
export interface Story {
  example: SymbolId | null;
  /** When this stop began. */
  since: number;
  /** Something this stop waited for has begun. */
  begun: boolean;
}
export interface Stop {
  /** What the stop is called in the row of stops. */
  name: string;
  fits(story: Story): boolean;
  words(story: Story): Words;
  /** What it's about, if that's on the screen. */
  find(story: Story): Box | null;
  /** The person did it. */
  done(story: Story): boolean;
  /** Brings what it's about to the screen, for someone who jumps here. */
  show?(story: Story): void;
  /** Something is going on that's better to look at. The note steps back until it's over. */
  waits?(story: Story): string | null;
}

export const codeNow = (): Code => {
  const { graph, into, out } = useGraph.getState();
  return { symbols: graph.symbols, files: graph.files, into, out };
};
const symbolOf = (story: Story): SymbolNode | undefined =>
  story.example ? useGraph.getState().graph.symbols[story.example] : undefined;
const code = (name: string) => `\`${name.replaceAll('`', '')}\``;

/** The file in front, when it has functions in it. */
export function functionsInFront(): SymbolId[] {
  const path = (frontTab('editor')?.params as { path?: string } | undefined)?.path;
  const { graph } = useGraph.getState();
  const ids = path ? (graph.files[path]?.symbols ?? []) : [];
  return ids.filter((id) => isFunction(graph.symbols[id]));
}
/** The blueprint shows something smaller than the whole project. */
const isInside = () => {
  const params = frontTab('blueprint')?.params as { focus?: unknown; scope?: unknown } | undefined;
  return params !== undefined && Boolean(params.focus ?? params.scope);
};
const nameOfPlace = (id: string): string => {
  const { graph } = useGraph.getState();
  if (id.startsWith('area:')) return graph.areas.find((a) => a.id === id)?.name ?? 'it';
  return (
    id
      .replace(/^folder:/, '')
      .split('/')
      .at(-1) ?? id
  );
};
const CARD = '[data-about-card], [data-about-shown]';
const cardOpen = () => document.querySelector(CARD) !== null;
const has = (group: string) => allCommands().some((c) => c.id.startsWith(`${group}.`));

/** The debugger's own command for it. Without a debugger there's no such stop. */
const HALT = 'debug.breakpoint';
/** What the debugger can follow, see `src/main/debug`. */
const DEBUGGED = new Set<LanguageId>([
  'typescript',
  'javascript',
  'python',
  'go',
  'rust',
  'c',
  'cpp',
  'csharp',
  'ruby',
  'swift',
  'zig',
]);

/* ---- Agents ---- */

const PRACTICE = 'practice';
const isBusy = () =>
  Object.values(useAgents.getState().sessions).some((s) =>
    ['starting', 'working', 'asking'].includes(s.status),
  );
const isSample = () => useProject.getState().current?.isSample ?? false;
/** Someone who can work in this project. The practice agent only knows the practice one. */
const helper = () => {
  const { connected } = useAgents.getState();
  return isSample() ? connected[0] : connected.find((a) => a.kind !== PRACTICE);
};
const chatOpen = () => {
  const { right, focusMode } = useWorkspace.getState();
  return right.open && right.panel === 'chat' && !focusMode;
};
const watchOpen = () => {
  const { right, focusMode } = useWorkspace.getState();
  return (right.open && right.panel === 'watch' && !focusMode) || frontTab('watch') !== undefined;
};
const composer = () => document.querySelector<HTMLTextAreaElement>('[data-tour="composer"] textarea');
const isWritten = () => Boolean(composer()?.value.trim());

const agentWords = (story: Story): Words => {
  const agent = helper();
  const open = () => togglePanel('right', 'chat', true);
  if (isBusy()) {
    return {
      title: 'Now watch it build',
      text: "The picture goes along to whatever it's working on, and it asks you before anything risky.",
      keys: 'watch.show',
      act: { label: 'Watch it', run: () => togglePanel('right', 'watch', true) },
      pass: 'Not now',
    };
  }
  if (!agent) {
    return {
      title: 'Bring your agent',
      text: isSample()
        ? 'Connect one you already use. Or try the practice agent first: it follows a script, and really changes this project.'
        : 'Connect one you already use, or bring an API key. It works right here, and you see every step.',
      act: isSample()
        ? {
            label: 'Try the practice agent',
            run: () => {
              open();
              api.agents.connect({ kind: PRACTICE, auth: 'none' }).catch(toastError);
            },
          }
        : { label: 'Connect an agent', run: connectAgent },
      pass: 'Not now',
    };
  }
  if (!chatOpen()) {
    return {
      title: "Tell it what you'd like",
      text: `${agent.name} is one panel away. It sees the same project you do.`,
      act: { label: 'Open the chat', run: open },
      pass: 'Not now',
    };
  }
  if (isWritten()) {
    return {
      title: "Send it when you're ready",
      text: 'Everything it changes lands on the timeline, so you can always go back.',
      pass: 'Not now',
    };
  }
  if (agent.kind === PRACTICE) {
    return {
      title: "Tell it what you'd like",
      text: 'Pick one of these and send it. The practice agent follows a script, and really changes this project.',
      act: { label: 'Write one for me', run: () => draftMessage({ text: 'Let me keep a favorite tea' }) },
      pass: 'Not now',
    };
  }
  const symbol = symbolOf(story);
  return {
    title: "Tell it what you'd like",
    text: `In your own words. Type @ to point at a file or a function. Nothing goes out before you send it.`,
    act: symbol && {
      label: `Ask about ${symbol.name}`,
      run: () =>
        draftMessage({
          text: `What does ${symbol.name} do, and who uses it?`,
          attach: [{ kind: 'symbol', symbolId: symbol.id }],
        }),
    },
    pass: 'Not now',
  };
};

/* ---- The stops ---- */

export const STOPS: Record<StopId, Stop> = {
  drawing: {
    name: 'The drawing',
    fits: ({ example }) => example !== null,
    words: ({ example }) => {
      const name = useProject.getState().current?.name ?? 'your project';
      const way = example ? wayTo(example, true) : null;
      const place = way ? nameOfPlace(way.id) : null;
      const wires = useGraph.getState().out.size > 0;

      return {
        title: `This is ${name}`,
        text: `Drawn from its code. Every box is a part of it${wires ? ', and a wire means that one uses the other' : ''}.${place ? ` Click ${way?.id.startsWith('area:') ? place : code(place)} to look inside.` : ''}`,
        act: {
          label: place ? `Open ${place}` : 'Look inside',
          run: () => example && STOPS.code.show?.({ example, since: 0, begun: false }),
        },
      };
    },
    find: ({ example }) => {
      const way = example && !isInside() ? wayTo(example, true) : null;
      return way && seen(way.element);
    },
    done: () => isInside() || functionsInFront().length > 0,
    show: ({ example }) => {
      openView('blueprint', { focus: null });
      // Moved or zoomed since, so that the box it's about isn't on the sheet anymore.
      setTimeout(() => {
        const fit = commandById('blueprint.fit');
        if (fit && example && !wayTo(example, true)) void runCommand(fit);
      }, 300);
    },
  },

  code: {
    name: 'Into the code',
    fits: ({ example }) => example !== null,
    words: (story) => {
      const symbol = symbolOf(story);
      const way = story.example ? wayTo(story.example) : null;
      const step =
        way?.kind === 'it'
          ? ' Double-click it to land in its code.'
          : way?.kind === 'row'
            ? ' Click its name to go closer.'
            : way
              ? ` It's in ${way.id.startsWith('area:') ? nameOfPlace(way.id) : code(nameOfPlace(way.id))}. Click your way in.`
              : '';
      return {
        title: `This is ${code(symbol?.name ?? 'it')}`,
        text: `${symbol ? sayTies(symbol.id, codeNow()) : ''}${step}`,
        act: { label: 'Go to its code', run: () => story.example && goTo({ symbolId: story.example }) },
      };
    },
    find: ({ example }) => {
      const way = example ? wayTo(example) : null;
      return way && seen(way.element);
    },
    done: () => functionsInFront().length > 0,
    show: ({ example }) => {
      if (!example) return;
      const { graph } = useGraph.getState();
      const { path } = graph.symbols[example] ?? { path: null };
      const area = graph.areas.find((a) => path && a.files.includes(path));
      // In a big area the file isn't on the sheet, so this goes one step further.
      const focus = area && area.files.length <= 26 ? area.id : path;
      openView('blueprint', { focus });
    },
  },

  ties: {
    name: "What it's tied to",
    fits: ({ example }) => example !== null,
    words: (story) => {
      const symbol = symbolOf(story);
      if (cardOpen()) {
        return {
          title: "What it's tied to",
          text: 'Every name on this card goes to its code. Move away or press Escape when you have seen it.',
        };
      }
      return {
        title: "See what it's tied to",
        text: `Rest the pointer on ${code(symbol?.name ?? 'a name')}: who uses it, what it uses, and who changed it last and why. That works wherever you see a name.`,
        keys: 'editor.about',
        act: {
          label: 'Show me',
          run: () => {
            if (!symbol) return;
            goTo({ symbolId: symbol.id });
            // The cursor has to be there before its card can open.
            setTimeout(() => {
              const about = commandById('editor.about');
              if (about) void runCommand(about);
            }, 260);
          },
        },
      };
    },
    find: (story) => {
      const symbol = symbolOf(story);
      return seenAt(CARD) ?? (symbol ? nameInCode(symbol) : null);
    },
    // Not while it's being read.
    done: (story) => story.begun && !cardOpen(),
    show: ({ example }) => example && goTo({ symbolId: example }),
  },

  halt: {
    name: 'Stop on a line',
    fits: (story) => {
      const { graph } = useGraph.getState();
      const language = graph.files[symbolOf(story)?.path ?? '']?.language ?? 'other';
      return commandById(HALT) !== undefined && DEBUGGED.has(language);
    },
    words: (story) => {
      const symbol = symbolOf(story);
      const line = symbol ? firstStep(symbol) : null;
      return {
        title: 'Stop the program right here',
        text: line
          ? `Click beside line ${line}. When the program gets there it waits, and you see every value it has.`
          : 'Click beside any line of code. When the program gets there it waits, and you see every value it has.',
        act:
          symbol && line
            ? {
                label: `Stop on line ${line}`,
                run: () => void api.debug.setBreakpoint({ path: symbol.path, line }).catch(toastError),
              }
            : undefined,
        keys: HALT,
        pass: 'Not now',
      };
    },
    find: (story) => {
      const symbol = symbolOf(story);
      const line = symbol ? firstStep(symbol) : null;
      return symbol && line ? marginAt(symbol.path, line) : null;
    },
    done: () => useDebug.getState().breakpoints.length > 0,
    show: ({ example }) => example && goTo({ symbolId: example }),
  },

  agent: {
    name: 'Your agent',
    fits: () => true,
    words: agentWords,
    find: () => {
      if (isBusy()) return watchOpen() ? null : seenAt('[data-tour="panel-watch"]');
      if (!helper()) {
        return (
          seenAt('[data-tour="nobody"]') ??
          seenAt('[data-tour="elsewhere"]') ??
          seenAt('[data-tour="panel-chat"]')
        );
      }
      if (!chatOpen()) return seenAt('[data-tour="panel-chat"]');
      if (isWritten()) return seenAt('[data-tour="send"]') ?? seenAt('[data-tour="composer"]');
      return seenAt('[data-tour="ideas"]') ?? seenAt('[data-tour="composer"]');
    },
    waits: () => (isBusy() && watchOpen() ? 'The way back comes next' : null),
    done: ({ begun }) => begun && !isBusy(),
    show: () => togglePanel('right', 'chat', true),
  },

  timeline: {
    name: 'The way back',
    fits: () => true,
    words: () =>
      frontTab('timeline')
        ? {
            title: 'Every change is a point here',
            text: 'Pick one to see what changed, or go back to it. Nothing gets lost: going back is a point too, so it can be undone.',
            act: { label: 'Good', run: () => {} },
          }
        : {
            title: 'You can always go back',
            text: 'Whatever changes this project lands on the timeline: you, an agent, or another program.',
            keys: 'timeline.open',
            act: { label: 'Open the timeline', run: () => void openView('timeline', {}) },
          },
    find: () => {
      const tab = frontTab('timeline');
      if (!tab) return seenAt('[data-tour="view-timeline"]');
      const view = document.querySelector(`[data-view="${CSS.escape(tab.id)}"]`);
      return seen(
        view?.querySelector('[role="option"][aria-selected="true"]') ??
          view?.querySelector('[role="listbox"]'),
      );
    },
    // They looked at it and went on by themselves.
    done: ({ begun }) => begun && !frontTab('timeline'),
  },

  rest: {
    name: 'Everything else',
    fits: () => true,
    words: () => {
      const more = [has('git') && 'Git', has('debug') && 'the debugger'].filter(Boolean).join(' and ');
      return {
        title: 'The rest is in one box',
        text: `Type a name to go there, or \`>\` for every command${more ? `, ${more} too` : ''}. \`> show me around\` brings this back.`,
        keys: 'go.anywhere',
        act: { label: 'Done', run: () => {} },
      };
    },
    find: () => seenAt('[data-command-field]'),
    done: () => useCommandBox.getState().open,
  },
};

/** What a stop was waiting for has begun: the card opened, the agent started, the timeline came up. */
export function hasBegun(id: StopId): boolean {
  if (id === 'ties') return cardOpen();
  if (id === 'agent') return isBusy();
  return id === 'timeline' && frontTab('timeline') !== undefined;
}
/** Stops whose button is a way on, not something the app does. */
export const goesOn = (id: StopId): boolean =>
  id === 'rest' || (id === 'timeline' && frontTab('timeline') !== undefined);

export const planFor = (story: Story): StopId[] => STOP_IDS.filter((id) => STOPS[id].fits(story));

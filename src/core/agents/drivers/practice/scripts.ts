/**
 * What the practice agent knows how to do in the practice project, a small tea timer
 * (`resources/sample/kettle`). The code it types is real and finished: `practice.test.ts`
 * type-checks every order these can be done in.
 */
import type { NoteKind, ProjectPath } from '../../../../shared';
import { after, atEnd, type Edit, importLine, importName, replace } from './edits';

export interface ScriptNote {
  function: string;
  kind: NoteKind;
  title: string;
  body: string;
}
export interface ScriptFile {
  path: ProjectPath;
  /** The step in the plan, and the start of the sentence when it's busy with it. */
  step: string;
  /** Set for a file it makes. */
  whole?: { text: string; name: string };
  edits?: Edit[];
  notes: ScriptNote[];
}
export interface Script {
  id: string;
  /** What the person can press. */
  suggestion: string;
  /** Words that point to this script in something the person typed. */
  words: RegExp;
  opening: string;
  /** What it looks at first: a file and the function to stop at. */
  reads: Array<{ path: ProjectPath; function: string }>;
  /** Whose connections it looks up in the blueprint. */
  asksBlueprint: { path: ProjectPath; function: string };
  found: string;
  question: {
    title: string;
    detail: string;
    choices: Array<{ id: string; label: string }>;
    no: string;
  };
  files(choice: string): ScriptFile[];
  /** Looked up at the end, to see that everything is connected. */
  proof: { path: ProjectPath; function: string; usedBy: string };
  closing(choice: string): string;
}

const APP = 'src/App.tsx';

const secondCup: Script = {
  id: 'second-cup',
  suggestion: 'Add a second cup with a longer steep',
  words: /\b(second|third|another|next|more|extra|cups?|leaves|longer|again from)\b/gi,
  opening:
    "A second cup from the same leaves needs a longer steep. I'll see what Kettle already knows about cups, then add a button for the next one.",
  reads: [
    { path: 'src/lib/steep.ts', function: 'extraForCup' },
    { path: APP, function: 'App' },
  ],
  asksBlueprint: { path: 'src/lib/steep.ts', function: 'steepSeconds' },
  found:
    "Good news: `steepSeconds` can already work out a later cup. Nobody ever asks it to. So the timer only needs to know which cup you're on.",
  question: {
    title: 'How much longer should each extra cup steep?',
    detail: 'Right now it would add 20 seconds for every cup after the first.',
    choices: [
      { id: 'keep', label: '20 seconds, as it is' },
      { id: 'longer', label: '30 seconds, a bit stronger' },
    ],
    no: "Don't add this",
  },
  files: (choice) => [
    {
      path: 'src/lib/steep.ts',
      step: 'Work out which cup comes next',
      edits: [
        ...(choice === 'longer'
          ? [{ ...replace('(cup - 1) * 20', '(cup - 1) * 30', 'extraForCup'), optional: true }]
          : []),
        atEnd(
          `/** After this many cups the leaves taste of nothing. */
export const MOST_CUPS = 3;

/** The cup after this one, or the first again when the leaves are used up. */
export function nextCup(cup: number): number {
  return cup >= MOST_CUPS ? 1 : cup + 1;
}`,
          'export function nextCup(',
          'nextCup',
        ),
      ],
      notes: [
        ...(choice === 'longer'
          ? [
              {
                function: 'extraForCup',
                kind: 'why' as const,
                title: '30 seconds, because you asked for stronger',
                body: 'It was 20. Every later cup counts from the first one, so the third gets a full minute extra.',
              },
            ]
          : []),
        {
          function: 'nextCup',
          kind: 'why',
          title: 'Goes back to one after the third cup',
          body: 'By then the leaves have nothing left to give. `MOST_CUPS` is the only place that knows this, so change it there.',
        },
      ],
    },
    {
      path: 'src/components/CupPicker.tsx',
      step: 'Make the button for the next cup',
      whole: {
        name: 'CupPicker',
        text: `import { MOST_CUPS } from '../lib/steep';

interface Props {
  cup: number;
  onNext(): void;
}

/** Says which cup you're on, with a button for the next one. */
export function CupPicker({ cup, onNext }: Props) {
  return (
    <p>
      Cup {cup} of {MOST_CUPS}{' '}
      <button type="button" onClick={onNext}>
        {cup < MOST_CUPS ? 'Same leaves again' : 'Fresh leaves'}
      </button>
    </p>
  );
}
`,
      },
      notes: [
        {
          function: 'CupPicker',
          kind: 'how',
          title: 'It only asks. App does the work',
          body: 'The time belongs to the countdown in `App`. If this button changed it too, there would be two places to look when a time is wrong.',
        },
      ],
    },
    {
      path: APP,
      step: 'Connect it to the timer',
      edits: [
        importLine('CupPicker', './components/CupPicker'),
        importName('nextCup', './lib/steep'),
        after(
          /^ {2}const \[tea, setTea\] = .*$/m,
          '\n  const [cup, setCup] = useState(1);',
          'const [cup, setCup]',
          'App',
        ),
        after(/^ {4}setTea\(next\);$/m, '\n    setCup(1);', 'setCup(1);', 'App.choose'),
        after(
          /^ {2}function choose\([\s\S]*?^ {2}\}$/m,
          `

  function pourAgain() {
    const next = nextCup(cup);
    timer.reset(steepSeconds(tea, next));
    setCup(next);
  }`,
          'function pourAgain(',
          'App.pourAgain',
        ),
        after(
          /^ *<TimerDial [^>]*\/>$/m,
          '\n      <CupPicker cup={cup} onNext={pourAgain} />',
          '<CupPicker ',
          'App',
        ),
      ],
      notes: [
        {
          function: 'App.pourAgain',
          kind: 'careful',
          title: 'Works out the next cup before anything else',
          body: '`cup` keeps its old number until React draws again. Reading it after `setCup` would set the timer for the cup you just finished.',
        },
      ],
    },
  ],
  proof: { path: 'src/lib/steep.ts', function: 'nextCup', usedBy: 'pourAgain' },
  closing: (choice) =>
    `Done. There's a button under the dial now: it sets the timer for the next cup, ${choice === 'longer' ? '30' : '20'} seconds longer each time, and starts over with fresh leaves after three. Picking another tea goes back to the first cup.`,
};

const favourite: Script = {
  id: 'favourite',
  suggestion: 'Let me keep a favourite tea',
  words: /\b(favou?rites?|remember|like|likes|best|usual|always|keep)\b/gi,
  opening:
    "Kettle forgets which tea you like. I'll see how it remembers other things, so a favourite can work the same way.",
  reads: [
    { path: 'src/lib/store.ts', function: 'readStore' },
    { path: 'src/lib/brews.ts', function: 'loadBrews' },
    { path: APP, function: 'App' },
  ],
  asksBlueprint: { path: 'src/lib/store.ts', function: 'readStore' },
  found:
    'Your brews already go through `readStore` and `writeStore`, which also cope with a browser that keeps nothing. A favourite can use those two as they are.',
  question: {
    title: 'Should Kettle open with your favourite already chosen?',
    detail: 'Otherwise it opens with the first tea on the shelf, like now.',
    choices: [
      { id: 'start', label: 'Yes, start with it' },
      { id: 'remember', label: 'No, just remember it' },
    ],
    no: "Don't add this",
  },
  files: (choice) => [
    {
      path: 'src/lib/favourite.ts',
      step: 'Remember a favourite',
      whole: {
        name: 'favouriteTea',
        text: `import { teas, type Tea } from '../data/teas';
import { readStore, writeStore } from './store';

const KEY = 'kettle.favourite';

/** The tea you like best, once you've picked one. */
export function favouriteTea(): Tea | undefined {
  const id = readStore<string | null>(KEY, null);
  return teas.find((tea) => tea.id === id);
}

export function saveFavourite(tea: Tea): void {
  writeStore(KEY, tea.id);
}
`,
      },
      notes: [
        {
          function: 'favouriteTea',
          kind: 'why',
          title: 'Keeps the id, not the whole tea',
          body: 'When someone changes a steep time in `teas.ts`, your favourite gets the new time too. A tea that was taken off the shelf simply stops being the favourite.',
        },
      ],
    },
    {
      path: 'src/components/FavouriteButton.tsx',
      step: 'Make a button to pick it',
      whole: {
        name: 'FavouriteButton',
        text: `import { useState } from 'react';
import type { Tea } from '../data/teas';
import { favouriteTea, saveFavourite } from '../lib/favourite';

/** Makes the chosen tea the favourite, or says that it already is. */
export function FavouriteButton({ tea }: { tea: Tea }) {
  const [favourite, setFavourite] = useState(favouriteTea);

  function keep() {
    saveFavourite(tea);
    setFavourite(tea);
  }

  if (favourite?.id === tea.id) return <p>{tea.name} is your favourite.</p>;
  return (
    <button type="button" onClick={keep}>
      Make {tea.name} my favourite
    </button>
  );
}
`,
      },
      notes: [
        {
          function: 'FavouriteButton.keep',
          kind: 'how',
          title: 'Saves it, then shows it',
          body: "The browser's storage can't tell React that it changed, so the button keeps its own copy of the favourite next to the saved one.",
        },
      ],
    },
    {
      path: APP,
      step: choice === 'start' ? 'Show it, and open with it' : 'Show it under the shelf',
      edits: [
        importLine('FavouriteButton', './components/FavouriteButton'),
        ...(choice === 'start'
          ? [
              importLine('favouriteTea', './lib/favourite'),
              replace('useState<Tea>(teas[0])', 'useState<Tea>(() => favouriteTea() ?? teas[0])', 'App'),
            ]
          : []),
        after(/^ *<TeaShelf [^>]*\/>$/m, '\n      <FavouriteButton tea={tea} />', '<FavouriteButton ', 'App'),
      ],
      notes:
        choice === 'start'
          ? [
              {
                function: 'App',
                kind: 'careful',
                title: 'Looks up the favourite once, when it opens',
                body: 'The arrow function inside `useState` only runs the first time. Without it, Kettle would read storage on every tick of the timer.',
              },
            ]
          : [],
    },
  ],
  proof: { path: 'src/lib/favourite.ts', function: 'saveFavourite', usedBy: 'keep' },
  closing: (choice) =>
    choice === 'start'
      ? "Done. Pick a tea, press the button under the shelf, and Kettle opens with that one from now on. It's saved in the browser, like your brews."
      : "Done. There's a button under the shelf that remembers the tea you like best. It's saved in the browser, like your brews. Kettle still opens with the first one.",
};

const ringsTwice: Script = {
  id: 'rings-twice',
  suggestion: 'Fix the timer: Start rings right away once the tea is done',
  words: /\b(fix|bug|broken|wrong|rings?|ringing|twice|right away|zero|start|restart|reset|timer|done)\b/gi,
  opening:
    "When the tea is done and you press Start again, it rings at once and logs a cup nobody made. I'll follow the button to where that happens.",
  reads: [
    { path: 'src/components/TimerDial.tsx', function: 'TimerDial' },
    { path: 'src/hooks/useCountdown.ts', function: 'useCountdown' },
  ],
  asksBlueprint: { path: 'src/hooks/useCountdown.ts', function: 'useCountdown' },
  found:
    "Found it. `start` begins counting from whatever is left. Once the tea is done that's zero, so it finishes again 200 milliseconds later.",
  question: {
    title: 'What should Start do when the tea is done?',
    detail: 'Both fix it. This is about how it should feel.',
    choices: [
      { id: 'again', label: 'Start the same tea again' },
      { id: 'wait', label: 'Nothing, until I press Reset' },
    ],
    no: 'Leave it as it is',
  },
  files: (choice) => [
    {
      path: 'src/hooks/useCountdown.ts',
      step: 'Fix the countdown',
      edits: [
        {
          name: 'useCountdown.start',
          isDone: (text) => /\bfunction start\(/.test(text),
          find: (text) => {
            const at = text.search(/^ {2}function reset\(/m);
            const typed =
              choice === 'again'
                ? `  function start() {
    if (left <= 0) setLeft(total);
    setRunning(true);
  }

`
                : `  function start() {
    if (left > 0) setRunning(true);
  }

`;
            return at === -1 ? null : { at, over: 0, text: typed };
          },
        },
        {
          name: 'useCountdown',
          isDone: (text) => !text.includes('start: () => setRunning(true),') && /^ {4}start,$/m.test(text),
          find: (text) => {
            const wanted = 'start: () => setRunning(true),';
            const at = text.indexOf(wanted);
            return at === -1 ? null : { at, over: wanted.length, text: 'start,' };
          },
        },
      ],
      notes: [
        choice === 'again'
          ? {
              function: 'useCountdown.start',
              kind: 'careful',
              title: 'Fills up first, in the same go',
              body: 'The countdown reads `left` at the moment `running` turns on. Because both are set here, React changes them together and it never sees the zero.',
            }
          : {
              function: 'useCountdown.start',
              kind: 'why',
              title: "Won't start from zero",
              body: 'Starting with nothing left would ring at once and log a cup nobody made. `reset` fills it up again.',
            },
      ],
    },
    {
      path: 'src/components/TimerDial.tsx',
      step: 'Make the button say so',
      edits: [
        choice === 'again'
          ? {
              ...replace(
                '<button type="button" onClick={timer.start}>Start</button>',
                `<button type="button" onClick={timer.start}>
          {timer.left > 0 ? 'Start' : 'Start again'}
        </button>`,
                'TimerDial',
              ),
              isDone: (text) => /timer\.left (>|===) 0/.test(text),
            }
          : {
              ...replace(
                '<button type="button" onClick={timer.start}>Start</button>',
                `<button type="button" disabled={timer.left === 0} onClick={timer.start}>
          Start
        </button>`,
                'TimerDial',
              ),
              isDone: (text) => /timer\.left (>|===) 0/.test(text),
            },
      ],
      notes: [
        {
          function: 'TimerDial',
          kind: 'why',
          title: choice === 'again' ? 'The label changes at zero' : 'Start rests at zero',
          body:
            choice === 'again'
              ? "Start does something slightly different then, so it says so. That's nicer than finding out."
              : "A button that does nothing looks broken. Turned off, it's clear that Reset comes first.",
        },
      ],
    },
  ],
  proof: { path: 'src/hooks/useCountdown.ts', function: 'useCountdown', usedBy: 'App' },
  closing: (choice) =>
    choice === 'again'
      ? 'Fixed. Once the tea is done the button says "Start again", and it gives you the full time. No more ringing twice, and no made-up cups in your log.'
      : 'Fixed. Once the tea is done, Start rests until you press Reset. No more ringing twice, and no made-up cups in your log.',
};

export const scripts: Script[] = [secondCup, favourite, ringsTwice];

/** What the debugger says, in words a person would use. */
import {
  type Breakpoint,
  baseName,
  type DebugFrame,
  type DebugPause,
  type DebugSession,
  nameOfSymbol,
} from '../../../shared';

/** `useCountdown` for the code outside of any function too: then it's the file's name. */
export function whereOf(pause: DebugPause, frame?: Pick<DebugFrame, 'name' | 'path'>): string {
  const { at } = pause;
  if (at?.symbolId?.includes('#')) return nameOfSymbol(at.symbolId);
  // Names debuggers give to code that has none.
  if (frame?.name && !/^[<(]|^module$|^the file itself$|anonymous/i.test(frame.name)) return frame.name;
  return at ? baseName(at.path) : 'code outside the project';
}

const WHY: Record<DebugPause['why'], string> = {
  breakpoint: 'breakpoint',
  step: 'one step on',
  exception: 'error',
  pause: 'you paused it',
  start: 'the first line',
  statement: 'debugger statement',
};
export const sayWhy = (pause: DebugPause): string => WHY[pause.why];

/** The first words on the strip: "Paused in steepSeconds". */
export function sayState(session: DebugSession, frame?: Pick<DebugFrame, 'name' | 'path'>): string {
  switch (session.state) {
    case 'starting':
      return `Starting ${session.title}`;
    case 'running':
      return `Running ${session.title}`;
    case 'paused':
      return session.paused ? `Paused in ${whereOf(session.paused, frame)}` : 'Paused';
    case 'ended':
      return session.exitCode === 0
        ? `${session.title} finished`
        : typeof session.exitCode === 'number'
          ? `${session.title} ended with an error`
          : `${session.title} was stopped`;
  }
}
/** The quieter words after it: "breakpoint, line 12". */
export function sayMore(session: DebugSession): string {
  const { paused } = session;
  if (session.state === 'paused' && paused) {
    return [sayWhy(paused), paused.at && `line ${paused.at.line}`].filter(Boolean).join(', ');
  }
  if (session.state === 'ended' && session.exitCode) return `code ${session.exitCode}`;
  return '';
}
/** Read aloud when something changed. */
export function sayAloud(session: DebugSession): string {
  const { paused } = session;
  if (session.state === 'paused' && paused?.why === 'exception' && paused.text) {
    return `${sayState(session)}, line ${paused.at?.line ?? '?'}. ${paused.text}`;
  }
  const more = sayMore(session);
  return `${sayState(session)}${more ? `, ${more}` : ''}.`;
}

/** What a breakpoint does, for its row and for screen readers. */
export function sayBreakpoint(point: Breakpoint): string {
  const parts = [
    !point.on && 'off',
    point.log !== undefined && `writes down "${point.log}"`,
    point.when && `when ${point.when}`,
    point.after && point.after > 1 && `from the ${nth(point.after)} time on`,
    point.on && point.state === 'never' && (point.why ?? "can't be reached"),
  ].filter(Boolean);
  return parts.join(', ');
}
export function nth(n: number): string {
  const ten = n % 100;
  if (ten > 10 && ten < 14) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

type Explain = [RegExp, (parts: string[]) => string];
const PLAIN: Explain[] = [
  [
    /Cannot read propert(?:y|ies) of (undefined|null) \(reading '([^']+)'\)/,
    ([, what, name]) => `Something here is ${what}, and the code asks it for ${name}.`,
  ],
  [
    /Cannot set propert(?:y|ies) of (undefined|null) \(setting '([^']+)'\)/,
    ([, what, name]) => `Something here is ${what}, and the code tries to put ${name} on it.`,
  ],
  [/(\S+) is not a function/, ([, name]) => `The code calls ${name}, but that isn't a function here.`],
  [/(\S+) is not iterable/, ([, name]) => `The code walks through ${name} like a list, but it isn't one.`],
  [/ReferenceError: (\S+) is not defined/, ([, name]) => `Nothing here is called ${name}.`],
  [
    /Assignment to constant variable/,
    () => 'The code gives a new value to something that was made with const.',
  ],
  [
    /Maximum call stack size exceeded|maximum recursion depth/,
    () => 'A function keeps calling itself without an end.',
  ],
  [
    /in JSON at position (\d+)|is not valid JSON|JSONDecodeError/,
    () => "The text it tried to read as JSON isn't JSON.",
  ],
  [
    /invalid literal for int\(\) with base \d+: (.+)$/m,
    ([, text]) => `The code turns ${text} into a whole number, and that text isn't one.`,
  ],
  [
    /could not convert string to float: (.+)$/m,
    ([, text]) => `The code turns ${text} into a number, and that text isn't one.`,
  ],
  [/KeyError: (.+)$/m, ([, key]) => `There's no ${key} in what the code looks it up in.`],
  [
    /IndexError: \w+ index out of range|index out of range \[/,
    () => "The code asks for a place in a list that isn't there.",
  ],
  [
    /'NoneType' object has no attribute '([^']+)'/,
    ([, name]) => `Something here is None, and the code asks it for ${name}.`,
  ],
  [
    /'(\w+)' object has no attribute '([^']+)'/,
    ([, kind, name]) => `The code asks a ${kind} for ${name}, and it doesn't have that.`,
  ],
  [/NameError: name '([^']+)' is not defined/, ([, name]) => `Nothing here is called ${name}.`],
  [/(?:ZeroDivisionError|integer divide by zero)/, () => 'The code divides by zero.'],
  [
    /ModuleNotFoundError: No module named '([^']+)'|Cannot find (?:module|package) '([^']+)'/,
    ([, a, b]) => `${a ?? b} isn't installed here, or its name is written differently.`,
  ],
  [/ENOENT|FileNotFoundError/, () => "The file it wants isn't there."],
  [/ECONNREFUSED|ConnectionRefusedError/, () => 'Nobody answers at the address it tried to reach.'],
  [/EADDRINUSE|address already in use/i, () => 'Another program is using that port already.'],
  [/nil pointer dereference/, () => 'The code uses something that is nil.'],
];
/** One plain sentence for the errors everybody meets. Null when there's nothing better to say than the error itself. */
export function plainly(error: string): string | null {
  for (const [shape, say] of PLAIN) {
    const found = shape.exec(error);
    if (found) return say(found);
  }
  return null;
}

/** Values beside the code stay small. The panel shows all of it. */
export function cut(text: string, most: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > most ? `${one.slice(0, most - 1).trimEnd()}…` : one;
}
/** Colors and cursor moves a program writes for a terminal. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: that's what they are
const FOR_TERMINALS = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
export const withoutColors = (text: string): string => text.replace(FOR_TERMINALS, '');

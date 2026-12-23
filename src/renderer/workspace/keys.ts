/** Keyboard shortcuts: reading them, matching them, and running the command they belong to. */
import { useCallback } from 'react';
import { isMac } from '../../shared/system';
import { settingsNow, useSettings } from '../state/settings';
import { toastError } from '../ui/Toasts';
import { macKeysFor } from './keys-mac';
import { allCommands, type Command, commandById } from './registry';

/** `ctrl + shift + p` and `Shift+Ctrl+P` are the same keys. Null when it isn't a shortcut at all. */
export function normalKeys(keys: string): string | null {
  const text = keys.trim();
  // The plus key itself comes last: `Ctrl++`.
  const parts = (text.endsWith('++') ? [...text.slice(0, -2).split('+'), '='] : text.split('+')).map((p) =>
    p.trim(),
  );
  const key = parts.pop();
  if (!key) return null;
  const has: Held = { ctrl: false, control: false, alt: false, shift: false };
  for (const part of parts) {
    const name = part.toLowerCase();
    // Only a Mac has two of them.
    if (isMac && name === 'control') has.control = true;
    else if (['ctrl', 'control', 'cmd', 'meta', 'mod', '⌘'].includes(name)) has.ctrl = true;
    else if (name === 'alt' || name === 'option') has.alt = true;
    else if (name === 'shift') has.shift = true;
    else return null;
  }
  return write(has, nameOfKey(key));
}
/** `ctrl` is Command on a Mac. `control` is the other one, which only a Mac has. */
type Held = { ctrl: boolean; control: boolean; alt: boolean; shift: boolean };
const write = (has: Held, key: string) =>
  `${has.ctrl ? 'Ctrl+' : ''}${has.control ? 'Control+' : ''}${has.alt ? 'Alt+' : ''}${has.shift ? 'Shift+' : ''}${key}`;

const NAMES: Record<string, string> = {
  arrowleft: 'Left',
  arrowright: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  esc: 'Escape',
  escape: 'Escape',
  return: 'Enter',
  enter: 'Enter',
  del: 'Delete',
  delete: 'Delete',
  backspace: 'Backspace',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
  tab: 'Tab',
  ' ': 'Space',
  space: 'Space',
  // Plus and equals share a key almost everywhere, and "zoom in" should work with either.
  '+': '=',
};
function nameOfKey(key: string): string {
  const known = NAMES[key.toLowerCase()];
  if (known) return known;
  return key.length === 1 ? key.toUpperCase() : `${key.charAt(0).toUpperCase()}${key.slice(1).toLowerCase()}`;
}

/** The key by its place on the board, for boards that don't write Latin letters. */
const PLACES: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
};
function placeOfKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  if (code === 'NumpadAdd') return '=';
  if (code === 'NumpadSubtract') return '-';
  return PLACES[code] ?? null;
}

/**
 * What's printed on each key of this keyboard. A Mac needs it: with Option held, a key only says what it
 * writes, so B says ∫, and the place of a letter differs between countries.
 */
let printed: { get(code: string): string | undefined } | undefined;
if (isMac && typeof navigator !== 'undefined') {
  const { keyboard } = navigator as { keyboard?: { getLayoutMap?(): Promise<typeof printed> } };
  keyboard?.getLayoutMap?.().then(
    (map) => {
      printed = map;
    },
    () => {},
  );
}
const printedOn = (code: string) => {
  const name = nameOfKey(printed?.get(code) ?? '-');
  return /^[A-Z0-9]$/.test(name) ? name : placeOfKey(code);
};

type KeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & {
  getModifierState?: (key: string) => boolean;
};
const heldOf = (event: KeyEvent): Held => ({
  ctrl: isMac ? event.metaKey : event.ctrlKey,
  control: isMac && event.ctrlKey,
  alt: event.altKey,
  shift: event.shiftKey,
});
/**
 * What a key press could mean, best guess first. The letter printed on the key wins, so shortcuts
 * follow the layout. When the key writes no Latin letter or digit (Russian, Greek, the number row
 * on a French board, a dead accent), its place on the board counts as well.
 */
export function pressedKeys(event: KeyEvent): string[] {
  const { key, code } = event;
  if (!key || ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Process'].includes(key)) return [];
  const has = heldOf(event);
  if (isMac) {
    const own = event.altKey && (key.length === 1 || key === 'Dead') ? printedOn(code) : null;
    if (own) return [write(has, own)];
  } else {
    // AltGr writes characters. Windows reports it as Ctrl and Alt held together.
    if (event.getModifierState?.('AltGraph')) return [];
    // So does Alt with the number pad: Alt and 0233 is how Windows writes an é.
    if (event.altKey && !event.ctrlKey && /^Numpad\d$/.test(code)) return [];
    // The Windows key belongs to the system.
    if (event.metaKey) return [];
  }

  const found = new Set<string>();
  const byName = nameOfKey(key);
  const latin = /^[A-Z0-9]$/.test(byName);
  if (key !== 'Dead' && key !== 'Unidentified') {
    found.add(write(has, byName));
    // "Shift and =" is how many boards write a plus.
    if (byName === '=' && has.shift) found.add(write({ ...has, shift: false }, byName));
  }
  const place = placeOfKey(code);
  if (!latin && place) found.add(write(has, place));
  return [...found];
}

/**
 * One press the way a shortcut is written down, for choosing new keys. Not complete while only Ctrl,
 * Alt or Shift are held, or when the press belongs to typing or to the system.
 */
export function heldKeys(event: KeyEvent): { keys: string; complete: boolean } {
  const has = heldOf(event);
  const [first] = pressedKeys(event);
  if (first === undefined) return { keys: write(has, '').replace(/\+$/, ''), complete: false };
  if (isMac && event.altKey) return { keys: first, complete: true };
  const name = nameOfKey(event.key);
  // What a sign key says changes with Shift, so it goes by its place: `Ctrl+Shift+,` and not `Ctrl+Shift+<`.
  const key = /^[A-Z0-9]$/.test(name) ? name : (placeOfKey(event.code) ?? name);
  return { keys: write(has, key), complete: true };
}

/** The keys a command has now: the person's own choice, or the ones it came with. Null when it has none. */
export function keysOf(command: Pick<Command, 'id' | 'keys'>, own = settingsNow().keys): string | null {
  const choice = own[command.id];
  if (choice !== undefined) return choice ? normalKeys(choice) : null;
  return command.keys && normalKeys(command.keys) ? keysHere(command.keys, command.id) : null;
}
/** Keys that are written down in the code, the Windows way, as they are on this computer. */
export function keysHere(keys: string, id?: string): string {
  const usual = normalKeys(keys) ?? keys;
  return isMac ? macKeysFor(usual, id) : usual;
}
/** The key that takes something out of a list. The one that says "delete" on a Mac is Backspace. */
export const isDelete = (event: Pick<KeyboardEvent, 'key'>): boolean =>
  event.key === 'Delete' || (isMac && event.key === 'Backspace');
/** Ctrl, or Command on a Mac, where Control makes a click a right click. */
export const withCtrl = (event: Pick<MouseEvent, 'ctrlKey' | 'metaKey'>): boolean =>
  isMac ? event.metaKey : event.ctrlKey || event.metaKey;

/**
 * Views and panels get a command from the frame, so each has a shortcut even when its feature
 * didn't think of one. A feature's own command for the same thing goes first.
 */
export const STAND_IN = 'frame.';
/** The feature's own command that opens a view or panel: `blueprint.show`, `terminal.toggle`. */
export const ownCommandFor = (name: string): Command | undefined =>
  ['show', 'open', 'toggle'].map((verb) => commandById(`${name}.${verb}`)).find((c) => c !== undefined);

/** For menus, which are made fresh each time they open. */
export function keysNow(id: string): string | undefined {
  const command = commandById(id);
  return command ? (keysOf(command) ?? undefined) : undefined;
}
/** Keeps the shortcut next to a button right after someone changes it. */
export function useKeysOf(id: string): string | undefined {
  return useSettings(
    useCallback(
      (s) => {
        const command = commandById(id);
        return command ? (keysOf(command, s.keys) ?? undefined) : undefined;
      },
      [id],
    ),
  );
}
/** The shortcut that opens a view or panel, whoever made it. */
export function useKeysTo(name: string): string | undefined {
  const own = useKeysOf(ownCommandFor(name)?.id ?? '');
  const ours = useKeysOf(`${STAND_IN}${name}`);
  return own ?? ours;
}

const canRun = (command: Command) => {
  try {
    return command.when?.() ?? true;
  } catch {
    return false;
  }
};
export const availableCommands = () => allCommands().filter(canRun);
export function commandFor(pressed: string[]): Command | undefined {
  if (pressed.length === 0) return undefined;
  const own = settingsNow().keys;
  const commands = allCommands();
  // Someone's own choice beats a shortcut another command came with.
  const rank = (c: Command) => (own[c.id] !== undefined ? 0 : 1);
  for (const keys of pressed) {
    const [command] = commands
      .filter((c) => {
        const wanted = keysOf(c, own);
        return wanted === keys && canRun(c);
      })
      .sort((a, b) => rank(a) - rank(b));
    if (command) return command;
  }
  return undefined;
}
/** Things about the app itself make sense on the home screen. The rest needs a project. */
const HOME_GROUPS = ['App', 'Theme', 'Help', 'Project'];
export const worksAtHome = (command: Command) => command.home ?? HOME_GROUPS.includes(command.group);

export async function runCommand(command: Command): Promise<void> {
  try {
    await command.run();
  } catch (error) {
    toastError(error);
  }
}

const HAS_THE_FLOOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';
/**
 * For the menu at the top of a Mac's screen. It also gets every key that the window left alone, so the
 * same rules hold: not while a question waits for its answer, and only what makes sense where you are.
 */
export function runFromMenu(id: string, allowed: (command: Command) => boolean): void {
  const command = commandById(id);
  if (!command || !allowed(command) || !canRun(command)) return;
  const open = document.activeElement?.closest(HAS_THE_FLOOR);
  if (open && !open.matches('[data-command-box]')) return;
  void runCommand(command);
}

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const on = (target: EventTarget | null, selector: string) =>
  target instanceof Element && target.closest(selector) !== null;

/** Keys that write or edit text belong to the text field, not to the app. */
export function writesText(pressed: string): boolean {
  if (
    /^(Shift\+)?(.|Space|Enter|Tab|Backspace|Delete|Left|Right|Up|Down|Home|End|PageUp|PageDown)$/.test(
      pressed,
    )
  )
    return true;
  // Option writes characters and moves by words, and Control knows the keys of an old editor.
  if (
    isMac &&
    (/^Alt\+(Shift\+)?(.|Space|Backspace|Delete|Left|Right|Up|Down)$/.test(pressed) ||
      /^Control\+[ABDEFHKNOPTVY]$/.test(pressed))
  )
    return true;
  return /^Ctrl\+(Shift\+)?([ACVXYZ]|Backspace|Delete|Left|Right|Up|Down|Home|End|Enter)$/.test(pressed);
}

/**
 * Listens for the whole window. Commands marked `anywhere` are taken before the code editor or the
 * terminal sees the key. Everything else waits until nobody in between wanted it.
 */
export function startKeys(allowed: (command: Command) => boolean = () => true): () => void {
  const handle = (event: KeyboardEvent, early: boolean) => {
    if (event.defaultPrevented || event.isComposing) return;
    const pressed = pressedKeys(event);
    const command = commandFor(pressed);
    if (!command || Boolean(command.anywhere) !== early || !allowed(command)) return;
    const { target } = event;
    // A dialog or menu has the floor until it's closed. The command box makes way for itself.
    const open = target instanceof Element && target.closest(HAS_THE_FLOOR);
    if (open && !(command.anywhere && open.matches('[data-command-box]'))) return;
    if (!early && on(target, TYPING) && pressed.some(writesText)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && !command.repeats) return;
    void runCommand(command);
  };
  const early = (event: KeyboardEvent) => handle(event, true);
  const late = (event: KeyboardEvent) => handle(event, false);
  addEventListener('keydown', early, { capture: true });
  addEventListener('keydown', late);
  return () => {
    removeEventListener('keydown', early, { capture: true });
    removeEventListener('keydown', late);
  };
}

/**
 * The shortcuts that are different on a Mac, all in one place. Everywhere else in the code, shortcuts are
 * written the Windows way. On a Mac `Ctrl` reads as Command, `Alt` is Option, and `Control` is the key
 * that Windows doesn't have.
 *
 * Three reasons to be in here: macOS uses the keys itself (F11, Cmd+H, Cmd+`), a Mac's keyboard doesn't
 * have them (Page Up), or everyone on a Mac knows others for it (Cmd+G finds the next one).
 */

/** Goes before `BY_KEYS`. For commands whose keys mean something else in another command. */
const BY_COMMAND: Record<string, string> = {
  'view.fullscreen': 'Ctrl+Control+F',
  'view.focus': 'Ctrl+Control+Shift+F',
  // Option with an arrow moves by words in every text on a Mac.
  'go.back': 'Ctrl+Control+Left',
  'go.forward': 'Ctrl+Control+Right',
  'tab.next': 'Ctrl+Shift+]',
  'tab.previous': 'Ctrl+Shift+[',
  'tab.down': 'Ctrl+Control+Down',
  'tab.up': 'Ctrl+Control+Up',
  'editor.fold': 'Ctrl+Alt+[',
  'editor.unfold': 'Ctrl+Alt+]',
  // Option+Command+W closes every window on a Mac. This sits with Cmd+J and Shift+Cmd+J, the right side.
  'watch.show': 'Ctrl+Alt+J',
};

const BY_KEYS: Record<string, string> = {
  // Command with Tab or ` switches between apps and windows, so these keep the real Control.
  'Ctrl+Tab': 'Control+Tab',
  'Ctrl+Shift+Tab': 'Control+Shift+Tab',
  'Ctrl+`': 'Control+`',
  'Ctrl+Shift+`': 'Control+Shift+`',
  // Command+H hides the app.
  'Ctrl+H': 'Ctrl+Alt+F',
  F3: 'Ctrl+G',
  'Shift+F3': 'Ctrl+Shift+G',
  'Ctrl+G': 'Control+G',
  'Ctrl+Shift+G': 'Control+Shift+G',
  // F11 shows the desktop. These three are what browsers use for steps on a Mac.
  F10: "Ctrl+'",
  F11: 'Ctrl+;',
  'Shift+F11': 'Ctrl+Shift+;',
  // The key that says "delete" on a Mac is Backspace, and the Finder wants Command with it.
  Delete: 'Ctrl+Backspace',
};

/** What a shortcut that's written the Windows way is on a Mac. */
export function macKeysFor(keys: string, id = ''): string {
  const other = BY_COMMAND[id] ?? BY_KEYS[keys];
  if (other) return other;
  // Option with a letter, a digit or a sign writes a character: Option+N starts an ñ.
  return /^Alt\+(Shift\+)?.$/.test(keys) ? `Ctrl+${keys}` : keys;
}

/** What macOS does itself, in every app or in the menu every app has. */
const TAKEN = new Set([
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Ctrl+`',
  'Ctrl+Shift+`',
  'Ctrl+Space',
  'Ctrl+Alt+Space',
  'Ctrl+Control+Space',
  'Control+Space',
  'Control+Alt+Space',
  'Ctrl+H',
  'Ctrl+Alt+H',
  'Ctrl+M',
  'Ctrl+Alt+M',
  'Ctrl+Q',
  'Ctrl+Shift+Q',
  'Ctrl+Alt+Shift+Q',
  'Ctrl+Control+Q',
  'Ctrl+Alt+W',
  'Ctrl+Alt+D',
  'Ctrl+Control+D',
  'Ctrl+Alt+Escape',
  'Ctrl+Shift+3',
  'Ctrl+Shift+4',
  'Ctrl+Shift+5',
  'Ctrl+Shift+6',
  'Ctrl+Shift+/',
  'Control+Left',
  'Control+Right',
  'Control+Up',
  'Control+Down',
  'F11',
  'Shift+F11',
]);
export const takenByMac = (keys: string): boolean => TAKEN.has(keys);
/** Option with a key that writes: the app would lose a character. */
export const writesOnMac = (keys: string): boolean => /^Alt\+(Shift\+)?(.|Space)$/.test(keys);

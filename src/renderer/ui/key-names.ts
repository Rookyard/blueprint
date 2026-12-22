/** How keys are shown and said. `Ctrl+Shift+P` stays that on Windows and becomes ⇧⌘P on a Mac. */
import { isMac } from '../../shared/system';

/** Apple's own order for keys that are held. */
const HELD = ['Control', 'Alt', 'Shift', 'Ctrl'];
const SIGNS: Record<string, string> = {
  Control: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Ctrl: '⌘',
  Enter: '↩',
  Tab: '⇥',
  Backspace: '⌫',
  Delete: '⌦',
  Escape: 'esc',
  Esc: 'esc',
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  PageUp: '⇞',
  PageDown: '⇟',
  Home: '↖',
  End: '↘',
};
const ALOUD: Record<string, string> = {
  Alt: 'Option',
  Ctrl: 'Command',
  Enter: 'Return',
  Backspace: 'Delete',
  Delete: 'Forward Delete',
  Esc: 'Escape',
  Left: 'Left Arrow',
  Right: 'Right Arrow',
  Up: 'Up Arrow',
  Down: 'Down Arrow',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};
const ARIA: Record<string, string> = {
  Ctrl: isMac ? 'Meta' : 'Control',
  Esc: 'Escape',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  '+': 'Plus',
};

/** The keys one by one, in the order this system writes them. The plus key itself comes last: `Ctrl++`. */
function partsOf(keys: string): string[] {
  const parts = keys.endsWith('+') ? [...keys.slice(0, -1).split('+').filter(Boolean), '+'] : keys.split('+');
  if (!isMac) return parts;
  return [...HELD.filter((key) => parts.includes(key)), ...parts.filter((key) => !HELD.includes(key))];
}
/** What's printed on each key. */
export const keySigns = (keys: string): string[] =>
  isMac ? partsOf(keys).map((key) => SIGNS[key] ?? key) : partsOf(keys);
/** For a sentence: "Ctrl+V pastes", "⌘V pastes". */
export const keysInWords = (keys: string): string => keySigns(keys).join(isMac ? '' : '+');
/** For someone who listens: "Shift Command P". */
export const keysAloud = (keys: string): string =>
  partsOf(keys)
    .map((key) => ALOUD[key] ?? key)
    .join(' ');
/** The way `aria-keyshortcuts` wants them. */
export const ariaKeys = (keys: string): string =>
  partsOf(keys)
    .map((key) => ARIA[key] ?? key)
    .join('+');
/** Ctrl+click opens beside or follows a link. On a Mac that's Command, because Control is a right click. */
export const CTRL_CLICK = isMac ? '⌘-click' : 'Ctrl+click';

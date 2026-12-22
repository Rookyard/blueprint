// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../state/settings';
import { withoutDoubles } from './commands';
import { heldKeys, keysOf, normalKeys, pressedKeys, startKeys, writesText } from './keys';
import { type Command, registerCommands } from './registry';

const press = (key: string, code: string, held = '') => ({
  key,
  code,
  ctrlKey: held.includes('c'),
  shiftKey: held.includes('s'),
  altKey: held.includes('a'),
  metaKey: held.includes('m'),
  getModifierState: (name: string) => name === 'AltGraph' && held.includes('g'),
});

describe('writing shortcuts down', () => {
  it('has one form for every way to write the same keys', () => {
    expect(normalKeys('shift + ctrl + p')).toBe('Ctrl+Shift+P');
    expect(normalKeys('Cmd+p')).toBe('Ctrl+P');
    expect(normalKeys('Ctrl++')).toBe('Ctrl+=');
    expect(normalKeys('Alt+ArrowLeft')).toBe('Alt+Left');
    expect(normalKeys('f11')).toBe('F11');
    expect(normalKeys('Ctrl+`')).toBe('Ctrl+`');
    expect(normalKeys('Hyper+P')).toBeNull();
    expect(normalKeys('')).toBeNull();
  });
});

describe('reading a key press on any keyboard', () => {
  it('goes by the letter on the key', () => {
    expect(pressedKeys(press('p', 'KeyP', 'c'))).toEqual(['Ctrl+P']);
    expect(pressedKeys(press('P', 'KeyP', 'cs'))).toEqual(['Ctrl+Shift+P']);
    // On a French board the key in Q's place writes "a", and that's what the person pressed.
    expect(pressedKeys(press('a', 'KeyQ', 'c'))).toEqual(['Ctrl+A']);
  });
  it('goes by place when the key writes another alphabet', () => {
    expect(pressedKeys(press('з', 'KeyP', 'c'))).toContain('Ctrl+P');
    expect(pressedKeys(press('ω', 'KeyV', 'c'))).toContain('Ctrl+V');
  });
  it('finds digits and signs that sit elsewhere', () => {
    expect(pressedKeys(press('&', 'Digit1', 'c'))).toContain('Ctrl+1');
    expect(pressedKeys(press('Dead', 'Backquote', 'c'))).toEqual(['Ctrl+`']);
    expect(pressedKeys(press('+', 'BracketRight', 'c'))).toContain('Ctrl+=');
    expect(pressedKeys(press('+', 'Equal', 'cs'))).toContain('Ctrl+=');
    expect(pressedKeys(press('+', 'NumpadAdd', 'c'))).toContain('Ctrl+=');
  });
  it('leaves AltGr and the Windows key alone', () => {
    expect(pressedKeys(press('ą', 'KeyA', 'cag'))).toEqual([]);
    expect(pressedKeys(press('e', 'KeyE', 'm'))).toEqual([]);
    expect(pressedKeys(press('Control', 'ControlLeft', 'c'))).toEqual([]);
  });
  it('lets Windows write characters by number, like Alt and 0233 for é', () => {
    expect(pressedKeys(press('2', 'Numpad2', 'a'))).toEqual([]);
    // Without number lock the same keys are arrows, and Alt+Left would go back.
    expect(pressedKeys(press('ArrowLeft', 'Numpad4', 'a'))).toEqual([]);
    expect(pressedKeys(press('2', 'Digit2', 'a'))).toEqual(['Alt+2']);
    expect(pressedKeys(press('0', 'Numpad0', 'c'))).toEqual(['Ctrl+0']);
  });
});

describe('choosing new keys', () => {
  it('waits for a key that is not only held', () => {
    expect(heldKeys(press('Control', 'ControlLeft', 'c'))).toEqual({ keys: 'Ctrl', complete: false });
    expect(heldKeys(press('Shift', 'ShiftLeft', 'cs'))).toEqual({ keys: 'Ctrl+Shift', complete: false });
  });
  it('writes keys the way commands do', () => {
    expect(heldKeys(press('P', 'KeyP', 'cs')).keys).toBe('Ctrl+Shift+P');
    expect(heldKeys(press('<', 'Comma', 'cs')).keys).toBe('Ctrl+Shift+,');
    expect(heldKeys(press('!', 'Digit1', 'cs')).keys).toBe('Ctrl+Shift+1');
    expect(heldKeys(press('ArrowLeft', 'ArrowLeft', 'a')).keys).toBe('Alt+Left');
    expect(heldKeys(press('+', 'Equal', 'cs')).keys).toBe('Ctrl+Shift+=');
    expect(heldKeys(press('a', 'KeyQ', 'c')).keys).toBe('Ctrl+A');
    expect(heldKeys(press('F6', 'F6')).keys).toBe('F6');
  });
  it('never offers keys that would not work afterwards', () => {
    expect(heldKeys(press('€', 'KeyE', 'cag')).complete).toBe(false);
    expect(heldKeys(press('e', 'KeyE', 'm')).complete).toBe(false);
    for (const event of [press('<', 'Comma', 'cs'), press('з', 'KeyP', 'c'), press('&', 'Digit1', 'c')]) {
      expect(pressedKeys(event)).toContain(heldKeys(event).keys);
    }
  });
});

it('knows which keys belong to a text field', () => {
  for (const keys of ['A', 'Shift+A', 'Enter', 'Ctrl+C', 'Ctrl+Left', 'Ctrl+Shift+Z', 'Backspace']) {
    expect(writesText(keys), keys).toBe(true);
  }
  for (const keys of ['Ctrl+W', 'Ctrl+S', 'F2', 'Escape', 'Alt+1', 'Ctrl+Shift+F']) {
    expect(writesText(keys), keys).toBe(false);
  }
});

describe('running commands', () => {
  const ran = vi.fn();
  let stop = () => {};
  const command = (id: string, keys: string, more = {}) => ({
    id,
    title: id,
    group: 'Test',
    keys,
    run: () => ran(id),
    ...more,
  });
  registerCommands(
    command('close', 'Ctrl+W'),
    command('box', 'Ctrl+P', { anywhere: true }),
    command('letter', 'X'),
    command('hidden', 'Ctrl+H', { when: () => false }),
    command('broken', 'Ctrl+Q', {
      when: () => {
        throw new Error('no');
      },
    }),
    command('undo', 'Ctrl+Z'),
  );
  const type = (target: Element, key: string, code: string, ctrlKey = true, more = {}) => {
    const event = new KeyboardEvent('keydown', {
      key,
      code,
      ctrlKey,
      bubbles: true,
      cancelable: true,
      ...more,
    });
    target.dispatchEvent(event);
    return event;
  };
  beforeEach(() => {
    ran.mockClear();
    document.body.innerHTML =
      '<input id="field"><div id="code"></div><div role="dialog"><button id="inside"></button></div>';
    stop = startKeys();
  });
  afterEach(() => {
    stop();
    useSettings.setState({ keys: {} });
  });
  const at = (id: string) => document.getElementById(id) as HTMLElement;

  it('runs the command and keeps the browser out of it', () => {
    expect(type(document.body, 'w', 'KeyW').defaultPrevented).toBe(true);
    expect(ran).toHaveBeenCalledWith('close');
  });
  it('lets a text field keep its own keys', () => {
    type(at('field'), 'x', 'KeyX', false);
    type(at('field'), 'z', 'KeyZ');
    expect(ran).not.toHaveBeenCalled();
    type(at('field'), 'w', 'KeyW');
    expect(ran).toHaveBeenCalledWith('close');
    type(document.body, 'x', 'KeyX', false);
    expect(ran).toHaveBeenCalledWith('letter');
  });
  it('waits for the editor, except for keys that work anywhere', () => {
    const code = at('code');
    code.addEventListener('keydown', (e) => e.preventDefault());
    type(code, 'w', 'KeyW');
    expect(ran).not.toHaveBeenCalled();
    type(code, 'p', 'KeyP');
    expect(ran).toHaveBeenCalledWith('box');
  });
  it('leaves dialogs in peace', () => {
    type(at('inside'), 'w', 'KeyW');
    type(at('inside'), 'p', 'KeyP');
    expect(ran).not.toHaveBeenCalled();
  });
  it('skips commands that cannot run now, and survives one that breaks', () => {
    type(document.body, 'h', 'KeyH');
    type(document.body, 'q', 'KeyQ');
    expect(ran).not.toHaveBeenCalled();
  });
  it('follows the person: changed, turned off, or taken from another command', () => {
    useSettings.setState({ keys: { close: 'Ctrl+E', letter: null } });
    type(document.body, 'w', 'KeyW');
    type(document.body, 'x', 'KeyX', false);
    expect(ran).not.toHaveBeenCalled();
    type(document.body, 'e', 'KeyE');
    expect(ran).toHaveBeenLastCalledWith('close');
    useSettings.setState({ keys: { letter: 'Ctrl+W' } });
    type(document.body, 'w', 'KeyW');
    expect(ran).toHaveBeenLastCalledWith('letter');
    expect(keysOf(command('letter', 'X'), { letter: null })).toBeNull();
    expect(keysOf(command('letter', 'shift+ctrl+x'), {})).toBe('Ctrl+Shift+X');
    expect(keysOf(command('letter', 'X'), { letter: 'alt+x' })).toBe('Alt+X');
  });
  it('makes one command per thing, and lends an area the reach it forgot', () => {
    const theirs = command('terminal.toggle', 'Ctrl+`') as Command;
    const bare = { ...command('notes.open', ''), keys: undefined } as Command;
    registerCommands(theirs, bare, command('editor.goToLine', 'Ctrl+G'));
    const kept = withoutDoubles([
      command('frame.terminal', 'Ctrl+`', { anywhere: true }),
      command('frame.notes', 'Alt+3'),
      command('frame.line', 'Ctrl+G'),
      command('frame.chat', 'Ctrl+Shift+J'),
      command('tab.next', 'Ctrl+PageDown'),
    ]);
    expect(kept.map((c) => c.id)).toEqual(['frame.chat', 'tab.next']);
    expect(theirs.anywhere).toBe(true);
    expect(bare.keys).toBe('Alt+3');
    const code = at('code');
    code.addEventListener('keydown', (e) => e.stopPropagation());
    type(code, '`', 'Backquote');
    expect(ran).toHaveBeenCalledExactlyOnceWith('terminal.toggle');
  });
  it('does not repeat while a key is held', () => {
    type(document.body, 'w', 'KeyW', true, { repeat: true });
    expect(ran).not.toHaveBeenCalled();
  });
});

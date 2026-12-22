import { describe, expect, it } from 'vitest';
import { findClashes, heldKeys, isChanged, keysOf, tidyKeys, whyNot } from './keys';

const press = (key: string, code: string, held = '') => ({
  key,
  code,
  ctrlKey: held.includes('c'),
  altKey: held.includes('a'),
  shiftKey: held.includes('s'),
  metaKey: false,
  getModifierState: (name: string) => name === 'AltGraph' && held.includes('g'),
});

describe('tidyKeys', () => {
  it.each([
    ['ctrl + shift+p', 'Ctrl+Shift+P'],
    ['Shift+Ctrl+P', 'Ctrl+Shift+P'],
    ['Alt+ArrowLeft', 'Alt+Left'],
    ['Ctrl++', 'Ctrl+='],
    ['Ctrl+,', 'Ctrl+,'],
    ['ctrl+`', 'Ctrl+`'],
    ['f11', 'F11'],
    ['Ctrl+pageup', 'Ctrl+PageUp'],
  ])('%s is %s', (from, to) => expect(tidyKeys(from)).toBe(to));
});

describe('heldKeys', () => {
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
    expect(heldKeys(press('F6', 'F6')).keys).toBe('F6');
  });
  it("doesn't take AltGr, which writes characters", () => {
    expect(heldKeys(press('ś', 'KeyS', 'cag')).complete).toBe(false);
  });
  it('follows the letter on the key, not its place', () => {
    expect(heldKeys(press('a', 'KeyQ', 'c')).keys).toBe('Ctrl+A');
  });
});

it('refuses keys people need for typing or Windows needs for itself', () => {
  expect(whyNot('P')).toMatch(/Ctrl or Alt/);
  expect(whyNot('Shift+P')).toMatch(/Ctrl or Alt/);
  expect(whyNot('Ctrl+C')).toMatch(/Windows/);
  expect(whyNot('Alt+F4')).toMatch(/Windows/);
  for (const fine of ['Ctrl+Shift+C', 'Alt+P', 'F6', 'Shift+F6', 'Ctrl+,']) expect(whyNot(fine)).toBeNull();
});

describe('own keys', () => {
  const save = { id: 'save', keys: 'Ctrl+S' };
  const close = { id: 'close', keys: 'Ctrl+W' };
  const plain = { id: 'plain' };
  it('takes the own choice first, and null turns a shortcut off', () => {
    expect(keysOf(save, {})).toBe('Ctrl+S');
    expect(keysOf(save, { save: 'Alt+S' })).toBe('Alt+S');
    expect(keysOf(save, { save: null })).toBeNull();
    expect(keysOf(plain, {})).toBeNull();
  });
  it('knows what was really changed', () => {
    expect(isChanged(save, {})).toBe(false);
    expect(isChanged(save, { save: 'ctrl+s' })).toBe(false);
    expect(isChanged(save, { save: null })).toBe(true);
    expect(isChanged(plain, { plain: 'Alt+P' })).toBe(true);
  });
  it('finds clashes, whoever caused them', () => {
    expect(findClashes([save, close, plain], {}).size).toBe(0);
    const clashes = findClashes([save, close, plain], { plain: 'ctrl+w' });
    expect(clashes.get('close')).toEqual({ others: [plain], meant: false });
    expect(clashes.get('plain')).toEqual({ others: [close], meant: false });
    expect(clashes.has('save')).toBe(false);
    expect(findClashes([save, close], { save: null, close: null }).size).toBe(0);
  });
  it('knows keys that are shared on purpose, until the person changes one', () => {
    const inFile = { id: 'find.file', keys: 'Ctrl+F', when: () => true };
    const inBlueprint = { id: 'find.box', keys: 'Ctrl+F', when: () => false };
    expect(findClashes([inFile, inBlueprint], {}).get('find.box')?.meant).toBe(true);
    expect(findClashes([inFile, { ...inBlueprint, when: undefined }], {}).get('find.box')?.meant).toBe(false);
    const other = { id: 'other', keys: 'Ctrl+G', when: () => true };
    expect(findClashes([inFile, other], { other: 'Ctrl+F' }).get('other')?.meant).toBe(false);
  });
});

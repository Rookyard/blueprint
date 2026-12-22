import { describe, expect, it } from 'vitest';
import { findClashes, isChanged, whyNot } from './keys';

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

import { describe, expect, test } from 'vitest';
import {
  cleanRoot,
  driveOf,
  folderNameProblem,
  isTooLong,
  type KnownPlaces,
  nameOf,
  rootKey,
  tooBroad,
} from './project-paths';

const clean = (input: string) => cleanRoot(input, 'win32');
const key = (input: string) => rootKey(clean(input), 'win32');

describe('on Windows', () => {
  test('one folder has one key, however it is written', () => {
    const spellings = [
      'C:\\Users\\Sam\\Code\\kettle',
      'C:\\Users\\Sam\\Code\\kettle\\',
      'c:\\users\\sam\\code\\KETTLE',
      'C:/Users/Sam/Code/kettle/',
      'C:\\Users\\Sam\\Code\\other\\..\\kettle',
      '\\\\?\\C:\\Users\\Sam\\Code\\kettle',
      '"C:\\Users\\Sam\\Code\\kettle"',
    ];
    expect(new Set(spellings.map(key)).size).toBe(1);
    expect(key('\\\\nas\\code\\kettle\\')).toBe(key('\\\\?\\UNC\\NAS\\code\\kettle'));
  });

  test('drives and shares keep their shape', () => {
    expect(clean('d:')).toBe('D:\\');
    expect(clean('D:\\')).toBe('D:\\');
    expect(nameOf(clean('D:'), 'win32')).toBe('D:');
    expect(driveOf('D:\\a\\b', 'win32')).toBe('D:');
    expect(driveOf('\\\\nas\\code\\a', 'win32')).toBe('\\\\nas\\code');
  });

  test('refuses an address that depends on where a program was started', () => {
    for (const input of ['', '   ', 'kettle', '..\\kettle', '\\kettle', 'C:kettle']) {
      expect(() => clean(input), input).toThrow(/full address/);
    }
  });

  test('asks first for places that are far more than one project', () => {
    const places: KnownPlaces = {
      home: 'C:\\Users\\Sam',
      named: [{ name: 'Documents', path: 'C:\\Users\\Sam\\OneDrive\\Documents' }],
      system: ['C:\\WINDOWS', 'C:\\Program Files'],
    };
    const ask = (input: string) => tooBroad(clean(input), places, 'win32');
    expect(ask('C:')).toMatch(/whole C: drive/);
    expect(ask('c:\\users\\sam\\')).toMatch(/home folder/);
    expect(ask('C:\\Users')).toMatch(/everyone/);
    expect(ask('C:\\Users\\Sam\\OneDrive\\documents')).toMatch(/Documents/);
    expect(ask('C:\\Windows\\System32')).toMatch(/system/);
    expect(ask('\\\\nas\\code')).toMatch(/network share/);
    expect(ask('C:\\Users\\Sam\\code')).toBeNull();
    expect(ask('C:\\Program Files Of Mine\\app')).toBeNull();
    expect(ask('\\\\nas\\code\\kettle')).toBeNull();
  });

  test('knows when an address is too long for other programs', () => {
    expect(isTooLong(`C:\\${'a'.repeat(100)}`, 'win32')).toBe(false);
    expect(isTooLong(`C:\\${'a\\'.repeat(130)}`, 'win32')).toBe(true);
    expect(isTooLong(`/${'a/'.repeat(130)}`, 'linux')).toBe(false);
  });
});

test('elsewhere, letter case matters and trailing slashes do not', () => {
  expect(rootKey(cleanRoot('/home/sam/Code/', 'linux'), 'linux')).toBe('/home/sam/Code');
  expect(rootKey('/home/sam/code', 'linux')).not.toBe(rootKey('/home/sam/Code', 'linux'));
  expect(cleanRoot('/', 'linux')).toBe('/');
});

test('folder names follow the Windows rules', () => {
  for (const good of ['kettle', 'My project 2', 'übung', '日本語', 'v1.2', 'console', '.config']) {
    expect(folderNameProblem(good), good).toBeNull();
  }
  for (const bad of ['', 'a/b', 'a\\b', 'what?', 'tab\t', 'end.', 'end ', 'CON', 'nul.txt', 'com1', '..']) {
    expect(folderNameProblem(bad), bad).not.toBeNull();
  }
});

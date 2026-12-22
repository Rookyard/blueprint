import { describe, expect, it } from 'vitest';
import { settingsSchema } from '../../../shared';
import { fitName, NAME_LENGTH, tidyName } from './name';

describe('names', () => {
  it('keeps names in any language as they are', () => {
    for (const name of [
      'Sam',
      'José María',
      '王小明',
      'Ólöf Ýr',
      'سلمى',
      'Nguyễn Ánh',
      '🦊',
      "D'Arcy-Jones",
    ]) {
      expect(tidyName(name)).toBe(name);
    }
  });
  it('never cuts an emoji or an accent in half', () => {
    const family = '👨‍👩‍👧‍👦';
    const long = family.repeat(6);
    const kept = fitName(long);
    expect(kept.length).toBeLessThanOrEqual(NAME_LENGTH);
    expect(kept.length % family.length).toBe(0);
    const accents = 'e\u0301'.repeat(40);
    expect(fitName(accents).endsWith('\u0301')).toBe(true);
  });
  it('turns pasted lines into one', () => {
    expect(tidyName('  Sam\n\tfrom   work  ')).toBe('Sam from work');
    expect(tidyName(' \n ')).toBe('');
  });
  it('always fits what the settings accept', () => {
    for (const text of ['x'.repeat(400), '👩🏽‍🚀'.repeat(30), `${' '.repeat(60)}Sam`, 'ab '.repeat(30)]) {
      expect(() => settingsSchema.parse({ name: tidyName(text) })).not.toThrow();
    }
  });
});

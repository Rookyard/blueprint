import { afterEach, describe, expect, it } from 'vitest';
import { dateFormat, setDateHabits } from './dates';

const at = new Date(2026, 11, 3, 14, 5);
const clock = dateFormat({ hour: 'numeric', minute: '2-digit' });
const day = dateFormat({ weekday: 'long', month: 'short', day: 'numeric' });
/** Newer browsers put a narrow space before PM. */
const say = (format: typeof clock) => format.format(at).replace(/\s/g, ' ');

afterEach(() => setDateHabits({}));

describe('times and dates', () => {
  it('writes them like the computer does, in English words', () => {
    setDateHabits({ region: 'en-US' });
    expect([say(clock), say(day)]).toEqual(['2:05 PM', 'Thursday, Dec 3']);
    setDateHabits({ region: 'en-GB' });
    expect([say(clock), say(day)]).toEqual(['14:05', 'Thursday 3 Dec']);
    setDateHabits({ region: 'nl-NL' });
    expect([say(clock), say(day)]).toEqual(['14:05', 'Thursday, 3 Dec']);
    // There's no English for France in the browser, and the hours still have to be right.
    setDateHabits({ region: 'fr-FR' });
    expect(say(clock)).toBe('14:05');
    expect(say(day)).toContain('Thursday');
  });
  it('believes someone who picked other hours than their region uses', () => {
    setDateHabits({ region: 'en-US', hours24: true });
    expect(say(clock)).toBe('14:05');
    setDateHabits({ region: 'en-GB', hours24: false });
    expect(say(clock).toLowerCase()).toBe('2:05 pm');
  });
  it('copes with a region it has never heard of', () => {
    setDateHabits({ region: 'not a region' });
    expect(say(clock)).toMatch(/05/);
  });
});

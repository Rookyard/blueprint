import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../../shared';
import { type DayHours, nextLook, skyFor, toClock, toMinutes } from './clock';
import { watchSky } from './sky-clock';

const hours = defaultSettings().appearance.hours;
const at = (text: string) => skyFor(new Date(`2026-12-22T${text}:00`), hours);

describe('skyFor', () => {
  it('changes exactly when each part starts', () => {
    expect([at('05:29'), at('05:30')]).toEqual(['night', 'sunrise']);
    expect([at('08:59'), at('09:00')]).toEqual(['sunrise', 'day']);
    expect([at('16:59'), at('17:00')]).toEqual(['day', 'sunset']);
    expect([at('20:29'), at('20:30')]).toEqual(['sunset', 'night']);
  });
  it('stays night across midnight', () => {
    expect([at('23:59'), at('00:00'), at('03:00')]).toEqual(['night', 'night', 'night']);
  });
  it('works for people who live at night', () => {
    const late: DayHours = { sunrise: '14:00', day: '16:00', sunset: '23:30', night: '02:00' };
    const sky = (text: string) => skyFor(new Date(`2026-12-22T${text}:00`), late);
    expect([sky('01:59'), sky('02:00'), sky('13:59'), sky('14:00'), sky('23:45'), sky('00:10')]).toEqual([
      'sunset',
      'night',
      'night',
      'sunrise',
      'sunset',
      'sunset',
    ]);
  });
  it('copes with two parts that start together', () => {
    const same: DayHours = { ...hours, sunrise: '09:00' };
    expect(['sunrise', 'day']).toContain(skyFor(new Date('2026-12-22T09:00:00'), same));
    expect(skyFor(new Date('2026-12-22T08:59:00'), same)).toBe('night');
  });
});

describe('nextLook', () => {
  it('waits for the next part when it is close, and never more than a minute', () => {
    expect(nextLook(new Date('2026-12-22T08:59:30.000'), hours)).toBe(30_020);
    expect(nextLook(new Date('2026-12-22T12:00:00.000'), hours)).toBe(60_000);
    expect(nextLook(new Date('2026-12-22T09:00:00.000'), hours)).toBe(60_000);
  });
  it('crosses midnight', () => {
    const early: DayHours = { ...hours, sunrise: '00:00' };
    expect(nextLook(new Date('2026-12-22T23:59:59.000'), early)).toBe(1020);
  });
});

it('turns minutes into a clock and back', () => {
  expect(toClock(toMinutes('07:45'))).toBe('07:45');
  expect(toClock(24 * 60 + 5)).toBe('00:05');
  expect(toClock(-15)).toBe('23:45');
});

describe('watchSky', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = zone;
  });
  const run = (start: string) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(start));
    const seen: string[] = [];
    const stop = watchSky(hours, (sky) => {
      if (sky !== seen.at(-1)) seen.push(sky);
    });
    return { seen, stop };
  };

  it('goes through a whole day by itself', () => {
    const { seen, stop } = run('2026-12-22T00:00:00');
    vi.advanceTimersByTime(24 * 3600_000);
    expect(seen).toEqual(['night', 'sunrise', 'day', 'sunset', 'night']);
    stop();
    vi.advanceTimersByTime(24 * 3600_000);
    expect(seen).toHaveLength(5);
  });
  it('changes within a second of the hour', () => {
    const { seen } = run('2026-12-22T08:30:10');
    vi.advanceTimersByTime(29 * 60_000 + 49_000);
    expect(seen).toEqual(['sunrise']);
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual(['sunrise', 'day']);
  });
  it('is right again within a minute of waking up, when timers slept too', () => {
    const { seen } = run('2026-12-22T16:00:00');
    vi.setSystemTime(new Date('2026-12-23T06:00:00'));
    vi.advanceTimersByTime(60_000);
    expect(seen).toEqual(['day', 'sunrise']);
  });
  it('follows the wall clock when daylight saving starts and ends', () => {
    process.env.TZ = 'America/Chicago';
    // Clocks jump from 2:00 to 3:00 on this night, so sunrise comes an hour of waiting sooner.
    const spring = run('2027-03-14T05:00:00Z');
    expect(new Date().getHours()).toBe(23);
    vi.advanceTimersByTime(5.5 * 3600_000 - 1000);
    expect(spring.seen).toEqual(['night']);
    vi.advanceTimersByTime(2000);
    expect(spring.seen).toEqual(['night', 'sunrise']);
    spring.stop();
    const autumn = run('2027-11-07T05:00:00Z');
    expect(new Date().getHours()).toBe(0);
    vi.advanceTimersByTime(6.5 * 3600_000 - 1000);
    expect(autumn.seen).toEqual(['night']);
    vi.advanceTimersByTime(2000);
    expect(autumn.seen).toEqual(['night', 'sunrise']);
  });
  it('notices a flight to another time zone', () => {
    process.env.TZ = 'America/New_York';
    const { seen } = run('2026-12-22T15:00:00Z');
    process.env.TZ = 'Asia/Tokyo';
    vi.advanceTimersByTime(60_000);
    expect(seen).toEqual(['day', 'night']);
  });
});

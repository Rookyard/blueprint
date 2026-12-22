import { expect, test } from 'vitest';
import {
  allLines,
  dayOfYear,
  fits,
  freshMemory,
  type HomeMemory,
  type HomeMoment,
  localDay,
  nextGreeting,
  say,
  stillTrue,
} from './greetings';

const around = { name: 'Sam', projects: 5, agents: 2 };
/** Tuesday 22 December 2026, unless told otherwise. */
const at = (hour: number, minute = 0, day = '2026-12-22') => {
  const date = new Date(`${day}T00:00:00`);
  date.setHours(hour, minute);
  return date;
};
const moment = (now: Date, rest: Partial<HomeMoment> = {}): HomeMoment => ({
  now,
  away: 60,
  arriving: false,
  visitsToday: 1,
  projects: 5,
  agents: 2,
  ...rest,
});
const sayable = (now: Date, rest?: Partial<HomeMoment>) =>
  allLines.filter((one) => fits(one, moment(now, rest))).map((one) => say(one, 'Sam').text);
/** The same numbers every run. */
const dice = (seed = 1) => {
  let n = seed;
  return () => {
    n = (n * 16807) % 2147483647;
    return n / 2147483647;
  };
};
const returningToday = (now: Date): HomeMemory => ({
  ...freshMemory(),
  day: localDay(now),
  lastOn: now.getTime() - 60_000,
  visitsToday: 1,
});

test('there are plenty of lines, and no two are the same', () => {
  expect(allLines.filter((one) => !one.about).length).toBeGreaterThan(60);
  expect(new Set(allLines.map((one) => one.text)).size).toBe(allLines.length);
});

test('every line works with and without a name', () => {
  for (const one of allLines) {
    expect(one.text.split('{name}').length, one.text).toBe(2);
    for (const text of [say(one, 'Sam').text, say(one, '').text, say(one, '   ').text]) {
      expect(text, one.text).not.toMatch(/\{|\}|undefined|^[ ,.!?]| [,.!?]|,,|,$|, ?[.!?]| {2}/);
      expect(text, one.text).toMatch(/^[\p{Lu}İ]/u);
      expect(text.length, one.text).toBeLessThanOrEqual(62);
    }
    expect(say(one, '').text).not.toContain('Sam');
  }
});

test('names are said as they are written', () => {
  const one = allLines.find((l) => l.text === 'Welcome, {name}');
  if (!one) throw new Error('missing');
  expect(say(one, '  Ana  María ').text).toBe('Welcome, Ana María');
  expect(say(one, '$& {name}').text).toBe('Welcome, $& {name}');
});

test('nothing breaks the house rules', () => {
  for (const { text } of allLines) {
    expect(text).not.toMatch(/[—–]|\p{Extended_Pictographic}/u);
    expect(text).not.toMatch(
      /been gone|missed you|long time|finally|where were you|sleep|tired|get some rest|\bAI\b/i,
    );
  }
});

test('every hour has the right words for it', () => {
  for (let hour = 0; hour < 24; hour++) {
    const lines = sayable(at(hour, 30)).join('\n');
    const has = (words: RegExp) => words.test(lines);
    expect(has(/Good morning|^Morning/m), `morning at ${hour}`).toBe(hour >= 4 && hour < 12);
    expect(has(/Good afternoon/), `afternoon at ${hour}`).toBe(hour >= 12 && hour < 18);
    expect(has(/Good evening, /), `evening at ${hour}`).toBe(hour >= 18 && hour < 23);
    expect(has(/Tad late/), `late at ${hour}`).toBe(hour >= 23 || hour < 4);
    expect(has(/Buenos días|Bom dia|Kalimera/), `buenos días at ${hour}`).toBe(hour >= 5 && hour < 12);
    expect(has(/Buenas noches/), `buenas noches at ${hour}`).toBe(hour >= 21);
    expect(has(/Whole day/), `whole day at ${hour}`).toBe(hour >= 5 && hour < 10);
    expect(has(/Bonjour/), `bonjour at ${hour}`).toBe(hour >= 5 && hour < 18);
    expect(has(/tomorrow, Sam$/m) && has(/Technically/), `tomorrow at ${hour}`).toBe(hour < 3);
  }
  expect(sayable(at(3, 59)).join()).toContain('Tad late');
  expect(sayable(at(4, 0)).join()).not.toContain('Tad late');
});

test('a hello that names a time of day is only said then', () => {
  for (const one of allLines.filter((l) => /^Good (morning|afternoon|evening|day)/.test(l.about ?? ''))) {
    expect(one.hours, one.text).toBeDefined();
    const [from, to] = one.hours ?? [0, 0];
    const kind = /^Good (\w+)/.exec(one.about ?? '')?.[1];
    if (kind === 'morning') expect(from >= 5 && to <= 12, one.text).toBe(true);
    if (kind === 'afternoon') expect(from >= 12 && to <= 20, one.text).toBe(true);
    if (kind === 'evening') expect(from >= 17 && to <= 24, one.text).toBe(true);
    if (kind === 'day') expect(from >= 6 && to <= 18, one.text).toBe(true);
  }
});

test('days are named on the day itself', () => {
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  for (let d = 1; d <= 7; d++) {
    const now = at(13, 0, `2026-06-0${d}`);
    const today = names[now.getDay()];
    for (const text of sayable(now)) {
      for (const name of names) {
        if (text === 'Thursday, Sam. Practically Friday.') continue;
        if (name !== today) expect(text).not.toContain(name);
      }
    }
  }
  expect(sayable(at(9, 0, '2026-02-13')).join()).toContain('Friday the 13th');
  expect(sayable(at(9, 0, '2026-02-12')).join()).not.toContain('Friday the 13th');
  expect(sayable(at(9, 0, '2028-02-29')).join()).toContain('extra day');
  expect(sayable(at(9, 0, '2026-12-31')).join()).toContain('Last day of the year');
  expect(sayable(at(9)).join()).not.toMatch(/year|256|pi day/);
});

test('day 256 is 13 September, or the 12th in a leap year', () => {
  expect(dayOfYear(at(12, 0, '2026-01-01'))).toBe(1);
  expect(dayOfYear(at(23, 59, '2026-09-13'))).toBe(256);
  expect(dayOfYear(at(0, 1, '2028-09-12'))).toBe(256);
});

test('lines about the town and agents need a town and agents', () => {
  const none = sayable(at(14), { projects: 0, agents: 0 }).join();
  expect(none).not.toMatch(/Where were we|one more building|skyline|agents|hands/);
  expect(none).toContain('empty lot');
  expect(sayable(at(14)).join()).not.toContain('empty lot');
  // The horizon holds nine buildings, so a tenth has no room there.
  expect(sayable(at(14), { projects: 8 }).join()).toContain('one more building');
  expect(sayable(at(14), { projects: 9 }).join()).not.toContain('one more building');
  expect(sayable(at(14), { projects: 1 }).join()).toContain('one house');
  expect(sayable(at(14), { projects: 2 }).join()).not.toContain('one house');
});

test('the first visit says welcome, and the first line of a day is a simple one', () => {
  const now = at(9);
  const welcome = nextGreeting(now, true, freshMemory(), around, dice());
  expect(welcome.greeting.text).toBe('Welcome, Sam');
  for (let seed = 1; seed < 40; seed++) {
    const next = nextGreeting(at(9, 0, '2026-12-23'), true, welcome.memory, around, dice(seed));
    expect(['Good morning, Sam!', 'Morning, Sam']).toContain(next.greeting.text);
    expect(next.memory.visitsToday).toBe(1);
  }
  const year = nextGreeting(at(0, 10, '2027-01-01'), true, welcome.memory, around, dice());
  expect(year.greeting.text).toBe('Happy new year, Sam!');
});

test('coming back is only mentioned on arrival', () => {
  const now = at(14);
  const back = /quick|Forget|already|Welcome back|we're back|again|Round two/;
  const said = (arriving: boolean) =>
    Array.from(
      { length: 80 },
      (_, seed) => nextGreeting(now, arriving, returningToday(now), around, dice(seed + 1)).greeting.text,
    ).filter((text) => back.test(text)).length;
  expect(said(true)).toBeGreaterThan(20);
  expect(said(false)).toBe(0);
});

test('there is always a next time to come back', () => {
  const now = at(14);
  let memory = returningToday(now);
  const roll = dice(5);
  const said = Array.from({ length: 200 }, () => {
    const next = nextGreeting(now, true, { ...memory, visitsToday: 1 }, around, roll);
    memory = { ...next.memory, lastOn: now.getTime() - 60_000 };
    return next.greeting.text;
  });
  expect(said.slice(150).some((text) => /quick|Forget|already/.test(text))).toBe(true);
});

test('no line repeats until all that fit have had their turn', () => {
  const now = at(23, 15);
  const roll = dice(7);
  let memory = returningToday(now);
  const total = new Set<string>();
  const said: string[] = [];
  for (let i = 0; i < 400; i++) {
    const next = nextGreeting(now, false, memory, around, roll);
    memory = next.memory;
    if (total.has(next.greeting.id)) {
      // The pool ran out here: everything sayable was said, and this isn't the line before.
      expect(total.size).toBeGreaterThan(60);
      expect(next.greeting.id).not.toBe(said.at(-1));
      return;
    }
    total.add(next.greeting.id);
    said.push(next.greeting.id);
  }
  throw new Error('the pool never ran out');
});

test('the kinds of lines are mixed', () => {
  const now = at(10);
  const roll = dice(3);
  let memory = returningToday(now);
  let hellos = 0;
  for (let i = 0; i < 40; i++) {
    const next = nextGreeting(now, false, memory, around, roll);
    memory = next.memory;
    if (next.greeting.about) hellos++;
  }
  expect(hellos).toBeGreaterThan(3);
  expect(hellos).toBeLessThan(22);
});

test('a clock that was set back does no harm', () => {
  const memory = { ...returningToday(at(20)), lastOn: at(20).getTime() };
  expect(nextGreeting(at(9), true, memory, around, dice()).greeting.text).not.toBe('');
});

test('a line left on the screen is noticed when it stops being true', () => {
  expect(stillTrue('Good morning, {name}!', at(11, 59))).toBe(true);
  expect(stillTrue('Good morning, {name}!', at(12))).toBe(false);
  expect(stillTrue('Tad late, {name}?', at(9))).toBe(false);
  expect(stillTrue('Happy Friday, {name}!', at(9, 0, '2026-12-25'))).toBe(true);
  expect(stillTrue('Happy Friday, {name}!', at(0, 1, '2026-12-26'))).toBe(false);
  expect(stillTrue('Welcome back, {name}', at(9))).toBe(true);
  expect(stillTrue('Opening something else', at(9))).toBe(true);
});

/**
 * What the home screen says. Pure: the same moment, memory and dice always give the same line.
 *
 * Rules for a new line:
 * - True whenever it can show. "Good morning" needs morning hours, "Friday" needs a Friday.
 * - Warm, a little dry, never cute about someone's habits, health or absence.
 * - `{name}` sits where a comma can hold it. The version without a name is made by leaving it out,
 *   or written by hand as the second entry when that doesn't read well.
 */

/** Everything a line may depend on. */
export interface HomeMoment {
  now: Date;
  /** Minutes since the home screen was last on. Null on the very first visit. */
  away: number | null;
  /** This is the first line after coming in, not a later one in the shuffle. */
  arriving: boolean;
  /** Counts this visit. */
  visitsToday: number;
  projects: number;
  agents: number;
}
export interface Greeting {
  id: string;
  text: string;
  /** What a hello in another language means. */
  about?: string;
}

/** From one hour to another, half hours as .5. The end is left out, and it may run past midnight. */
type Hours = readonly [from: number, to: number];
interface Line {
  text: string;
  bare?: string;
  about?: string;
  hours?: Hours;
  when?: (moment: HomeMoment) => boolean;
}
type Words = string | [named: string, bare: string];

const line = (words: Words, rest: Omit<Line, 'text' | 'bare'> = {}): Line =>
  Array.isArray(words) ? { text: words[0], bare: words[1], ...rest } : { text: words, ...rest };
const during = (hours: Hours, ...list: Words[]) => list.map((words) => line(words, { hours }));
const when = (test: (moment: HomeMoment) => boolean, ...list: Words[]) =>
  list.map((words) => line(words, { when: test }));

const MORNING: Hours = [5, 12];
const AFTERNOON: Hours = [12, 18];
const EVENING: Hours = [18, 23];
const LATE: Hours = [23, 4];

/** The first line of a day. Nothing clever before someone has sat down. */
const simple: Line[] = [
  ...during([4, 12], 'Good morning, {name}!', 'Morning, {name}'),
  ...during(AFTERNOON, 'Good afternoon, {name}', 'Afternoon, {name}!'),
  ...during(EVENING, 'Good evening, {name}', 'Evening, {name}!'),
  ...during(LATE, 'Hello, {name}', 'Hi there, {name}'),
];
const firstEver: Line[] = [line('Welcome, {name}')];

const byTheClock: Line[] = [
  ...during([4, 6], 'Early start, {name}?', 'Is it late or early, {name}?'),
  ...during([5, 9], "The day's still blank, {name}", 'Before the inbox wakes up, {name}'),
  ...during([5, 10], 'Whole day ahead, {name}'),
  ...during(MORNING, 'Fresh page, {name}', 'Rise and refactor, {name}', [
    'Morning, {name}. What are we building?',
    'Morning. What are we building?',
  ]),
  ...during([11.75, 12.5], 'High noon, {name}', 'Halfway through the day, {name}'),
  ...during([13, 16], 'Plenty of day left, {name}', 'Good hour for a small fix, {name}'),
  ...during([15, 18], 'Second wind, {name}?', 'Time for one good idea, {name}'),
  ...during(
    EVENING,
    'Evening shift, {name}?',
    'Good evening for a side project, {name}',
    'One more idea before tomorrow, {name}?',
  ),
  ...during([20, 24], 'The quiet hours are the good ones, {name}'),
  ...during(
    LATE,
    'Tad late, {name}?',
    'Night owl hours, {name}',
    'Late shift, {name}?',
    'Just one more thing, {name}?',
  ),
  ...during([23.5, 1.5], 'Burning the midnight oil, {name}?'),
  ...during(
    [0, 3],
    "Technically it's tomorrow, {name}",
    'Bold hour to start something, {name}',
    "Past midnight, {name}. We'll call it today.",
  ),
];

const isDay =
  (...days: number[]) =>
  ({ now }: HomeMoment) =>
    days.includes(now.getDay());
const isDate = (month: number, date: number) => (moment: HomeMoment) =>
  moment.now.getMonth() === month - 1 && moment.now.getDate() === date;
/** 1 on New Year's Day. Counted in UTC so that a clock change can't lose an hour. */
export const dayOfYear = (now: Date): number =>
  Math.round(
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(now.getFullYear(), 0, 0)) /
      86_400_000,
  );

const byTheCalendar: Line[] = [
  line('New week, clean slate, {name}', { when: isDay(1), hours: [5, 14] }),
  line("Monday doesn't know what's coming, {name}", { when: isDay(1), hours: [5, 18] }),
  ...when(isDay(2), 'Tuesday, {name}. Quietly the best day.', "It's Tuesday, {name}. Anything goes."),
  ...when(isDay(3), 'Middle of the week, {name}. Nice view.'),
  ...when(isDay(4), 'Thursday, {name}. Practically Friday.'),
  ...when(isDay(5), 'Happy Friday, {name}!'),
  line('Friday deploys are for the brave, {name}', { when: isDay(5), hours: [12, 20] }),
  ...when(isDay(6), 'Saturday project, {name}?', "It's Saturday, {name}. Make something silly."),
  ...when(isDay(0), 'Sunday tinkering, {name}?', "It's Sunday, {name}. No deadlines in here."),
  ...when(
    ({ now }) => now.getDate() === 1 && now.getMonth() !== 0,
    ['New month, {name}. Turn the page.', 'New month. Turn the page.'],
  ),
  ...when(
    ({ now }) => now.getDate() === 13 && now.getDay() === 5,
    ['Friday the 13th, {name}. Good thing you can go back.', 'Friday the 13th. Good thing you can go back.'],
  ),
  ...when(isDate(12, 31), [
    'Last day of the year, {name}. Make it a good one.',
    'Last day of the year. Make it a good one.',
  ]),
  ...when(isDate(2, 29), 'A whole extra day, {name}. Spend it on something fun.'),
  ...when(isDate(3, 14), 'Happy pi day, {name}'),
  ...when(
    ({ now }) => dayOfYear(now) === 256,
    ['Day 256 of the year, {name}. A whole byte of days.', 'Day 256 of the year. A whole byte of days.'],
  ),
];
/** So much the point of the day that it replaces the simple first line. */
const newYear: Line[] = when(isDate(1, 1), 'Happy new year, {name}!');

const returning: Line[] = [
  ...when(({ away }) => away !== null && away < 3, 'That was quick, {name}', 'Forget something, {name}?', [
    'Back already, {name}? Good.',
    'Back already? Good.',
  ]),
  ...when(
    ({ away, visitsToday }) => away !== null && away >= 3 && visitsToday > 1,
    'Welcome back, {name}',
    "And we're back, {name}",
    'Hello again, {name}',
  ),
  line('We kept a light on, {name}', { when: ({ away }) => away !== null && away >= 120, hours: [18, 4] }),
  ...when(({ away, visitsToday }) => away !== null && away >= 20 && visitsToday === 2, 'Round two, {name}?'),
];

const anytime: Line[] = [
  line("It's always time to make something, {name}"),
  line('What are we making, {name}?'),
  line('Ready when you are, {name}'),
  line("Let's build something, {name}"),
  line('Got an idea, {name}?'),
  line('Big plans, {name}?'),
  line('Something new, {name}?'),
  line('Good to see you, {name}'),
  line(['Look who it is. Hi, {name}!', 'Look who it is. Hi!']),
  line('Small steps, tall buildings, {name}'),
  line(['Box, wire, box. You know the rest, {name}.', 'Box, wire, box. You know the rest.']),
  line(['Start messy, {name}. Tidy later.', 'Start messy. Tidy later.']),
  line(['Name it later, {name}. Start now.', 'Name it later. Start now.']),
  line('The first draft is allowed to be terrible, {name}'),
  line(['You can always go back, {name}. So go.', 'You can always go back. So go.']),
  line(['Undo exists, {name}. Be brave.', 'Undo exists. Be brave.']),
  line(['Tabs or spaces, {name}? Kidding.', 'Tabs or spaces? Kidding.']),
  line(['Hello, world. And hello, {name}.', 'Hello, world']),
  line('Works on my machine, {name}'),
  line('Follow the wires, {name}'),
  line([
    "Naming things is hard, {name}. You've got a good one.",
    'Naming things is hard. Making them is fun.',
  ]),
  line('Semicolons optional, {name}'),
  line("What's the smallest version of it, {name}?"),
  line('Measure twice, ship once, {name}'),
  line('The best line is the one you delete, {name}'),
  line('What if it just worked, {name}?'),
  line('Pull up a chair, {name}'),
  line(['Make it work, {name}. Then make it nice.', 'Make it work. Then make it nice.']),
  line('The error message is trying to help, {name}'),
  line('Someone has to build it, {name}. Might as well be you.'),
  line('Future you says thanks for the comments, {name}'),
  line('Draw it first, {name}'),
  ...when(
    ({ projects }) => projects === 0,
    "There's an empty lot out there, {name}",
    'What goes up first, {name}?',
  ),
  ...when(({ projects }) => projects <= 1, 'Every town starts with one house, {name}'),
  ...when(({ projects }) => projects > 0, 'Where were we, {name}?'),
  // The horizon holds nine.
  ...when(({ projects }) => projects > 0 && projects < 9, "There's room for one more building, {name}"),
  ...when(
    ({ projects }) => projects >= 4,
    'The town is coming along, {name}',
    "That's quite a skyline, {name}",
  ),
  ...when(({ agents }) => agents > 0, 'Your agents are all ears, {name}'),
  ...when(({ agents }) => agents > 1, 'Many hands, {name}. Just say where.'),
];

/** Hellos from around the world, in Latin letters because that's what the typeface can say well. */
const hello = (text: string, about: string, hours?: Hours): Line => ({
  text: `${text}, {name}`,
  about,
  hours,
});
const hellos: Line[] = [
  hello('Bonjour', 'Hello in French', [5, 18]),
  hello('Salut', 'Hi in French and in Romanian'),
  hello('Bonsoir', 'Good evening in French', [18, 24]),
  hello('Hola', 'Hello in Spanish'),
  hello('Buenos días', 'Good morning in Spanish', [5, 12]),
  hello('Buenas tardes', 'Good afternoon in Spanish', [13, 19.5]),
  hello('Buenas noches', 'Good evening in Spanish', [21, 24]),
  hello('Olá', 'Hello in Portuguese'),
  hello('Bom dia', 'Good morning in Portuguese', [5, 12]),
  hello('Boa tarde', 'Good afternoon in Portuguese', [12.5, 18]),
  hello('Boa noite', 'Good evening in Portuguese', [19, 24]),
  hello('Ciao', 'Hi in Italian'),
  hello('Buongiorno', 'Good morning in Italian', [5, 12]),
  hello('Buonasera', 'Good evening in Italian', [18, 23]),
  hello('Bon dia', 'Good morning in Catalan', [5, 12]),
  hello('Kaixo', 'Hello in Basque'),
  hello('Hallo', 'Hello in German and in Dutch'),
  hello('Moin', 'Hello in northern Germany, at any hour'),
  hello('Servus', 'Hi in Bavaria and Austria'),
  hello('Guten Morgen', 'Good morning in German', [5, 10.5]),
  hello('Guten Abend', 'Good evening in German', [18, 23]),
  hello('Goedemorgen', 'Good morning in Dutch', [5, 12]),
  hello('Goedemiddag', 'Good afternoon in Dutch', [12.5, 18]),
  hello('Goedenavond', 'Good evening in Dutch', [18, 23]),
  hello('Hej', 'Hi in Swedish and in Danish'),
  hello('God morgon', 'Good morning in Swedish', [5, 10]),
  hello('God kväll', 'Good evening in Swedish', [18, 22.5]),
  hello('Hei', 'Hi in Norwegian and in Finnish'),
  hello('Huomenta', 'Good morning in Finnish', [5, 10]),
  hello('Hyvää iltaa', 'Good evening in Finnish', [18, 23]),
  hello('Góðan daginn', 'Good day in Icelandic', [6, 18]),
  hello('Tere', 'Hello in Estonian'),
  hello('Labas', 'Hi in Lithuanian'),
  hello('Cześć', 'Hi in Polish'),
  hello('Dzień dobry', 'Good day in Polish', [6, 18]),
  hello('Dobry wieczór', 'Good evening in Polish', [18, 23]),
  hello('Ahoj', 'Hi in Czech and in Slovak'),
  hello('Dobrý den', 'Good day in Czech', [8, 18]),
  hello('Szia', 'Hi in Hungarian'),
  hello('Jó reggelt', 'Good morning in Hungarian', [5, 9.5]),
  hello('Zdravo', 'Hi in Serbian and in Slovenian'),
  hello('Dobro jutro', 'Good morning in Croatian', [5, 10]),
  hello('Yia sou', 'Hi in Greek'),
  hello('Kalimera', 'Good morning in Greek', [5, 12]),
  hello('Kalispera', 'Good evening in Greek', [17, 23]),
  hello('Merhaba', 'Hello in Turkish'),
  hello('Günaydın', 'Good morning in Turkish', [5, 11]),
  hello('İyi akşamlar', 'Good evening in Turkish', [18, 23]),
  hello('Marhaba', 'Hello in Arabic'),
  hello('Shalom', 'Hello in Hebrew'),
  hello('Boker tov', 'Good morning in Hebrew', [5, 11]),
  hello('Namaste', 'Hello in Hindi'),
  hello('Nǐ hǎo', 'Hello in Mandarin'),
  hello("Zǎo'ān", 'Good morning in Mandarin', [5, 10]),
  hello('Ohayō', 'Good morning in Japanese', [5, 10.5]),
  hello('Konnichiwa', 'Hello in Japanese, by day', [11, 17]),
  hello('Konbanwa', 'Good evening in Japanese', [18, 23]),
  hello('Annyeong', 'Hi in Korean'),
  hello('Xin chào', 'Hello in Vietnamese'),
  hello('Sawasdee', 'Hello in Thai'),
  hello('Selamat pagi', 'Good morning in Indonesian', [5, 10.5]),
  hello('Selamat sore', 'Good afternoon in Indonesian', [15, 18]),
  hello('Selamat malam', 'Good evening in Indonesian', [19, 24]),
  hello('Kumusta', 'Hello in Tagalog'),
  hello('Magandang umaga', 'Good morning in Tagalog', [5, 11.5]),
  hello('Habari', 'Hello in Swahili'),
  hello('Sawubona', 'Hello in Zulu'),
  hello('Molo', 'Hello in Xhosa'),
  hello('Dumela', 'Hello in Setswana'),
  hello('Kia ora', 'Hello in Māori'),
  hello('Mōrena', 'Good morning in Māori', [5, 12]),
  hello('Aloha', 'Hello in Hawaiian'),
  hello('Talofa', 'Hello in Samoan'),
  hello('Bula', 'Hello in Fijian'),
  hello('Dia duit', 'Hello in Irish'),
  hello('Shwmae', 'Hi in Welsh'),
  hello('Bore da', 'Good morning in Welsh', [5, 12]),
  hello('Noswaith dda', 'Good evening in Welsh', [18, 23]),
  hello('Saluton', 'Hello in Esperanto'),
  hello("G'day", 'Hello in Australia', [6, 18]),
  hello('Howdy', 'Hello in Texas'),
  hello('Ahoy', 'Hello at sea'),
];

/** Lines are drawn kind by kind, so eighty hellos don't drown out the rest. */
const kinds = {
  calendar: { weight: 3, lines: byTheCalendar },
  clock: { weight: 4, lines: byTheClock },
  anytime: { weight: 5, lines: anytime },
  hello: { weight: 3, lines: hellos },
};
export const allLines: Line[] = [
  ...firstEver,
  ...newYear,
  ...simple,
  ...returning,
  ...Object.values(kinds).flatMap((kind) => kind.lines),
];

export function fits(one: Pick<Line, 'hours' | 'when'>, moment: HomeMoment): boolean {
  if (one.hours) {
    const hour = moment.now.getHours() + moment.now.getMinutes() / 60;
    const [from, to] = one.hours;
    if (from < to ? hour < from || hour >= to : hour < from && hour >= to) return false;
  }
  return one.when?.(moment) ?? true;
}

/** A line that names a time or a day stops being true when that's over. */
export function stillTrue(id: string, now: Date): boolean {
  const one = allLines.find((l) => l.text === id);
  if (!one) return true;
  const dated = byTheCalendar.includes(one) || newYear.includes(one);
  const moment = { now, away: null, arriving: false, visitsToday: 1, projects: 1, agents: 0 };
  return fits({ hours: one.hours, when: dated ? one.when : undefined }, moment);
}

export function say(one: Line, name: string): Greeting {
  const called = name.trim().replace(/\s+/g, ' ');
  const text = called
    ? one.text.replace('{name}', () => called)
    : (one.bare ?? one.text.replace(/,? \{name\}/, ''));
  return { id: one.text, text, about: one.about };
}

/** Remembered between visits, on this computer only. */
export interface HomeMemory {
  /** Local date of the last line, `2026-12-22`. */
  day: string | null;
  /** When the home screen was last on, in milliseconds. */
  lastOn: number | null;
  visitsToday: number;
  /** Lines used since their pool was last full. */
  seen: string[];
}
export const freshMemory = (): HomeMemory => ({ day: null, lastOn: null, visitsToday: 0, seen: [] });
export const localDay = (now: Date): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

export interface Surroundings {
  name: string;
  projects: number;
  agents: number;
}
/** The next line to show, and what to remember about it. */
export function nextGreeting(
  now: Date,
  arriving: boolean,
  memory: HomeMemory,
  around: Surroundings,
  dice: () => number = Math.random,
): { greeting: Greeting; memory: HomeMemory } {
  const today = localDay(now);
  const newDay = memory.day !== today;
  const visitsToday = (newDay ? 0 : memory.visitsToday) + (arriving ? 1 : 0);
  const away = memory.lastOn === null ? null : Math.max(0, (now.getTime() - memory.lastOn) / 60_000);
  const moment: HomeMoment = { ...around, now, arriving, visitsToday, away };

  const pick = (lines: Line[]) => lines[Math.min(lines.length - 1, Math.floor(dice() * lines.length))];
  const matching = (lines: Line[]) => lines.filter((one) => fits(one, moment));
  const done = (one: Line, seen: string[]) => ({
    greeting: say(one, around.name),
    memory: { day: today, lastOn: now.getTime(), visitsToday, seen: [...seen, one.text] },
  });

  if (arriving && newDay) {
    const first = memory.lastOn === null ? firstEver : matching(newYear).length ? newYear : matching(simple);
    const one = pick(first) ?? simple[0];
    if (one) return done(one, memory.seen);
  }
  if (arriving) {
    const back = matching(returning);
    const fresh = back.filter((one) => !memory.seen.includes(one.text));
    const one = pick(fresh.length > 0 ? fresh : back);
    if (one && dice() < 0.6) {
      const others = fresh.length > 0 ? [] : back.map((l) => l.text);
      return done(
        one,
        memory.seen.filter((id) => !others.includes(id)),
      );
    }
  }

  let { seen } = memory;
  let open = Object.values(kinds).map(({ weight, lines }) => ({ weight, lines: matching(lines) }));
  const unseen = () =>
    open
      .map(({ weight, lines }) => ({ weight, lines: lines.filter((one) => !seen.includes(one.text)) }))
      .filter(({ lines }) => lines.length > 0);
  let choices = unseen();
  if (choices.length === 0) {
    // Every line that fits this moment had its turn. Start over, but not with the one on screen.
    const last = seen.at(-1);
    const pool = new Set(open.flatMap(({ lines }) => lines.map((one) => one.text)));
    seen = seen.filter((id) => !pool.has(id) || id === last);
    choices = unseen();
  }
  open = choices;
  let roll = dice() * open.reduce((sum, { weight }) => sum + weight, 0);
  for (const { weight, lines } of open) {
    roll -= weight;
    const one = pick(lines);
    if (one && (roll < 0 || open.at(-1)?.lines === lines)) return done(one, seen);
  }
  return done(simple.at(-1) ?? line('Hello, {name}'), seen);
}

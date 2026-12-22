/**
 * Times and dates the way this computer writes them: 2:14 PM or 14:14, Dec 3 or 3 Dec. The words in
 * them stay English, because the rest of the app is.
 */
export interface DateHabits {
  /** The region the computer uses for dates and times, like `nl-NL`. */
  region?: string;
  /** Someone can pick 24 hours in a region that uses 12, or the other way round. */
  hours24?: boolean;
}

let locale: string | undefined;
let hourCycle: 'h12' | 'h23' | undefined;
let round = 0;

export function setDateHabits({ region, hours24 }: DateHabits): void {
  round++;
  locale = undefined;
  hourCycle = undefined;
  try {
    if (region) {
      const theirs = new Intl.Locale(region);
      locale = theirs.region ? `en-${theirs.region}` : 'en';
      const used = new Intl.DateTimeFormat(region, { hour: 'numeric' }).resolvedOptions().hourCycle;
      hourCycle = used === 'h23' || used === 'h24' ? 'h23' : 'h12';
    }
  } catch {
    // Not a name anyone knows, so the browser's own habits count.
  }
  if (hours24 !== undefined) hourCycle = hours24 ? 'h23' : 'h12';
}

/** Like `Intl.DateTimeFormat`, and it follows the computer. Fine to make once and keep. */
export function dateFormat(options: Intl.DateTimeFormatOptions): { format(date: Date): string } {
  let made: { round: number; format: Intl.DateTimeFormat } | null = null;
  const hasTime = options.hour !== undefined || options.timeStyle !== undefined;
  return {
    format(date) {
      if (made?.round !== round)
        made = {
          round,
          format: new Intl.DateTimeFormat(locale, { ...options, ...(hasTime && { hourCycle }) }),
        };
      return made.format.format(date);
    },
  };
}

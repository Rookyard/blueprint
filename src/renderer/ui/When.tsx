import { useEffect, useState } from 'react';
import type { IsoTime } from '../../shared';
import { Tooltip } from './Tooltip';

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayAndYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'medium' });

/** "just now", "12 min ago", "2:14 PM", "Yesterday, 2:14 PM", "Dec 3, 2:14 PM". */
export function sayWhen(at: IsoTime, now = new Date()): string {
  const date = new Date(at);
  const minutes = (now.getTime() - date.getTime()) / 60_000;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${Math.floor(minutes)} min ago`;
  if (date.toDateString() === now.toDateString()) return clock.format(date);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${clock.format(date)}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return `${(sameYear ? day : dayAndYear).format(date)}, ${clock.format(date)}`;
}

/** A time that keeps itself current, with the exact moment on hover. */
export function When({ at, className }: { at: IsoTime; className?: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Tooltip text={full.format(new Date(at))}>
      <time dateTime={at} className={className}>
        {sayWhen(at, now)}
      </time>
    </Tooltip>
  );
}

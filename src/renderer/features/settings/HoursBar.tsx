import { CloudSun, type Icon, Moon, Sun, SunHorizon } from '@phosphor-icons/react';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import type { SkyThemeId } from '../../../shared';
import { useSettings } from '../../state/settings';
import { DAY_MINUTES, partsOfDay, toClock, toDate, toMinutes } from '../../styles/clock';
import { useSky } from '../../styles/sky-clock';
import { themes } from '../../styles/themes';
import { dateFormat } from '../../ui';
import { save } from './Row';
import css from './Settings.module.css';

const STEP = 15;
const ICONS: Record<SkyThemeId, Icon> = { sunrise: SunHorizon, day: Sun, sunset: CloudSun, night: Moon };
const clock = dateFormat({ hour: 'numeric', minute: '2-digit' });
const say = (minutes: number) => clock.format(toDate(toClock(minutes)));
const around = (minutes: number) => ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

/** Keeps a post between its neighbours, going around midnight when it has to. */
export function between(wanted: number, before: number, after: number): number {
  const room = around(after - before);
  const from = around(wanted - before);
  // On the wrong side: whichever neighbour is closer.
  if (from > room) return around(from - room < DAY_MINUTES - from ? after - STEP : before + STEP);
  return around(before + Math.max(STEP, Math.min(room - STEP, from)));
}

/** The day from midnight to midnight, with a post where each part begins. */
export function HoursBar() {
  const hours = useSettings((s) => s.appearance.hours);
  const bar = useRef<HTMLDivElement>(null);
  const now = useSky(hours);
  const parts = partsOfDay(hours);
  const last = parts[parts.length - 1] ?? { id: 'night' as const, start: 0 };
  // The part that runs through midnight shows at both ends.
  const stretches = [
    ...(parts[0]?.start ? [{ id: last.id, start: 0, end: parts[0].start }] : []),
    ...parts.map((part, i) => ({ ...part, end: parts[i + 1]?.start ?? DAY_MINUTES })),
  ];

  const move = (id: SkyThemeId, wanted: number) => {
    const index = parts.findIndex((p) => p.id === id);
    const before = parts[(index + parts.length - 1) % parts.length];
    const after = parts[(index + 1) % parts.length];
    if (!before || !after) return;
    const start = toClock(between(Math.round(wanted / STEP) * STEP, before.start, after.start));
    if (start !== hours[id]) save({ appearance: { hours: { [id]: start } } });
  };
  const onKeyDown = (id: SkyThemeId, start: number) => (e: KeyboardEvent) => {
    const step = {
      ArrowLeft: -STEP,
      ArrowDown: -STEP,
      ArrowRight: STEP,
      ArrowUp: STEP,
      PageDown: -60,
      PageUp: 60,
    }[e.key];
    if (!step) return;
    e.preventDefault();
    move(id, start + step);
  };
  const onPointerMove = (id: SkyThemeId) => (e: PointerEvent<HTMLElement>) => {
    const box = bar.current?.getBoundingClientRect();
    if (!box || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const share = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    move(id, Math.min(DAY_MINUTES - STEP, share * DAY_MINUTES));
  };

  return (
    <div className={css.hours}>
      <div className={css.bar} ref={bar}>
        {stretches.map(({ id, start, end }) => {
          const { sky, colors } = themes[id];
          return (
            <span
              key={`${id} ${start}`}
              className={css.stretch}
              style={{
                left: `${(start / DAY_MINUTES) * 100}%`,
                width: `${((end - start) / DAY_MINUTES) * 100}%`,
                background: sky.bands[id === 'sunset' ? 1 : 2],
                color: colors.frameInk,
              }}
            />
          );
        })}
        <NowMark />
        {parts.map(({ id, start }) => (
          <div
            key={id}
            role="slider"
            tabIndex={0}
            className={css.post}
            style={{ left: `${(start / DAY_MINUTES) * 100}%` }}
            aria-label={`${themes[id].name} starts`}
            aria-valuemin={0}
            aria-valuemax={DAY_MINUTES - STEP}
            aria-valuenow={start}
            aria-valuetext={say(start)}
            onKeyDown={onKeyDown(id, start)}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              e.currentTarget.focus();
            }}
            onPointerMove={onPointerMove(id)}
          />
        ))}
      </div>
      <ul className={css.legend}>
        {parts.map(({ id }) => {
          const Glyph = ICONS[id];
          return (
            <li key={id} data-now={id === now}>
              <Glyph size={16} aria-hidden="true" />
              <span>{themes[id].name}</span>
              <time>{say(toMinutes(hours[id]))}</time>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const minutesNow = () => new Date().getHours() * 60 + new Date().getMinutes();
function NowMark() {
  const [now, setNow] = useState(minutesNow);
  useEffect(() => {
    const timer = setInterval(() => setNow(minutesNow()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className={css.now} style={{ left: `${(now / DAY_MINUTES) * 100}%` }} aria-hidden="true">
      now
    </span>
  );
}

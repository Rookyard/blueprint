import { Check } from '@phosphor-icons/react';
import { RadioGroup } from 'radix-ui';
import { type PointerEvent, useEffect, useId, useRef } from 'react';
import { SKY_THEME_IDS, type SkyThemeId, THEME_IDS, type ThemeId } from '../../../shared';
import { useMotion } from '../../app/motion';
import { changeSettings, useSettings } from '../../state/settings';
import { toDate } from '../../styles/clock';
import { useSky } from '../../styles/sky-clock';
import { isFading, tryTheme } from '../../styles/ThemeProvider';
import { type Theme, themes } from '../../styles/themes';
import { cx, toastError } from '../../ui';
import css from './ThemePicker.module.css';
import { tinySky } from './tiny-sky';

type Choice = 'auto' | ThemeId;
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** Theme choice with live samples. Used in setup and in settings. */
export function ThemePicker({ size = 'normal' }: { size?: 'large' | 'normal' }) {
  const theme = useSettings((s) => s.appearance.theme);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (ms: number, then: () => void) => {
    clearTimeout(waiting.current);
    waiting.current = setTimeout(then, ms);
  };
  useEffect(() => {
    const follow = (e: globalThis.PointerEvent) => {
      mouse.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointermove', follow, { passive: true });
    return () => {
      window.removeEventListener('pointermove', follow);
      clearTimeout(waiting.current);
      tryTheme(null);
    };
  }, []);

  const choose = (next: Choice) => {
    clearTimeout(waiting.current);
    changeSettings({ appearance: { theme: next } }).then(() => tryTheme(null), toastError);
  };
  /**
   * Resting the mouse on a theme shows it on the whole app. Passing over it doesn't, and neither
   * does a mouse that was already lying there when the picker showed up.
   */
  const rest = (e: PointerEvent, id: ThemeId) => {
    const before = mouse.current;
    const moved = before !== null && (before.x !== e.clientX || before.y !== e.clientY);
    if (e.pointerType === 'mouse' && moved) later(420, () => tryTheme(id));
  };
  const leave = () => {
    // While the window fades, the browser says the mouse left everything. So look again afterwards.
    if (isFading()) {
      later(80, leave);
      return;
    }
    const { x, y } = mouse.current ?? { x: -1, y: -1 };
    if (!document.elementFromPoint(x, y)?.closest('[data-theme-choice]')) tryTheme(null);
  };

  return (
    <RadioGroup.Root
      className={cx(css.picker, css[size])}
      value={theme}
      onValueChange={(next) => choose(next as Choice)}
      aria-label="Theme"
    >
      <div className={css.grid}>
        <WholeDay chosen={theme === 'auto'} />
        {THEME_IDS.map((id) => (
          <OneTheme
            key={id}
            theme={themes[id]}
            chosen={theme === id}
            onPointerMove={(e) => rest(e, id)}
            onPointerLeave={() => later(120, leave)}
          />
        ))}
      </div>
    </RadioGroup.Root>
  );
}

function Words({ id, name, line, chosen }: { id: string; name: string; line: string; chosen: boolean }) {
  return (
    <span className={css.words}>
      <span className={css.name} id={`${id}-name`}>
        {name}
        {chosen && <Check size={13} weight="bold" aria-hidden="true" />}
      </span>
      <span className={css.line} id={`${id}-line`}>
        {line}
      </span>
    </span>
  );
}

function OneTheme({
  theme,
  chosen,
  ...pointer
}: {
  theme: Theme;
  chosen: boolean;
  onPointerMove: (e: PointerEvent) => void;
  onPointerLeave: () => void;
}) {
  const id = useId();
  return (
    <RadioGroup.Item
      value={theme.id}
      className={css.choice}
      data-theme-choice=""
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-line`}
      {...pointer}
    >
      <span className={css.window} aria-hidden="true">
        <Picture skies={[theme]} />
        <span className={css.app}>
          <TinyApp theme={theme} />
        </span>
      </span>
      <Words id={id} name={theme.name} line={theme.line} chosen={chosen} />
    </RadioGroup.Item>
  );
}

const day = SKY_THEME_IDS.map((id) => themes[id]);

/** All four skies in one strip. The app stands tallest in the part of the day it is now. */
function WholeDay({ chosen }: { chosen: boolean }) {
  const id = useId();
  const hours = useSettings((s) => s.appearance.hours);
  const now: SkyThemeId = useSky(hours);
  return (
    <RadioGroup.Item
      value="auto"
      className={cx(css.choice, css.day)}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-line`}
    >
      <span className={css.window} aria-hidden="true">
        <Picture skies={day} />
        <span className={css.parts}>
          {day.map((theme) => (
            <span key={theme.id} className={css.part} data-now={theme.id === now}>
              <span className={css.app}>
                <TinyApp theme={theme} />
              </span>
            </span>
          ))}
        </span>
      </span>
      <span className={css.times} aria-hidden="true">
        {SKY_THEME_IDS.map((part) => (
          <span key={part} data-now={part === now}>
            <span>{themes[part].name}</span>{' '}
            <span>{part === now ? 'now' : clock.format(toDate(hours[part]))}</span>
          </span>
        ))}
      </span>
      <Words
        id={id}
        name="Follow the time of day"
        line={`Changes by itself with your clock. It's ${themes[now].name.toLowerCase()} now.`}
        chosen={chosen}
      />
    </RadioGroup.Item>
  );
}

const DOT = 2;
/** The sky behind a small window. It moves a little, unless the person wants calm. */
function Picture({ skies }: { skies: Theme[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { calm, liveArt } = useMotion();
  const still = calm || !liveArt;
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d', { alpha: false });
    if (!element || !context) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      const width = Math.ceil(element.offsetWidth / DOT);
      const height = Math.ceil(element.offsetHeight / DOT);
      if (width < 2 || height < 2) return;
      element.width = width;
      element.height = height;
      const picture = tinySky(
        context,
        skies.map((t) => t.sky),
        width,
        height,
        skies.map((t) => t.id).join(),
      );
      picture.draw(0);
      if (still) return;
      const began = performance.now();
      timer = setInterval(() => {
        if (!document.hidden) picture.draw((performance.now() - began) / 1000);
      }, 160);
    };
    const watch = new ResizeObserver(start);
    watch.observe(element);
    return () => {
      watch.disconnect();
      clearInterval(timer);
    };
  }, [skies, still]);
  return <canvas ref={canvas} className={css.sky} />;
}

/** A corner of the IDE in a theme's own colors. */
function TinyApp({ theme: { colors: c, code } }: { theme: Theme }) {
  const line = (x: number, y: number, width: number, color: string) => (
    <rect key={`${x} ${y}`} x={x} y={y} width={width} height="2" fill={color} />
  );
  return (
    <svg viewBox="0 0 132 84" width="132" height="84" aria-hidden="true">
      <path d="M0 6a6 6 0 0 1 6-6h126v84H0z" fill={c.frame} />
      <path d="M0 84V6a6 6 0 0 1 6-6h126" fill="none" stroke={c.frameLine} />
      <rect x="6" y="6" width="4" height="4" fill={c.frameInk} />
      <rect x="3" y="15" width="25" height="7" rx="2" fill={c.frameActive} />
      {line(6, 17.5, 15, c.frameInk)}
      {line(6, 27, 18, c.frameInk2)}
      {line(6, 33, 12, c.frameInk2)}
      {line(6, 39, 16, c.frameInk2)}
      {line(6, 45, 10, c.frameInk2)}
      <path d="M32 18a4 4 0 0 1 4-4h96v70H32z" fill={c.panel} />
      <path d="M66 27h7v7h7" fill="none" stroke={c.accent} strokeWidth="1.5" />
      <TinyBox x={40} y={21} header={c.boxComponent} theme={c} />
      <TinyBox x={80} y={28} header={c.boxFunction} theme={c} />
      <rect x="32" y="49" width="100" height="1" fill={c.line} />
      {line(40, 55, 12, code.keyword)}
      {line(55, 55, 20, code.function)}
      {line(78, 55, 10, code.type)}
      {line(45, 61, 9, code.property)}
      {line(57, 61, 24, code.string)}
      {line(45, 67, 16, code.function)}
      {line(64, 67, 7, code.number)}
    </svg>
  );
}
function TinyBox({ x, y, header, theme }: { x: number; y: number; header: string; theme: Theme['colors'] }) {
  return (
    <g>
      <rect x={x} y={y} width="26" height="14" rx="2" fill={theme.panel} stroke={theme.line2} />
      <path d={`M${x} ${y + 6}v-4a2 2 0 0 1 2-2h22a2 2 0 0 1 2 2v4z`} fill={header} />
      <rect x={x + 4} y={y + 9} width="13" height="2" fill={theme.ink3} />
    </g>
  );
}

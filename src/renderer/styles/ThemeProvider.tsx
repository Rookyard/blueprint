/**
 * Decides which theme is on and puts it on the page.
 *
 * A change is one cross-fade of the finished picture (the browser's view transitions), not hundreds
 * of parts changing color at their own pace. Everything that reads the theme, code editors and
 * canvases included, has the new colors before the fade starts, so nothing flashes.
 */
import { createContext, type ReactNode, use, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { create } from 'zustand';
import type { ThemeId } from '../../shared';
import { useMedia, useMotion } from '../app/motion';
import { usePhase } from '../app/phase';
import { useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { useSky } from './sky-clock';
import { type Theme, themes, themeVariables, windowsContrast } from './themes';
import { fadeTitleBar } from './title-bar';

/** When the person picks a theme, and when the clock does it by itself. */
const PICKED_MS = 240;
const CLOCK_MS = 1600;
/** On while Windows has a contrast theme. */
const CONTRAST = '(forced-colors: active)';

interface ThemeContext {
  theme: Theme;
  /** Set while the theme follows the clock. */
  auto: boolean;
}
const Context = createContext<ThemeContext>({ theme: themes.day, auto: true });
export const useTheme = (): ThemeContext => use(Context);

const useTrying = create<{ id: ThemeId | null }>(() => ({ id: null }));
/** Shows a theme without choosing it. Null goes back to the chosen one. */
export const tryTheme = (id: ThemeId | null) => useTrying.setState({ id });

/** When the person last did anything, so the clock can wait for a quiet moment. */
let lastTouch = 0;
if (typeof window !== 'undefined') {
  for (const kind of ['keydown', 'pointermove', 'pointerdown', 'wheel']) {
    window.addEventListener(
      kind,
      () => {
        lastTouch = Date.now();
      },
      { capture: true, passive: true },
    );
  }
}
const QUIET_MS = 1500;
/** How long the latest change took, so the native title bar takes as long. */
let pace = PICKED_MS;
let fading = false;
/** The browser can't tell what the mouse is on while the picture fades. */
export const isFading = () => fading;

function paint(theme: Theme) {
  const root = document.documentElement;
  const theirs = typeof matchMedia === 'function' && matchMedia(CONTRAST).matches;
  const variables = theirs ? windowsContrast() : themeVariables(theme);
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
  root.style.colorScheme = theme.dark ? 'dark' : 'light';
  root.dataset.theme = theme.id;
}

/** Changes everything at once behind a fade. `commit` tells React. */
function change(theme: Theme, ms: number, commit: () => void) {
  const root = document.documentElement;
  pace = ms;
  const swap = () => {
    // Without this, every button would run its own hover fade from the old color to the new one.
    root.dataset.changing = '';
    paint(theme);
    flushSync(commit);
    root.getBoundingClientRect();
    delete root.dataset.changing;
  };
  if (ms === 0 || document.hidden || !document.startViewTransition) {
    swap();
    return;
  }
  root.style.setProperty('--theme-fade', `${ms}ms`);
  const fade = document.startViewTransition(swap);
  fading = true;
  const hurry = new AbortController();
  const listen = { capture: true, passive: true, signal: hurry.signal };
  // The page can't be clicked while it fades. So a click ends the fade and then counts anyway, and
  // the slow fade by the clock gets out of the way as soon as anyone moves.
  const click = (e: PointerEvent) => {
    if (e.button !== 0 || e.target !== root) return;
    fade.skipTransition();
    void fade.finished.then(() => {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      target?.closest<HTMLElement>('button, a, label, input, [role]')?.click();
    });
  };
  window.addEventListener('pointerdown', click, listen);
  if (ms > PICKED_MS) {
    for (const kind of ['keydown', 'pointermove', 'wheel'])
      window.addEventListener(kind, () => fade.skipTransition(), listen);
  }
  const over = () => {
    hurry.abort();
    if (latest === fade) fading = false;
  };
  latest = fade;
  fade.finished.then(over, over);
  // A newer change cuts an older one short, which is fine.
  for (const step of [fade.ready, fade.updateCallbackDone]) step.catch(() => {});
}
let latest: ViewTransition | null = null;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const choice = useSettings((s) => s.appearance.theme);
  const hours = useSettings((s) => s.appearance.hours);
  const scale = useSettings((s) => s.appearance.uiScale);
  const preview = useProject((s) => s.app.isPreview);
  const trying = useTrying((s) => s.id);
  const phase = usePhase((s) => s.phase);
  const { calm } = useMotion();
  const sky = useSky(hours);

  // A Windows contrast theme brings its own colors. The sky still needs a theme that fits them.
  const contrast = useMedia(CONTRAST);
  const dark = useMedia('(prefers-color-scheme: dark)');

  const auto = choice === 'auto' && !contrast;
  const wanted = contrast ? (dark ? 'contrast' : 'vellum') : (trying ?? (auto ? sky : (choice as ThemeId)));
  const [shown, setShown] = useState<ThemeId>(() => {
    paint(themes[wanted]);
    return wanted;
  });
  // When none of these changed, it was the clock.
  const ask = [trying, choice, contrast, dark, ...Object.values(hours)].join();
  const asked = useRef(ask);

  useEffect(() => {
    if (wanted === shown) {
      asked.current = ask;
      return;
    }
    const byItself = asked.current === ask;
    let timer: ReturnType<typeof setTimeout>;
    const go = () => {
      // The sky can wait until the person has finished their sentence. The clock can also go back.
      if (byItself && Math.abs(Date.now() - lastTouch) < QUIET_MS) timer = setTimeout(go, 500);
      else change(themes[wanted], calm ? 0 : byItself ? CLOCK_MS : PICKED_MS, () => setShown(wanted));
    };
    timer = setTimeout(go);
    return () => clearTimeout(timer);
  }, [wanted, shown, calm, ask]);

  const theme = themes[shown];
  // biome-ignore lint/correctness/useExhaustiveDependencies: Windows colors came or went
  useEffect(() => paint(theme), [contrast]);
  useEffect(() => {
    // The opening starts as one flat ink and colors the native window buttons itself.
    if (phase === 'opening') return;
    // They sit on the frame in the IDE, and on the top of the sky everywhere else.
    const background =
      phase === 'workspace' ? theme.colors.frame : (theme.sky.bands[0] ?? theme.colors.frame);
    fadeTitleBar({ background, symbols: theme.colors.frameInk }, calm ? 0 : pace);
    pace = PICKED_MS;
  }, [theme, phase, calm]);
  useEffect(() => {
    document.documentElement.dataset.motion = calm ? 'calm' : 'full';
  }, [calm]);
  useEffect(() => {
    // The desktop app zooms the real window (main/services/settings.ts). A web page can't.
    if (preview) document.documentElement.style.setProperty('zoom', scale === 1 ? '' : String(scale));
  }, [preview, scale]);

  const value = useMemo(() => ({ theme, auto }), [theme, auto]);
  return <Context value={value}>{children}</Context>;
}

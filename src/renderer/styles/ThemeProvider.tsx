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

let lastKey = 0;
/** How long the latest change took, so the native title bar takes as long. */
let pace = PICKED_MS;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => {
    lastKey = Date.now();
  });
}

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
  // A newer change cuts an older one short, which is fine.
  for (const step of [fade.ready, fade.finished, fade.updateCallbackDone]) step.catch(() => {});
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const choice = useSettings((s) => s.appearance.theme);
  const hours = useSettings((s) => s.appearance.hours);
  const scale = useSettings((s) => s.appearance.uiScale);
  const preview = useProject((s) => s.app.isPreview);
  const trying = useTrying((s) => s.id);
  const indoors = usePhase((s) => s.phase === 'workspace');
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
  const ask = [trying, choice, ...Object.values(hours)].join();
  const asked = useRef(ask);

  useEffect(() => {
    if (wanted === shown) {
      asked.current = ask;
      return;
    }
    const byItself = asked.current === ask;
    let timer: ReturnType<typeof setTimeout>;
    const go = () => {
      // The sky can wait until the person has finished their sentence.
      if (byItself && Date.now() - lastKey < 1200) timer = setTimeout(go, 600);
      else change(themes[wanted], calm ? 0 : byItself ? CLOCK_MS : PICKED_MS, () => setShown(wanted));
    };
    timer = setTimeout(go);
    return () => clearTimeout(timer);
  }, [wanted, shown, calm, ask]);

  const theme = themes[shown];
  // biome-ignore lint/correctness/useExhaustiveDependencies: Windows colors came or went
  useEffect(() => paint(theme), [contrast]);
  useEffect(() => {
    // The native window buttons sit on the frame in the IDE, and on the top of the sky elsewhere.
    const background = indoors ? theme.colors.frame : (theme.sky.bands[0] ?? theme.colors.frame);
    fadeTitleBar({ background, symbols: theme.colors.frameInk }, calm ? 0 : pace);
  }, [theme, indoors, calm]);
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

/** v0. Owned by the `themes` area. */
import { createContext, type ReactNode, use, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useMotion } from '../app/motion';
import { useSettings } from '../state/settings';
import { skyFor, type Theme, themes, themeVariables } from './themes';

interface ThemeContext {
  theme: Theme;
  /** Set while the theme follows the clock. */
  auto: boolean;
}
const Context = createContext<ThemeContext>({ theme: themes.day, auto: true });
export const useTheme = (): ThemeContext => use(Context);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const choice = useSettings((s) => s.appearance.theme);
  const hours = useSettings((s) => s.appearance.hours);
  const scale = useSettings((s) => s.appearance.uiScale);
  const { calm } = useMotion();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (choice !== 'auto') return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, [choice]);

  const id = choice === 'auto' ? skyFor(now, hours) : choice;
  const theme = themes[id];

  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(themeVariables(theme))) root.style.setProperty(name, value);
    root.style.colorScheme = theme.dark ? 'dark' : 'light';
    root.dataset.theme = theme.id;
    void api.app.setTitleBar({ background: theme.colors.frame, symbols: theme.colors.frameInk });
  }, [theme]);
  useEffect(() => {
    document.documentElement.dataset.motion = calm ? 'calm' : 'full';
  }, [calm]);
  useEffect(() => {
    document.documentElement.style.setProperty('zoom', scale === 1 ? '' : String(scale));
  }, [scale]);

  const value = useMemo(() => ({ theme, auto: choice === 'auto' }), [theme, choice]);
  return <Context value={value}>{children}</Context>;
}

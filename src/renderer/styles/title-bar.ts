import type { TitleBarColors } from '../../shared';
import { api } from '../api';
import { mix } from './color';

let current: TitleBarColors | null = null;
let timer: ReturnType<typeof setTimeout>;

/** The native window buttons can't cross-fade with the page, so they walk along with it in small steps. */
export function fadeTitleBar(to: TitleBarColors, ms: number): void {
  clearTimeout(timer);
  const from = current;
  const started = performance.now();
  const step = () => {
    const share = ms > 0 && from ? Math.min(1, (performance.now() - started) / ms) : 1;
    current =
      from && share < 1
        ? {
            background: mix(from.background, to.background, share),
            symbols: mix(from.symbols, to.symbols, share),
          }
        : to;
    void api.app.setTitleBar(current).catch(() => {});
    if (share < 1) timer = setTimeout(step, 30);
  };
  step();
}

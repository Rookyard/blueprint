/** The window that covers the whole screen the very first time. It knows only the film. */
import '@fontsource-variable/recursive/full.css';
import { createRoot } from 'react-dom/client';
import { PRODUCT } from '../shared';
import type { StageBridge } from '../shared/stage';
import { FirstOpening } from './features/opening/first/FirstOpening';
import { themeFor } from './features/opening/first/theme';

const { stage } = window as unknown as { stage?: StageBridge };
if (!stage) throw new Error("The preload script didn't run.");

let ready = false;
let skip = () => {};
stage.on((word) => {
  if (word === 'ready') ready = true;
  else skip();
});

const { screen, window: place, appearance } = await stage.info();
document.title = PRODUCT.name;
const asks = (query: string) => matchMedia(query).matches;
const calm =
  appearance.motion === 'calm' ||
  !appearance.liveArt ||
  (appearance.motion === 'system' && asks('(prefers-reduced-motion: reduce)'));
const contrast = asks('(forced-colors: active)')
  ? asks('(prefers-color-scheme: dark)')
    ? 'dark'
    : 'light'
  : null;

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <FirstOpening
      theme={themeFor(appearance, new Date(), contrast)}
      calm={calm}
      place={() => {
        // The interface scale also counts for this page, so its pixels may not be the system's.
        const k = innerWidth / screen.width;
        const { x, y, width, height, corner } = place;
        return { x: x * k, y: y * k, width: width * k, height: height * k, corner: corner * k };
      }}
      ready={() => ready}
      onPlaying={(how) => {
        skip = how;
        stage.tell('playing');
      }}
      onCovered={() => stage.tell('covered')}
      onLanding={() => stage.tell('landing')}
      onGone={() => stage.tell('gone')}
    />,
  );

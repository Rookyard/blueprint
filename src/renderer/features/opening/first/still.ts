/** The very first start without movement: the finished picture comes up over the desktop, stays, and goes. */
import { ink } from '../../../field/dots';
import { type Options, type Playing, TOWN } from './film';
import { drawLine, hangName, type Line } from './name';

const COMES = 900;
const STAYS = 2600;
const GOES = 900;
const SKIPS = 260;

export function playStill(
  { field, theme, name, ready, onCovered, onLanding, onGone }: Options,
  picture: HTMLElement,
): Playing {
  let line: Line | null = null;
  let size = 0;
  let over = false;
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const later = (run: () => void, ms: number) => void timers.push(setTimeout(run, ms));
  const color = ink(theme.colors.frameInk);
  field.setProjects(TOWN);
  field.setSky(theme.sky);
  field.growTown(0);
  field.setLayer({
    draw: ({ dots }) => {
      if (size !== dots.data.length) line = null;
      size = dots.data.length;
      line ??= hangName(field, name, theme.sky.sunHeight);
      if (line) drawLine(dots, line, 0, line.length + 99, () => color);
    },
  });
  const fade = (to: number, ms: number) => {
    const from = getComputedStyle(picture).opacity;
    picture.style.opacity = String(to);
    picture.animate?.([{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease-in-out' });
  };
  let leaving = false;
  const leave = (ms: number) => {
    if (leaving || over) return;
    leaving = true;
    onCovered();
    onLanding();
    // The room behind needs a moment to be there.
    later(() => {
      fade(0, ms);
      later(() => {
        over = true;
        onGone();
      }, ms);
    }, 100);
  };
  const start = Date.now();
  const stay = () => {
    if (ready() || Date.now() - start > COMES + STAYS + 4000) leave(GOES);
    else later(stay, 100);
  };
  picture.style.opacity = '0';
  fade(1, COMES);
  later(() => !leaving && onCovered(), COMES);
  later(stay, COMES + STAYS);
  return {
    skip: () => leave(SKIPS),
    stop() {
      over = true;
      for (const timer of timers) clearTimeout(timer);
      field.setLayer(null);
    },
  };
}

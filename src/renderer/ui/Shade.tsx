import { type ComponentProps, useLayoutEffect, useRef } from 'react';
import { ink, threshold } from '../field/dots';
import css from './Surface.module.css';

/** As big as the dots of the sky. */
const DOT = 4;
/** How the ink arrives: thinner first, in the same pattern. One step a frame, over in a blink. */
const STEPS = [0.35, 0.7, 1];

/**
 * What lies between a dialog and the work: the window's own ink, printed in dots over a thin wash of
 * it. Fewer near the middle and more towards the edges, so the page seems to step back.
 */
function print(canvas: HTMLCanvasElement, color: string, share: number) {
  const width = Math.ceil(window.innerWidth / DOT);
  const height = Math.ceil(window.innerHeight / DOT);
  const g = canvas.getContext('2d');
  if (!g || !width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width * DOT}px`;
    canvas.style.height = `${height * DOT}px`;
  }
  const image = g.createImageData(width, height);
  const dots = new Uint32Array(image.data.buffer);
  const solid = ink(color);
  const wash = ((solid & 0xffffff) | (Math.round(168 * share) << 24)) >>> 0;
  for (let y = 0; y < height; y++) {
    const down = Math.abs(y / height - 0.5) * 2;
    for (let x = 0; x < width; x++) {
      const out = Math.max(down, Math.abs(x / width - 0.5) * 2);
      dots[y * width + x] = threshold(x, y) < (0.06 + out * 0.5) * share ? solid : wash;
    }
  }
  g.putImageData(image, 0, 0);
}
/** The theme's color as `#RRGGBB`, whatever way the page says it. */
function frameColor(canvas: HTMLCanvasElement): string {
  const [r = 0, g = 0, b = 0] = (getComputedStyle(canvas).color.match(/[\d.]+/g) ?? []).map(Number);
  return `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
}

export function Shade(props: ComponentProps<'canvas'>) {
  const place = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = place.current;
    if (!canvas?.getContext('2d')) return;
    const calm = document.documentElement.dataset.motion === 'calm';
    let step = calm ? STEPS.length - 1 : 0;
    let frame = 0;
    const next = () => {
      print(canvas, frameColor(canvas), STEPS[step] ?? 1);
      step += 1;
      if (step < STEPS.length) frame = requestAnimationFrame(() => (frame = requestAnimationFrame(next)));
    };
    next();
    const again = () => print(canvas, frameColor(canvas), 1);
    window.addEventListener('resize', again);
    // Themes can be tried on from a dialog.
    const theme = new MutationObserver(again);
    theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', again);
      theme.disconnect();
      if (!calm) fadeOut(canvas);
    };
  }, []);
  return <canvas {...props} ref={place} className={css.shade} aria-hidden="true" />;
}
/** The dialog is gone at once and the keyboard is back. Only the dots take a moment longer to clear. */
function fadeOut(canvas: HTMLCanvasElement) {
  const copy = canvas.cloneNode() as HTMLCanvasElement;
  if (!copy.animate) return;
  copy.getContext('2d')?.drawImage(canvas, 0, 0);
  copy.style.pointerEvents = 'none';
  copy.removeAttribute('data-state');
  document.body.append(copy);
  copy.animate([{ opacity: 1 }, { opacity: 0 }], 90).finished.then(
    () => copy.remove(),
    () => copy.remove(),
  );
}

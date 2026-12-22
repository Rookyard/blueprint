/** For tests: a screen without a browser, that remembers every picture a field shows. */
import { vi } from 'vitest';
import { Field } from './Field';

type Entry = Pick<ResizeObserverEntry, 'contentBoxSize' | 'devicePixelContentBoxSize'>;

export type FakeScreen = ReturnType<typeof fakeScreen>;

/** Call `vi.unstubAllGlobals()` afterwards. */
export function fakeScreen() {
  const watchers = new Set<(entries: Entry[]) => void>();
  const frames: Array<(now: number) => void> = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private seen: (entries: Entry[]) => void) {}
      observe() {
        watchers.add(this.seen);
      }
      disconnect() {
        watchers.delete(this.seen);
      }
    },
  );
  vi.stubGlobal(
    'ImageData',
    class {
      data: Uint8ClampedArray;
      constructor(width: number, height: number) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    },
  );
  vi.stubGlobal('requestAnimationFrame', (run: (now: number) => void) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    if (frames[id - 1]) frames[id - 1] = () => {};
  });
  const resize = (width: number, height: number, scale = 1) => {
    const of = (k: number) => [{ inlineSize: width * k, blockSize: height * k }];
    for (const seen of [...watchers]) seen([{ contentBoxSize: of(1), devicePixelContentBoxSize: of(scale) }]);
  };
  const field = (calm = false) => {
    const shown: Uint32Array[] = [];
    const canvas = document.createElement('canvas');
    const pen = {
      putImageData: (image: ImageData) => shown.push(new Uint32Array(image.data.buffer.slice(0))),
    };
    canvas.getContext = (() => pen) as unknown as HTMLCanvasElement['getContext'];
    const made = new Field(canvas, { frame: document.createElement('div'), calm });
    resize(600, 420);
    return { field: made, canvas, shown, last: () => shown.at(-1) ?? new Uint32Array() };
  };
  return { frames, resize, field };
}

import { useCallback, useState } from 'react';

const keyOf = (name: string) => `blueprint.size.${name}`;
function read(name: string): number | null {
  try {
    const size = Number(localStorage.getItem(keyOf(name)) ?? Number.NaN);
    return Number.isFinite(size) && size > 0 ? size : null;
  } catch {
    return null;
  }
}
/** A size somebody dragged inside a view. It's the same when they come back, also after a restart. */
export function useKeptSize(name: string, usual: number): [number, (size: number) => void] {
  const [size, setSize] = useState(() => read(name) ?? usual);
  const keep = useCallback(
    (next: number) => {
      setSize(next);
      try {
        localStorage.setItem(keyOf(name), String(next));
      } catch {
        // Storage can be full or turned off. The size stays until the view closes.
      }
    },
    [name],
  );
  return [size, keep];
}

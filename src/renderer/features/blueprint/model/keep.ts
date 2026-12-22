/**
 * Takes over what's the same as last time. While a box is dragged, a new picture comes with every step
 * of the mouse, and React only draws the parts again that are new objects: the box and its own wires.
 */
export function keep<T>(
  before: readonly T[],
  now: T[],
  id: (one: T) => string,
  same: (a: T, b: T) => boolean,
) {
  if (before.length === 0) return now;
  const known = new Map(before.map((one) => [id(one), one]));
  return now.map((one) => {
    const old = known.get(id(one));
    return old !== undefined && same(old, one) ? old : one;
  });
}
/** Every field holds the very same value. */
export const alike = (a: object, b: object): boolean => {
  const keys = Object.keys(a) as Array<keyof typeof a>;
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
};

/** The card and the small forms live in their own corner of the page, made when first needed. */
let start: () => void = () => {};
export const setLayer = (begin: () => void): void => {
  start = begin;
};
export const startLayer = (): void => start();

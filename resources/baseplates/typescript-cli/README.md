# __title__

A command-line program that counts words. Node runs the TypeScript by itself, so there's nothing to
install. It needs Node 22.18 or newer.

- `npm start` runs it. `npm start -- some words of your own` counts those.
- `npm test` runs the test.
- `npm install`, then `npm run check`, looks for mistakes in the types.

`src/words.ts` does the counting, `src/main.ts` prints it.

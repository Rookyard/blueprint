# Blueprint

A desktop IDE that shows you what your coding agents are building. Windows first.
Read `docs/DESIGN.md` before touching a screen and `docs/ARCHITECTURE.md` before touching anything else.
`CONTRIBUTING.md` says how to run, test and look at it. The README says what doesn't work yet.

## Commands

- `npm run typecheck`, `npm run lint` (`npm run format` fixes most of it), `npm test`
- `npm test -- src/core/history` runs one folder
- `node scripts/look.mjs --at home --theme night --out shots/x.png` takes a picture of a screen
- `npm run build`, then `node scripts/look.mjs --desktop --out shots/x.png` for the real desktop app

## Rules

- The product name comes from `src/shared/product.ts`. Never type it in code or copy.
- Colors come from CSS variables. Never a raw color outside `src/renderer/styles/themes.ts`.
- No gradients, glow, blur, sparkles or "AI" styling. No emoji in the interface.
- Every animation asks `useMotion()` and has a calm version.
- Every button does something real. Unfinished parts are left out, not shown disabled.
- `src/core` has no Electron, Node or React imports. The system comes in through `core/platform`.
- One feature imports another only through that feature's `public.tsx`, `src/renderer/state` or `src/shared`.
- API keys never reach the renderer, a log, an error message or a file other than the encrypted store.
- Code never leaves the computer except to the agent the person connected.
- Going back must never lose work. Changes to `src/core/history` need tests that try to break it.

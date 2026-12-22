# Contributing

There's no license yet (see the README), so for now changes come from people Rookyard works with. Ideas and
bug reports are welcome from anyone. For something that could hurt people, see
[docs/SECURITY.md](docs/SECURITY.md) instead of opening an issue.

## Run it

You need Node.js 22.12 or newer and Git. `npm install`, then `npm run dev`: the app opens and reloads while
you change the code. `npm run preview:web` shows the same app in a browser, with files in memory and only
the practice agent.

Never try a real agent's sign-in to test something. The practice agent and the pretend programs in
`tests/node/agents` need no account.

## Test it

```
npm run typecheck
npm run lint                      npm run format fixes most of what it finds
npm test                          npm test -- src/core/history runs one folder
npm run build && npm run e2e      uses the real app like a person would. On Linux: xvfb-run -a npm run e2e
```

Tests sit next to the code, as `*.test.ts`. Tests of a screen start with `// @vitest-environment happy-dom`.
They run in any order, so a test may not count on what another one left behind.

On GitHub, "Check" runs the first three for every pull request. "Windows" builds the real installer, installs
it, uses the installed app and takes it off again. Windows minutes are limited, so that one runs when someone
starts it by hand (Actions, Windows, Run workflow) or pushes a branch called `windows/something`.

## Look at it

```
node scripts/look.mjs --at home --theme night --out shots/home.png
node scripts/look.mjs --desktop --script my-steps.mjs      the real app, after npm run build
```

The top of `scripts/look.mjs` lists the rest: sizes, themes, the calm motion, pretend agents. Look at every
screen you changed in a light and a dark theme, at 1440x900 and 1000x640, and walk through it by keyboard.

## Send a change

- Read [docs/DESIGN.md](docs/DESIGN.md) before touching a screen, and
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before touching anything else. `CLAUDE.md` has the rules in
  short, for people and for coding agents.
- One change per pull request. Its first line says what someone who uses the app will notice.
- A bug that's fixed gets a test that fails without the fix.
- `src/core/history` keeps people's work safe. A change there needs tests that try to break it.
- A new package needs a license that lets us ship it. `npm run notices` checks that and credits it.
- A new kind of agent: see the end of [docs/AGENTS.md](docs/AGENTS.md).

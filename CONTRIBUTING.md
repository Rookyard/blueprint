# Contributing

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/change-night.svg">
  <img src="docs/pictures/change-day.svg" width="100%" alt="The way of a contribution: an idea, an issue, a change with a test and a picture, a review, and merged.">
</picture>
</p>

You don't have to write code to help. If you use Blueprint for a day and tell us what got in your way, that helps
a lot.

- [Reporting things](#reporting-things)
- [Before you build something](#before-you-build-something)
- [Setup](#setup)
- [Code layout](#code-layout)
- [Tests](#tests)
- [Checking the UI](#checking-the-ui)
- [Guidelines](#guidelines)
- [Pull requests](#pull-requests)
- [Adding a language, theme, agent or debugger](#add-something)

Please read the [code of conduct](CODE_OF_CONDUCT.md) too.

## Reporting things

[Open an issue](https://github.com/Rookyard/blueprint/issues/new/choose). There are forms for bugs, ideas, and reports
on how a particular agent works with Blueprint. We want to hear about the agents that work, too.

Report security problems privately, as described in [docs/SECURITY.md](docs/SECURITY.md).

## Before you build something

For small things like a typo, a missing test or a bug you can fix in an afternoon, just send a pull request.

For anything bigger, open an idea first and wait for a reply. Rookyard started Blueprint and decides what goes in, and
we don't want you to spend a week on something that doesn't fit. We look at whether developers would keep using it in
real work, whether it makes it clearer what agents are building, and whether it can be done well. We leave unfinished
features out instead of shipping them disabled.

Some good places to start:

- Try an agent we couldn't test and write down what happened. [docs/AGENTS.md](docs/AGENTS.md) lists what's been
  tested. This is worth more to us than a new feature.
- Teach the blueprint a framework. Look for missing boxes and wires in your own projects.
- Pick something from the [roadmap](docs/ROADMAP.md).

## Setup

You need [Node.js](https://nodejs.org) 22.12 or newer and Git, on Windows, macOS or Linux.

```
git clone https://github.com/Rookyard/blueprint
cd blueprint
npm install
npm run dev
```

The app opens and reloads as you edit. `npm run preview:web` runs the same app in a browser, with files in memory and
only the practice agent, which is quicker for UI work.

Never use a real agent's sign-in for testing. The practice agent and the mock programs in `tests/node/agents` don't
need an account.

## Code layout

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/parts-night.svg">
  <img src="docs/pictures/parts-day.svg" width="100%" alt="The code as boxes with wires: shared promises, core with what Blueprint knows, main for the desktop, renderer for the screens, web for the preview, and the bridge that agents start.">
</picture>
</p>

Most features live in three places: logic in `src/core`, desktop-only code in `src/main`, and screens in
`src/renderer/features`. The interfaces between them are in `src/shared/contracts`, which is the best place to start
reading. It also helps to open the repository in Blueprint.

Read [docs/DESIGN.md](docs/DESIGN.md) before changing a screen, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
before changing anything else.

A few rules apply everywhere:

- `src/core` doesn't import Electron, Node or React. System access comes in through `src/core/platform`.
- A feature only imports another feature through its `public.tsx`, `src/renderer/state` or `src/shared`.
- Screens call `api.something()`, never a service directly.
- API keys never reach the renderer, a log, an error message, or any file except the encrypted store.
- Code never leaves the computer, except to the agent the user connected.

## Tests

```
npm run typecheck
npm run lint                      npm run format fixes most of what it finds
npm test                          npm test -- src/core/history runs one folder
npm run build && npm run e2e      drives the real app. On Linux: xvfb-run -a npm run e2e
```

Tests sit next to the code as `*.test.ts`. UI tests start with `// @vitest-environment happy-dom`. Tests run in any
order, so they can't depend on each other. They also have to pass on Windows and macOS, so watch out for paths, line
endings and filenames that differ only in case.

The "Check" workflow runs the first three commands on every pull request. The other workflows build, install, use and
uninstall the real app on Windows and Mac. Our minutes for those are limited, so someone from Rookyard starts them when
a change could matter there.

## Checking the UI

Take screenshots of what you changed and look at them:

```
node scripts/look.mjs --at home --theme night --out shots/home.png
node scripts/look.mjs --desktop --script my-steps.mjs      the real app, after npm run build
```

The comment at the top of `scripts/look.mjs` lists the other options, including sizes, themes, calm motion and mock
agents. Check each screen in a light theme, a dark theme and High contrast, at 1440x900 and 1000x640, using only the
keyboard, and with calm motion on.

If the look of the app changed, regenerate the images in the docs with `npm run readme:pictures`, `readme:screens`,
`readme:watch` and `readme:opening`.

## Guidelines

- Keep each pull request to one change.
- Add a test that would catch real breakage. A bug fix needs a test that fails without it.
- Going back in the timeline must never lose work. Changes to `src/core/history`, or to anything else that overwrites
  people's files, need tests that try to break it.
- Every button has to do something. Leave unfinished parts out.
- Colors come from CSS variables. Raw color values only belong in `src/renderer/styles/themes.ts`.
- Animations check `useMotion()` and have a calm version.
- Keep UI text plain (see "Words" in [docs/DESIGN.md](docs/DESIGN.md)). The app's name comes from
  `src/shared/product.ts`, key names from `<Keys>`, and "Recycle Bin" or "Trash" from `src/shared/system.ts`.
- Avoid adding packages where you can. A new one needs a license that lets us ship it. `npm run notices` checks that
  and adds the credit.
- Keep the docs up to date. If you add or change a shortcut, `npm test -- src/renderer/app/guide -u` updates the list
  in the guide.

## Pull requests

1. Fork the repository and create a branch.
2. Make commits that each work on their own. Use the first line to describe what someone would notice, for example
   "Long names stay inside their boxes" instead of "fix overflow".
3. Open a pull request and fill in the template. Include a screenshot if the change is visible.
4. Make sure "Check" passes. Someone from Rookyard will read it, try it and reply. We're a small group, so this can
   take a while. Feel free to ask after a week.
5. Once it's approved we merge it, and it ships in the next version. If we turn it down, we'll tell you why.

You can use a coding agent, but the pull request is yours. Read every line, try the change in the app, and answer
review questions yourself. Tell us which parts the agent wrote so we know where to look more closely.

Contributions are released under the [MIT license](LICENSE), and you keep the credit for yours.

<a id="add-something"></a>

## Adding a language, theme, agent or debugger

<details>
<summary>A language</summary>
<br>

Rust is a good one to copy. It's one folder, `src/core/analysis/rust`, and one line in `src/core/analysis/table.ts`.

1. Add the grammar as a dev dependency. If it doesn't ship WebAssembly, `node scripts/grammar.mjs` builds it from
   source.
2. Describe the language in a `spec.ts`: which parts of the code are functions, types and calls, and how files refer to
   each other. Boxes, wires, notes and steps all come from that.
3. Write a small project in the language (`sample.ts`). Every language has to pass the same checklist with its own.
4. Open a big open source project in that language and check a few wires by hand.

If you can only guess at a wire, mark it `likely`. A missing wire is better than a wrong one.

The full instructions are in [Adding a language](src/core/analysis/README.md#adding-a-language).

</details>

<details>
<summary>A theme</summary>
<br>

1. Add its id to `THEME_IDS` in `src/shared/contracts/settings.ts`.
2. Copy a theme in `src/renderer/styles/themes.ts` and change every color: window, panels, kinds of boxes, agents, code
   and sky. Use flat colors, no gradients.
3. Run `npm test -- src/renderer/styles` to check that all text is readable on its background.
4. Look at the opening, home, blueprint, editor and timeline in it.

We're keeping the time-of-day themes at four. A new theme should offer something the existing eight don't.

</details>

<details>
<summary>An agent</summary>
<br>

Any program that speaks the [Agent Client Protocol](https://agentclientprotocol.com) can already be connected with "Add
another agent by its command". To put one on the built-in list:

1. Read the vendor's terms. We only run the program the user installed, unmodified, with its own sign-in.
2. Add an entry to `src/core/agents/catalog/index.ts` with its name, how to install it and what its terms say.
3. Add how it's found and started to `src/main/agents/programs.ts`.
4. Add it to [docs/AGENTS.md](docs/AGENTS.md), with your sources, the date, and what you actually tested.

An agent with its own protocol needs a driver, like `src/main/agents/codex.ts`. The interface is `AgentDriver` in
`src/core/ports.ts`.

</details>

<details>
<summary>A debugger</summary>
<br>

The interface is `DebugDriver` in `src/main/debug/driver.ts`. A driver finds what can be started, starts it, and tells
the app where it stops. If the language has a debugger that speaks the Debug Adapter Protocol, start from
`src/main/debug/dap`, where Python and Go are.

1. Only read files when looking for things to start. Never run anything from the project at that point.
2. Use the user's own language tools and debugger. If something is missing, say what to install (`needs`), but don't
   install it.
3. Listen on 127.0.0.1 only, and end every program you started along with everything it started.
4. Be honest in `can` about what the language can't do.
5. Test with a small real program. Tests should skip when the language isn't installed.

</details>

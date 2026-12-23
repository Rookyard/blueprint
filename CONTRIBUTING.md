# Taking part

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/change-night.svg">
  <img src="docs/pictures/change-day.svg" width="100%" alt="The way of a contribution: an idea, an issue, a change with a test and a picture, a review, and merged.">
</picture>
</p>

This goes from "I have an idea" to "it's merged", for people and for coding agents. You don't need to write
code to help: someone who uses Blueprint for a day and tells us where it got in the way helps a lot.

- [Tell us something](#tell-us-something)
- [Before you build](#before-you-build)
- [Run it](#run-it)
- [Find your way](#find-your-way)
- [Test it](#test-it)
- [Look at it](#look-at-it)
- [What a good change looks like](#what-a-good-change-looks-like)
- [Send it](#send-it)
- [Add a language, a theme, an agent or a debugger](#add-something)
- [If you're a coding agent](#if-youre-a-coding-agent)

Be kind to each other. [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) says what we mean by that.

## Tell us something

[Open an issue](https://github.com/Rookyard/blueprint/issues/new/choose). There's a form for something that's
broken, one for an idea, and one for an agent that doesn't work here (or does: we want to know that too).

For something that could hurt people, use the private way in [docs/SECURITY.md](docs/SECURITY.md) instead.

## Before you build

Small things need no asking: a wrong word, a bug you can fix in an afternoon, a missing test. Send them.

For anything bigger, open an idea first and wait for an answer. Rookyard, who started Blueprint, decides what
goes in, and it would be a shame if you built something for a week that doesn't fit. What we ask of every
idea:

- Would a developer use it in real work, and not only look at it once?
- Does it make it clearer what agents are building, or does it only add?
- Can it be done well? Unfinished parts are left out here, not shown switched off.

If you're looking for something to do, these are good places to start:

- **Use an agent we couldn't try.** [docs/AGENTS.md](docs/AGENTS.md) says how sure we are of each. A real
  conversation with one of them, written down, is worth more than a new feature.
- **Teach the blueprint a framework.** Which boxes and wires are missing in your own project?
- **Anything under "Next"** in [docs/PROGRESS.md](docs/PROGRESS.md).

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer and Git, on Windows, a Mac or Linux.

```
git clone https://github.com/Rookyard/blueprint
cd blueprint
npm install
npm run dev
```

The app opens, and reloads while you change the code. `npm run preview:web` shows the same app in a browser,
with files in memory and only the practice agent. That's quicker for working on a screen.

Never try a real agent's sign-in to test something. The practice agent and the pretend programs in
`tests/node/agents` need no account.

## Find your way

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/parts-night.svg">
  <img src="docs/pictures/parts-day.svg" width="100%" alt="The code as boxes with wires: shared promises, core with what Blueprint knows, main for the desktop, renderer for the screens, web for the preview, and the bridge that agents start.">
</picture>
</p>

A part of the app usually has three places: what it knows in `src/core`, what only a desktop can do in
`src/main`, and its screens in `src/renderer/features`. Between them stands a promise in
`src/shared/contracts`, which is the best file to read first. Opening the project in Blueprint itself helps too.

Read these before you change something:

- [docs/DESIGN.md](docs/DESIGN.md) before touching a screen: how it looks, moves and speaks
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before touching anything else: what is where, and why
- [CLAUDE.md](CLAUDE.md) has the rules on one page

Three rules keep the parts apart, and they save you from most surprises:

1. `src/core` imports no Electron, Node or React.
2. One feature uses another only through its `public.tsx`.
3. A screen calls `api.something()`, never a service.

## Test it

```
npm run typecheck
npm run lint                      npm run format fixes most of what it finds
npm test                          npm test -- src/core/history runs one folder
npm run build && npm run e2e      uses the real app like a person would. On Linux: xvfb-run -a npm run e2e
```

Tests sit next to the code, as `*.test.ts`. Tests of a screen start with `// @vitest-environment happy-dom`.
They run in any order, so a test may not count on what another one left behind. They have to pass on Windows
and macOS too: mind paths, line endings, and file names that differ only in capitals.

On GitHub, "Check" runs the first three for every pull request. The other workflows build the real thing on
Windows and on a Mac, install it, use it and take it off again. Those minutes are limited, so someone from
Rookyard starts them before a change goes in that could matter there.

## Look at it

Tests don't see that something is ugly, crowded or hard to read. Take a picture and look:

```
node scripts/look.mjs --at home --theme night --out shots/home.png
node scripts/look.mjs --desktop --script my-steps.mjs      the real app, after npm run build
```

The top of `scripts/look.mjs` lists the rest: sizes, themes, the calm motion, pretend agents. When the look
changes, `npm run readme:pictures`, `readme:screens`, `readme:watch` and `readme:opening` make the pictures of these
pages again. Look at every screen you changed

- in a light theme, a dark one and High contrast,
- at 1440x900 and 1000x640,
- by keyboard alone, and with calm motion.

## What a good change looks like

- **It does one thing.** Two ideas are two pull requests.
- **People notice it, or nobody does.** Either it helps someone who uses the app, or it makes the code easier to
  work with and nothing looks different.
- **It has a test that would catch real breakage.** A bug that's fixed gets a test that fails without the fix.
- **It keeps work safe.** `src/core/history`, and anything else that writes over people's files, needs tests that
  try to break it.
- **Its words are plain.** "Words" in [docs/DESIGN.md](docs/DESIGN.md) says how the app speaks. The name of the
  app comes from `src/shared/product.ts`, key names from `<Keys>`, and "Recycle Bin" or "Trash" from
  `src/shared/system.ts`.
- **It brings few packages, or none.** A new one needs a license that lets us ship it. `npm run notices` checks
  that and credits it.
- **The docs still tell the truth.** If you add or change a shortcut, `npm test -- src/renderer/app/guide -u`
  writes it into the guide.

## Send it

1. Fork the repository and make a branch.
2. Commit in steps that each work. The first line says what someone would notice: "Long names stay inside their
   boxes", not "fix overflow".
3. Open a pull request. The template asks what changed, how you tried it, and for a picture if it can be seen.
4. "Check" has to be green. Someone from Rookyard reads it, tries it, and answers with questions, changes or a
   yes. This is a small group, so it can take a while. Asking after a week is fine.
5. A yes means we merge it, and it's in the next version. If it's a no, we'll say why.

Your change is shared under the same [MIT license](LICENSE) as the rest, and you keep the credit for it.

<a id="add-something"></a>

## Add a language, a theme, an agent or a debugger

<details>
<summary><b>A language in the blueprint</b></summary>
<br>

Go is a good one to copy: a grammar and about four files.

1. Add the grammar as a development package. It has to come with WebAssembly, like `tree-sitter-go` does. Load
   it in `src/core/analysis/data`, next to the others, and list it in `assets.ts` and `tree.ts`.
2. Tell `src/core/analysis/languages.ts` which files are in it, and add its name to `LanguageId` in
   `src/shared/contracts/graph.ts`.
3. Make a folder like `src/core/analysis/go`: `read.ts` finds the boxes in one file, `links.ts` finds what they
   use in other files, `scan.ts` finds functions without a parser, for changes that come in while you type.
4. Say how a function comes apart into steps in `src/core/analysis/parts`, and put it all together in `trees.ts`
   and `touched.ts`.
5. Write tests like `go.test.ts`, with small projects that look like real ones. Then open a big open source
   project in that language and check a few wires by hand.

A wire that's missing is better than one that's wrong. When you can only guess, mark it `likely`.

</details>

<details>
<summary><b>A theme</b></summary>
<br>

1. Add its id to `THEME_IDS` in `src/shared/contracts/settings.ts`.
2. Copy a theme in `src/renderer/styles/themes.ts` and change every color: window, panels, kinds of boxes, agents,
   code and sky. Flat inks only, no gradients.
3. `npm test -- src/renderer/styles` checks that every text is readable on what's behind it.
4. Look at the opening, home, the blueprint, the editor and the timeline in it.

The four themes that follow the sky stay four. A new one should be something the eight don't have yet.

</details>

<details>
<summary><b>An agent</b></summary>
<br>

If its program speaks the [Agent Client Protocol](https://agentclientprotocol.com), anyone can already connect it
with "Add another agent by its command". To put it on the list:

1. Read what its maker allows. We only run the program the person installed, unchanged, with its own sign-in.
2. Add an entry to `src/core/agents/catalog/index.ts` with its name, how to install it and what its terms say.
3. Add how it's started and found to `src/main/agents/programs.ts`.
4. Add it to [docs/AGENTS.md](docs/AGENTS.md), with your sources, the date, and what you really tried.

One that speaks its own language needs a driver, like `src/main/agents/codex.ts`. The promise is `AgentDriver` in
`src/core/ports.ts`.

</details>

<details>
<summary><b>A debugger</b></summary>
<br>

The promise is `DebugDriver` in `src/main/debug/driver.ts`: find what can be started, start it, and tell the app
where it stops. If the language has a debugger that speaks the Debug Adapter Protocol, start from
`src/main/debug/dap`, where Python and Go are.

1. Finding things to start only reads files. It never runs anything from the project.
2. Use the person's own language and debugger. If something is missing, say what to install (`needs`), and don't
   install it.
3. Listen on 127.0.0.1 only, and end every program you started, with everything it started itself.
4. Say honestly in `can` what the language can't do.
5. Test with a small real program. Tests skip when the language isn't there.

</details>

## If you're a coding agent

Welcome. The rules above are for you too, and these come on top:

- Start with [CLAUDE.md](CLAUDE.md). It has the commands and the rules on one page.
- Do what the issue says and nothing next to it. No renames, no reformatting, no rewording of things you weren't
  asked about.
- Run the checks and say what you ran. If something failed or you couldn't try it, write that down.
- Look at the picture of the screen you changed. A test that passes says nothing about how it looks.

If you're the person who sent the agent: you open the pull request, and it's yours. Read every line, use the
app with the change in it, and answer the questions yourself. Tell us which parts an agent wrote. That's fine
here, and it helps to know where to look closely.

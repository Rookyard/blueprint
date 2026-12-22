# Architecture

```
src/shared     the promises: types for every domain, ids, paths, the product name
src/core       what Blueprint knows: files, graph, timeline, notes, agents. Pure TypeScript
src/main       the desktop: windows, real files, secure storage, programs, terminal (Electron, Node)
src/preload    two functions that let the window talk to the desktop
src/renderer   the screens (React)
src/web        the whole app in a browser with files in memory: previews, tests, screenshots
resources      the practice project and icons
```

**Why Electron.** The opening, the dot art and the blueprint must look the same on every Windows PC,
and the app has to run coding agents, a terminal and the TypeScript compiler. One language and one
known browser engine do all of that. The cost is a bigger download.

**How a call travels.** A screen calls `api.files.read('src/app.ts')`. In the desktop app that goes
through the preload bridge to `src/main/rpc.ts`, which checks the sender and calls the service. In the
browser preview it calls the same core service directly. Events come back with `api.on(name, fn)`.
Errors are `AppError` with a code, a message for people and sometimes a hint.

**One project.** `core/project.ts` holds an open project: files, graph, timeline, notes and the
attribution that says who changed what. Every change on disk comes in through `project.changed()`,
whoever made it, and hearing about the same change twice does nothing.

**Who did it.** Whoever is about to write a file says so first (`attribution.expect(path, actor)`).
When the change shows up, that decides whose it is. The person's own announcement is used up by one
change, so what happens to the file next is somebody else's. A file an agent is in the middle of changing
is that agent's, and so is an unannounced change while just one agent runs a command. Everything else is
"another program", with who was working then (`while`): the person may be using another editor. Such a
change waits half a second first, because some agents say what they did right after doing it.

**Writing over something.** Blueprint only writes over what it has seen. Right before, the timeline
takes in whatever is in the file that nobody noticed yet (`history.lookBefore`), and the write itself
(`folder.write(path, bytes, over)`) checks at the very last moment that the file is still the same.
What the timeline can't bring back (ignored and very big files) goes to the Recycle Bin instead of being
removed.

**Speed.** The TypeScript compiler is only ever loaded by the code reader, a process of its own that also
works out which functions a change touched. A big project shows before the timeline has read all of it
(`project.begin()`): saving, going back and agents' turns wait for `caughtUp`, so nothing changes without
a version to go back to. In the window, screens that the first picture doesn't need are registered with
`later(() => import(...))`, and words from agents are drawn together about thirty times a second.
`tests/node/weight.test.ts` notices when something heavy sneaks into the start.

**Agents.** `core/agents/service.ts` runs conversations and knows nothing about any provider. A
driver (`AgentDriver` in `core/ports.ts`) talks to one kind of agent. Programs the person already has
(Claude Code, Codex, Gemini CLI...) run as their own unmodified programs with their own sign-in.
Blueprint never offers a provider's login, never reads their stored credentials, and never switches
accounts to get around a limit: more accounts are for keeping work and personal apart.

**Timeline.** Blueprint keeps its own copies of files by content, in the app's data folder. It
doesn't need git and never touches the project's git. Going back first saves a safety moment, so
going back can itself be undone. What it's about to do is on disk until it's done, so a crash in the
middle is noticed at the next start. When the disk refuses the timeline, `history:held` says so and
closing asks first. `tests/node/crash.test.ts` kills all of this at any moment and looks for losses.

**Screens.** `renderer/app` moves between four rooms: opening, setup, home, workspace. Inside the
workspace, areas register views, panels, commands and settings in `workspace/registry.ts`, and jump
around with `goTo()` in `workspace/store.ts`. `renderer/state` mirrors the services for reading.
Areas use each other only through `public.tsx`.

**Security.** The window is sandboxed, isolated, has no Node, loads only its own files and can't
navigate away. Paths are checked to stay inside the project, links included. Nothing in a project can make
the app look at another computer (`main/analysis/outside.ts`, `main/platform/disk.ts`): on Windows, that
alone would offer the person's sign-in. What the app protects and what it can't is in `docs/SECURITY.md`.

**Terminal.** `main/terminal` runs real shells through `node-pty`, one per tab, in the project's folder.
Output is sent in batches and the program is held back while the window hasn't drawn it yet, so a
runaway command can't fill the memory. Closing a tab closes its console, which ends everything running
in it but leaves programs with their own window open. Other parts of the main process can open one with
an environment of its own (`terminal.start`), for example to sign in to a second account.

**Shipping.** `npm run dist:win` works on Windows and on Linux. Vite bundles all packages into `out/`,
except the few in `packaging/shipped.ts` that hold programs or WebAssembly: those are copied as they
are, and only the files on that list. A new package of that kind has to be added there.
`scripts/check-package.mjs` looks inside the result and stops the build when something is missing,
doesn't belong, or isn't locked.

## Locks

The window (`src/main/locks.ts`):

- It lives at `app://window/`, served from our own files only. With `file://`, a mistake in the page
  could have read any file on the disk.
- The content rules (CSP) allow our own scripts, styles, fonts and images. No web addresses, no inline
  scripts, no frames, no workers. The network layer refuses anything else a second time.
- It can only call the methods listed in `src/main/calls.ts`, with plain values. A new method in a
  contract has to be added there, and the compiler says so. `tests/e2e/locks.test.ts` tries the locks in
  the real app.
- It can't navigate, open windows, or get permissions, apart from the clipboard for copy and paste.
- A web address to load from (`ELECTRON_RENDERER_URL`) only counts while developing.
- Chromium's habit of fetching a spelling dictionary is switched off. At start the app asks the network
  for nothing.

The program (fuses, set in `electron-builder.config.ts` and checked after each build):

- It only runs code from its own archive, and checks that archive against a fingerprint inside the
  program. Someone who swaps files in the install folder gets an app that won't start.
- `--inspect` and `NODE_OPTIONS` are ignored, so other programs can't slip code into a running app.
  Our tests come in through Chromium's debugging port, which has to be asked for at start.
- Cookies are encrypted.
- **Run as Node stays on**, and that's a trade. The bridge that lets an agent leave notes is started by
  the agent's program, not by us, so it has to be a command: ours is `Blueprint.exe` with
  `ELECTRON_RUN_AS_NODE`. A `utilityProcess` only works for things we start ourselves. The cost is that
  any program already running as you could use `Blueprint.exe` to run a script. It gains nothing it
  couldn't do before, but on company computers that only allow known programs, it's a way around that
  list. The way out later is a small separate program for the bridge. Then this lock can close.

What's missing: the installer isn't signed. That needs a certificate, and until then Windows warns
people the first time.

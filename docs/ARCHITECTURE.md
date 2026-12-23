# Architecture

## Code layout

```
src/shared     contracts: types for every domain, ids, paths, the product name
src/core       the logic: files, graph, timeline, notes, agents. Pure TypeScript
src/main       the desktop side: windows, real files, secure storage, programs, terminal (Electron, Node)
src/preload    two functions that let the window talk to the desktop
src/bridge     the small program an agent starts to leave notes and look at the blueprint
src/renderer   the screens (React)
src/web        the whole app in a browser with files in memory: previews, tests, pictures
resources      the practice project, icons and license notices
packaging      the installer. `scripts` builds and checks it, and takes pictures
tests          the real app used like a person would (`e2e`), tests that need Node, the Windows installer
```

Most features have a folder in `core` for their logic, one in `main` for desktop-only code, and one in
`renderer/features` for their screens:

| Part                  | Knows                 | Desktop                     | Shows                                                  |
| --------------------- | --------------------- | --------------------------- | ------------------------------------------------------ |
| Files                 | `core/files`          | `main/platform`             | `features/files`, `features/editor`                    |
| Blueprint, take apart | `core/analysis`       | `main/analysis`             | `features/blueprint`, `features/parts`                 |
| Timeline              | `core/history`        |                             | `features/timeline`                                    |
| Notes                 | `core/notes`          |                             | `features/notes`                                       |
| Conversations, swarms | `core/agents`         | `main/copies.ts`            | `features/chat`, `features/watch`                      |
| Kinds of agents       | `core/agents/catalog` | `main/agents`, `src/bridge` | `features/agents`                                      |
| Our own agents        | `core/agents/drivers` |                             |                                                        |
| Terminal              |                       | `main/terminal`             | `features/terminal`                                    |
| Git                   | `core/git`            | `main/git`                  | `features/git`                                         |
| Debugger              | `core/debug`          | `main/debug`                | `features/debug`                                       |
| New versions          |                       | `main/updates`              | `features/updates`                                     |
| The first walk        |                       |                             | `features/walkthrough`                                 |
| Projects, settings    | `core/project.ts`     | `main/services`             | `features/home`, `features/settings`                   |
| Opening, setup, sky   |                       |                             | `features/opening`, `features/setup`, `renderer/field` |

`renderer/app` switches between the four main screens: opening, setup, home and workspace. `renderer/workspace` is the
frame of the IDE: tabs, sides, panels, keys, the command box. `renderer/state` mirrors the services for
reading, `renderer/ui` has the shared pieces, `renderer/styles` the themes. How code is read is in
`core/analysis/README.md`.

Three rules keep these separate:

- `src/core` imports no Electron, Node or React. The system comes in through `core/platform`. So the same
  code runs in the app, in the browser preview and in tests.
- `src/shared/contracts` and `core/ports.ts` are the interfaces between parts. A screen calls
  `api.files.read(...)` and never a service.
- One feature uses another only through its `public.tsx`. In the workspace, features register views,
  panels, commands and settings in `workspace/registry.ts`, and jump around with `goTo()`.

## How it works

**Why Electron.** The opening, the dot art and the blueprint have to look the same on every Windows PC, and the app has
to run coding agents, a terminal and the TypeScript compiler. Electron covers all of that with one language and one known
browser engine. The downside is a bigger download.

**How a call travels.** In the desktop app, `api.files.read('src/app.ts')` goes through the preload bridge
to `main/rpc.ts`, which checks the caller and the method (`main/calls.ts`) and calls the service. In the
browser preview it calls the same core service directly. Events come back with `api.on(name, fn)`.
Errors are `AppError` with a code, a message for people and sometimes a hint.

**One project.** `core/project.ts` holds an open project: files, graph, timeline, notes and the
attribution that says who changed what. Every change on disk comes in through `project.changed()`,
whoever made it, and hearing about the same change twice does nothing.

**Attribution.** Whoever is about to write a file says so first (`attribution.expect(path, actor)`).
When the change shows up, it gets credited to them. The person's own announcement is used up by one
change, so the next change to that file is credited to someone else. A file an agent is in the middle of changing
is that agent's, and so is an unannounced change while just one agent runs a command. Everything else is
"another program", with who was working then (`while`): the person may be using another editor. Such a
change waits half a second first, because some agents say what they did right after doing it.

**Overwriting files.** Blueprint only overwrites content it has seen. Right before a write, the timeline records anything in
the file that nobody has noticed yet (`history.lookBefore`), and the write itself (`folder.write(path, bytes, over)`) checks
at the last moment that the file is still the same. Files the timeline can't restore (ignored and very big ones) go to the
Recycle Bin instead of being deleted.

**Speed.** The TypeScript compiler is only ever loaded by the code reader, a process of its own that also
works out which functions a change touched. A big project shows before the timeline has read all of it
(`project.begin()`): saving, going back and agents' turns wait for `caughtUp`, so nothing changes without
a version to go back to. In the window, screens that the first picture doesn't need are registered with
`later(() => import(...))` and fetched once the opening is over, and words from agents are drawn
together about thirty times a second. On a slow computer the opening drops frames instead of taking
longer (`stepFor` in `field/Field.ts`).
`tests/node/weight.test.ts` fails when something heavy gets loaded at startup.

**The first-run film.** When there's no settings file yet, a film covers the whole screen and ends in the
app's window. It has a window of its own (`main/stage-window.ts`), see-through and on top of everything, with
a page (`renderer/stage.html`) and a preload script that can only ask where the app's window is and say how
far the film is. `main/first-opening.ts` gives the screen back: when the film is over, after a key it doesn't
react to, when someone goes to another app, when its page breaks, and after 30 seconds whatever happens. The
app gets ready behind it meanwhile (`app.behindFirstOpening()`).

**Agents.** `core/agents/service.ts` runs conversations and knows nothing about any provider. A driver
(`AgentDriver` in `core/ports.ts`) talks to one kind of agent. Programs the person already has run
unmodified, with their own sign-in. [AGENTS.md](AGENTS.md) has the rules and the facts.

**Timeline.** Blueprint keeps its own copies of files by content, in the app's data folder. It doesn't
need git and never touches the project's git. Going back first saves a safety moment, so it can itself be
undone. What it's about to do is on disk until it's done, so a crash in the middle is noticed at the next
start. When the disk refuses the timeline, `history:held` says so and closing asks first.
`tests/node/crash.test.ts` interrupts all of this at arbitrary moments and checks that nothing was lost.

**Git.** `main/git` runs the person's own `git`, never through a shell and never in a way that could hang on a prompt.
`place.ts` and `core/git/config.ts` read a repository's settings as text first, because some of them start programs.
Until the person said yes to those, nothing in `service.ts` runs. Looking (`look.ts`) writes nothing and has those
settings switched off. `core/git/reading.ts` turns what Git prints into plain values, and `pieces.ts` cuts a change
into pieces and lines, byte by byte, so the rest of the file stays exactly the same. Before something is thrown away, it's
on the timeline.

**Debugger.** `main/debug/service.ts` keeps the programs, the breakpoints, what they print and the way they took
(`core/debug/path.ts`), and a driver for each language does the rest. The one for Node loads a small script into every
Node that a command starts (`NODE_OPTIONS`), which opens Node's own debugger on 127.0.0.1 and waits for the
breakpoints. The others speak the Debug Adapter Protocol (`dap`): Python through debugpy, Go through Delve, Ruby
through `rdbg`, C# through `netcoredbg`, and Rust, C, C++, Zig and Swift through LLDB or GDB. Those five share one
session (`native.ts`) and only say how a program is built. Finding what can be started only reads files, and building
waits for `F5`.

**Updates.** `main/updates` asks GitHub which version is the newest: 15 seconds after the start, then every
four hours, and half an hour after a failed check. `service.ts` decides when and keeps what the window shows,
`updater.ts` does the work with `electron-updater`, and `way.ts` knows which copies can replace themselves: one from
the Windows installer, and a signed one on a Mac. The others only say that there's a new version. The number that
`electron-updater` gives each computer is never made, and the request says `Blueprint`, English and nothing
else. A download has to have the size and SHA-512 from the release, and a signature by the same maker once we have
one. It goes in when the app closes, or right away with a restart, which asks about unsaved work like closing does.
When updates are switched off, no request is sent, which `tests/e2e/updates.test.ts` checks.
[RELEASING.md](RELEASING.md) covers publishing.

**Terminal.** `main/terminal` runs real shells through `node-pty`, one per tab, in the project's folder.
The program is held back while the window hasn't drawn its output yet, so a runaway command can't fill the
memory. Closing a tab ends everything running in it, but leaves programs with their own window open.

**Shipping.** `npm run dist:win` works on Windows and on Linux. Vite bundles all packages into `out/`,
except the few in `packaging/shipped.ts` that hold programs or WebAssembly: those are copied as they
are, and only the files on that list. A new package of that kind has to be added there.
`scripts/check-package.mjs` looks inside the result and stops the build when something is missing,
doesn't belong, or isn't locked. `npm run dist:mac` does the same for a Mac, and [MAC.md](MAC.md) says how it's
signed.

**On a Mac.** The app goes on without its window (`main/index.ts`): the project stays open and agents keep
working. The window tells the main program which commands there are and their keys (`renderer/app/menu-bar.ts`),
and that draws the menu at the top of the screen (`main/menu-template.ts`). What someone picks comes back as
`app:command`. macOS gives a key to the window first, and to the menu only when the window left it alone, so
nothing runs twice. `BLUEPRINT_SYSTEM=mac` tells the app it's on a Mac, for tests and pictures made elsewhere.

## Locks

[SECURITY.md](SECURITY.md) says what the app protects and what it can't. This section covers how. Paths are checked to
stay inside the project, links included. Nothing in a project can make the app look at another computer
(`main/analysis/outside.ts`, `main/platform/disk.ts`): on Windows, that alone would offer the person's
sign-in.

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
- Chromium's habit of fetching a spelling dictionary is switched off. The one thing the app asks the network
  by itself is which version is the newest, above.

The program (fuses, set in `electron-builder.config.ts` and checked after each build):

- It only runs code from its own archive, and checks that archive against a fingerprint inside the
  program. Someone who swaps files in the install folder gets an app that won't start.
- `--inspect` and `NODE_OPTIONS` are ignored, so other programs can't slip code into a running app.
  Our tests come in through Chromium's debugging port, which has to be asked for at start.
- Cookies are encrypted, though the window keeps none. Not on a Mac without a certificate: there it would ask for
  the keychain after each update, and protect nothing.
- **Run as Node stays on**, which is a tradeoff. The bridge that lets an agent leave notes is started by
  the agent's program, not by us, so it has to be a command: ours is `Blueprint.exe` with
  `ELECTRON_RUN_AS_NODE`. A `utilityProcess` only works for things we start ourselves. The cost is that
  any program already running as you could use `Blueprint.exe` to run a script. That program
  could already do the same things, but on company computers that only allow known programs, it's a way around
  the list. We could turn this off later by making the bridge a small separate program.

The app isn't signed yet. That needs certificates, and until we have them Windows and macOS warn people the
first time.

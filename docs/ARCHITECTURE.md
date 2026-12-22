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
When the change shows up, that decides whose it is. An unannounced change while exactly one agent is
working counts as that agent's. Everything else is "another program".

**Agents.** `core/agents/service.ts` runs conversations and knows nothing about any provider. A
driver (`AgentDriver` in `core/ports.ts`) talks to one kind of agent. Programs the person already has
(Claude Code, Codex, Gemini CLI...) run as their own unmodified programs with their own sign-in.
Blueprint never offers a provider's login, never reads their stored credentials, and never switches
accounts to get around a limit: more accounts are for keeping work and personal apart.

**Timeline.** Blueprint keeps its own copies of files by content, in the app's data folder. It
doesn't need git and never touches the project's git. Going back first saves a safety moment, so
going back can itself be undone.

**Screens.** `renderer/app` moves between four rooms: opening, setup, home, workspace. Inside the
workspace, areas register views, panels, commands and settings in `workspace/registry.ts`, and jump
around with `goTo()` in `workspace/store.ts`. `renderer/state` mirrors the services for reading.
Areas use each other only through `public.tsx`.

**Security.** The window is sandboxed, isolated, has no Node, loads only its own files and can't
navigate away. Paths are checked to stay inside the project, links included.

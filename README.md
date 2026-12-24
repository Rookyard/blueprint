<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/hero-night.svg">
  <img src="docs/pictures/hero-day.svg" width="100%" alt="Blueprint. See what your coding agents are building. A small town under a wide sky, where a crane sets a box into a drawing of connected boxes.">
</picture>
</p>

Blueprint is a desktop IDE for working with coding agents. It draws your project as a map: every function is a
box, and wires connect the ones that use each other. While an agent works, you can see which part of the code
it's in, read its notes on why it did something, and roll back whatever you don't like.

It runs on Windows and macOS, works with Claude Code, Codex and other agents you already have installed, and
doesn't need an account. [MIT licensed](LICENSE).

[Install](#install) ·
[Features](#features) ·
[How it works](#how-it-works) ·
[Guide](docs/GUIDE.md) ·
[Contributing](#contributing)

![An agent gets a request in the chat. The function it writes appears line by line on the right, and new boxes and wires join the blueprint in the middle.](docs/pictures/watch.gif)

<sub>Recorded in the app with the practice project, a small tea timer, at up to 2x speed. The agent here follows a
script, so you can run the same demo without an account.</sub>

## Why

Agents write code faster than you can read it. A list of changed files shows you where the edits are, but you
still have to work out what else they affect, why the agent did it that way, and how to undo the half you didn't
want.

Blueprint has the map for the first problem, notes for the second and a timeline for the third. It's also a
normal IDE, with an editor, terminal, Git, debugger and agent chat.

## Features

### A map of your code

![The practice project as a blueprint: its components, hooks, data and library as boxes, with wires between them.](docs/pictures/screens/blueprint.png)

You start with the big parts of the project. Open one to see its files, open a file to see its functions, and
open a function to get to the code. Point at a box to see its wires, focus on whatever is around it, or filter
the map to what you or a particular agent changed today. Long functions can be broken down into named steps that
read from top to bottom.

It reads JavaScript, TypeScript, Python, Go, Rust, C, C++, C#, Java, Swift, PHP, Ruby, HTML, CSS and
[a dozen more](docs/GUIDE.md#what-it-reads). There's no setup, and it adds nothing to your code.

### Notes from the agent

![A note from an agent beside the function it's about: the reason for a decision, who wrote it and when.](docs/pictures/screens/notes.png)

Agents leave notes on the functions they write: why they made a decision, how a tricky part works, what to watch
out for, or what's left to do. Point at a box to read them. You can add your own and reply to theirs. If the code
changes later, the note says it's about an older version.

### A timeline you can rewind

![The timeline: changes on a line, each with who made it, and one of them open beside it.](docs/pictures/screens/timeline.png)

The timeline records every change, whether it came from you, an agent or another program. You can roll back the
whole project, one file or one function, or take out a single change and keep everything after it. Rolling back
can be undone as well. None of this needs Git, and it covers the work you do between commits.

### Your own agents

Claude Code, Codex, GitHub Copilot CLI, Antigravity CLI, Gemini CLI, Grok Build, OpenCode and goose all run as the
programs you installed, using their own sign-in. Anything else that speaks the
[Agent Client Protocol](https://agentclientprotocol.com) works too, and so do API keys and local models. If you
only have the Claude or ChatGPT desktop app, Blueprint looks for the copy of Claude Code or Codex that came with
it, and can install one if that copy won't start.

Running commands, deleting things and touching anything outside the project all wait for your approval, and you see
exactly what would run.

"Watch your agent build" follows the function being written, letter by letter, with the code it's connected to
around it.

![Several agents on one goal, each with its own part and its own color.](docs/pictures/screens/swarm.png)

You can also split a bigger job between several agents. Each one gets its own part, either in the project folder or
in a separate copy, and Blueprint shows you where two of them edited the same function.

### Git

![The Git screen: changed files with checkboxes, the difference beside them, and a small blueprint of the functions this commit is about.](docs/pictures/screens/git.png)

Commit whole files, hunks or single lines, and see which functions a commit touches before you make it. History,
branches, pull, push, merge conflicts and stashes are here too. It uses your installed Git with your existing
settings and sign-in.

### Debugger

![A paused program: the current line in the editor with values beside it, and the way the program came lit up on the blueprint.](docs/pictures/screens/debug.png)

Set breakpoints on a line or on a box. When the program pauses, the map lights up the path it took to get there.
You can step through, inspect values, evaluate expressions, or send the error to your agent. JavaScript and
TypeScript run on your own Node.js. Python, Go, Rust, C, C++ and Ruby use
[their usual debuggers](docs/GUIDE.md#what-it-needs-for-each-language).

### Everything else

The editor has autocomplete, inline errors and multiple cursors. There's project-wide search and replace, real
terminals, and a command box that jumps to any file, function or command. Everything works from the keyboard, and
you can change every shortcut.

![The same window in all eight themes: Sunrise, Day, Sunset, Night, Cyanotype, Vellum, Carbon and High contrast.](docs/pictures/screens/themes.png)

There are eight themes. Four of them follow the time of day, and so does the sky on the home screen. If you'd
rather things stayed still, there's a calm version of every animation.

<details>
<summary>Language support in detail</summary>
<br>

| Language                                                                 | Blueprint, notes on functions, take apart | Go to where it's made, find what uses it | Suggestions, types, errors while you type | Debugger                                 |
| ------------------------------------------------------------------------ | ----------------------------------------- | ---------------------------------------- | ----------------------------------------- | ---------------------------------------- |
| TypeScript, JavaScript                                                   | Yes                                       | Yes                                      | Yes                                       | Yes                                      |
| Python, Go, Rust, C, C++, Ruby                                           | Yes                                       | Yes                                      | Only errors in how it's written           | Yes                                      |
| C#, Swift, Zig                                                           | Yes                                       | Yes                                      | Only errors in how it's written           | Yes, but not tried with the real one yet |
| Java, Kotlin, Scala, Dart, PHP, Elixir, Lua, GDScript, Shell, PowerShell | Yes                                       | Yes                                      | Only errors in how it's written           | No                                       |
| Objective-C                                                              | Yes                                       | Yes                                      | Only errors in how it's written           | On a Mac                                 |
| Vue, Svelte                                                              | Yes, script, markup and styles            | Yes                                      | No                                        | No                                       |
| HTML, CSS, SCSS, Less                                                    | Yes, and who uses which rule              | Yes                                      | No                                        | No                                       |
| More than a hundred others                                               | No                                        | No                                       | Colors                                    | No                                       |

See the guide for [what it follows in each language, and what it misses](docs/GUIDE.md#what-it-reads).

The timeline, file notes, Git, search, agents and terminals work with any file.

</details>

## Install

Download the latest version from the [Releases page](https://github.com/Rookyard/blueprint/releases/latest).

| Your computer                         | The file                                                               |
| ------------------------------------- | ---------------------------------------------------------------------- |
| Windows 10 or 11                      | `Blueprint-Setup-...-x64.exe`, or the zip to run it without installing |
| Mac with Apple silicon (M1 and later) | `Blueprint-...-mac-arm64.dmg`                                          |
| Mac with an Intel processor           | `Blueprint-...-mac-x64.dmg`                                            |

We don't have signing certificates yet, so you'll get a warning the first time you open it:

- On Windows, "Windows protected your PC" appears. Click **More info**, then **Run anyway**.
- On macOS, close the message saying the app can't be checked. Then open System Settings, go to **Privacy &
  Security**, scroll down and click **Open Anyway**.

If you'd rather not run an unsigned app, you can [build it yourself](#build-it-yourself).

On first launch you enter a name and pick a theme. Choose **Look around with the practice agent** to get your own
copy of a small project, a short tour, and a scripted agent that builds something while you watch. After that, open
your own project and connect an agent. The [guide](docs/GUIDE.md) covers every part of the app and all the shortcuts.

<p align="center">
  <img src="docs/pictures/opening.gif" width="720" alt="The opening: letters fall into place over a dotted landscape while the sky changes from night to day.">
</p>

## How it works

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/how-it-works-night.svg">
  <img src="docs/pictures/how-it-works-day.svg" width="100%" alt="An agent changes files in your project. Blueprint reads them, draws the boxes again, keeps every version on the timeline and holds the agent's notes.">
</picture>
</p>

Your project stays a normal folder, so agents, Git and your other editors keep working in it as before. Blueprint
watches the folder. When a file changes, it:

1. parses the code, using the TypeScript compiler or a parser for the other languages, and works out which functions
   use each other. It never runs your code to do this.
2. keeps the previous version in its own folder, outside your project.
3. records who made the change. Agents say what they're about to edit, so their changes carry their name. Anything
   unannounced shows up as "another program".

Agents also get three small tools: one to leave a note, one to read existing notes, and one to look up what a
function is connected to. That lets an agent check what depends on a function before changing it.

### Zoom levels

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/blueprint-levels-night.svg">
  <img src="docs/pictures/blueprint-levels-day.svg" width="100%" alt="The same drawing from far to near: the whole project, the files in one part of it, one function with what it's connected to, and that function taken apart into steps.">
</picture>
</p>

Drawing a thousand functions at once would be unreadable, so each level shows a limited amount and bundles the wires
until you go closer.

### Rolling back

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/timeline-night.svg">
  <img src="docs/pictures/timeline-day.svg" width="100%" alt="Changes on a line. Going back to an earlier point adds a new point at the end, so the work in between is still there and going back can be undone.">
</picture>
</p>

Blueprint saves the current state before it restores an older one, and adds the rollback to the end of the timeline
as a new change. Everything in between is still there. Our tests repeatedly kill the app in the middle of its work
and check that nothing was lost.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details, including why we used Electron.

## Agent support

We built each integration from the vendor's documentation, but testing them all takes accounts we don't have. This is
what has been tested so far:

| Agent                                                  | With the real program                                            | With a real account |
| ------------------------------------------------------ | ---------------------------------------------------------------- | ------------------- |
| Claude Code, Codex                                     | Yes: chat, edits, questions, commands, notes, stopping, resuming | Yes                 |
| Gemini CLI                                             | Yes: chat, edits, questions, commands                            | Yes                 |
| OpenCode                                               | Yes: chat, edits, questions, commands                            | Not yet             |
| GitHub Copilot CLI                                     | Only that it starts                                              | Not yet             |
| Antigravity CLI, Grok Build, goose                     | No, only a mock based on the protocol                            | Not yet             |
| An API key for Anthropic, OpenAI, Google or OpenRouter | Mock service only                                                | Not yet             |
| A model on your own computer                           | Mock server only                                                 | Doesn't need one    |

The copies that come with the Claude and ChatGPT desktop apps were also tested with mocks, not the real apps.

If you try one of these, [let us know how it went](https://github.com/Rookyard/blueprint/issues/new?template=agent.yml),
even if it just worked. That's the most useful thing you can send us right now. The versions we tested
are in [docs/AGENTS.md](docs/AGENTS.md).

Blueprint runs your own unmodified copy of each program. It never sees your password or copies your sign-in. None of
the companies named here made or endorse it.

## Privacy

Settings, notes, conversations and the timeline's copies of your files stay on your computer:

|                    | Windows                               | macOS                                               |
| ------------------ | ------------------------------------- | --------------------------------------------------- |
| Blueprint's folder | `%APPDATA%\Blueprint`                 | `~/Library/Application Support/Blueprint`           |
| API keys           | Encrypted by Windows for your account | Encrypted, with the encryption key in your keychain |

There's no telemetry, and we don't run a server. This is what leaves your computer:

- Your agent's provider gets what you ask, plus the code the agent reads to answer.
- Your Git server gets what you push.
- GitHub gets a request for the latest version number shortly after launch and every few hours after that. It contains
  nothing about you or your project, and you can turn it off in Settings, About.

If the app crashes, it writes a short report to the `crashes` folder, without code or keys. It's never sent anywhere,
but you can read it, delete it or attach it to an issue. [docs/SECURITY.md](docs/SECURITY.md) explains what Blueprint
can and can't protect you from.

## macOS

The Mac version is new. Our tests have built, opened and used it on one of GitHub's Macs, with Apple silicon and
macOS 26, but nobody has done a day of real work in it yet. If something seems off,
[open an issue](https://github.com/Rookyard/blueprint/issues/new/choose). [docs/MAC.md](docs/MAC.md) lists what was
and wasn't tested.

macOS only lets signed apps update themselves. Until ours is signed, Blueprint tells you about a new version and opens
the download page. On Windows, updates install when you close the app.

## Build it yourself

You need [Node.js](https://nodejs.org) 22.12 or newer and Git.

```
git clone https://github.com/Rookyard/blueprint
cd blueprint
npm install
npm run dev
```

This opens the app and reloads it as you edit the code. The first run downloads Electron, which is about 100 MB. To
make an installer:

```
npm run dist:win       an installer and a zip, on Windows or Linux
npm run dist:mac       a dmg and a zip, on a Mac
```

The results go in `release`.

<details>
<summary>More about builds</summary>
<br>

- `npm run dist:win -- --quick` is much faster but makes a bigger file. `-- --arm64` builds for Windows on Arm.
- The Windows installer is per-user and doesn't need admin rights. Uninstalling removes only what it installed. Your
  settings, timeline and notes stay unless you tick the box, and your projects are never touched.
- Apps you build yourself don't check for updates.
- Linux isn't supported, but the app runs there well enough to develop on.

</details>

## Contributing

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/change-night.svg">
  <img src="docs/pictures/change-day.svg" width="100%" alt="The way of a contribution: an idea, an issue, a change with a test and a picture, a review, and merged.">
</picture>
</p>

Bug reports and ideas go in [issues](https://github.com/Rookyard/blueprint/issues/new/choose). If you want to write
code, [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup and how to add a language, theme, agent or debugger. Please
report security problems privately, as described in [docs/SECURITY.md](docs/SECURITY.md).

Here's how the code is laid out:

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/parts-night.svg">
  <img src="docs/pictures/parts-day.svg" width="100%" alt="The code as boxes with wires: shared promises, core with what Blueprint knows, main for the desktop, renderer for the screens, web for the preview, and the bridge that agents start.">
</picture>
</p>

## Known limitations

- Only Claude Code, Codex and Gemini CLI have been tested with a real account (see [agent support](#agent-support)).
- The installers aren't signed.
- Autocomplete and most error marks only work for TypeScript and JavaScript.
- The debugger can't debug a page in a browser.
- There are no extensions, and the interface is only in English.

Plans are in [docs/ROADMAP.md](docs/ROADMAP.md).

## License

[MIT](LICENSE). Bundled packages are credited in
[resources/THIRD-PARTY-NOTICES.txt](resources/THIRD-PARTY-NOTICES.txt).

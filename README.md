<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/hero-night.svg">
  <img src="docs/pictures/hero-day.svg" width="100%" alt="Blueprint. See what your coding agents are building. A small town under a wide sky, where a crane sets a box into a drawing of connected boxes.">
</picture>
</p>

**Blueprint is a desktop IDE that shows you what your coding agents are building.** Every function in your
project is a box, and wires run between the ones that use each other. You see where an agent is working,
read why it built something, and go back to any earlier point when you don't like it.

For Windows and macOS. Free and open source, under the [MIT license](LICENSE). It works with Claude Code,
Codex and other agents you already have, and there's no account to make.

[Try it](#try-it-in-two-minutes) ·
[What it does](#what-you-can-do-with-it) ·
[How it works](#how-it-works) ·
[Guide](docs/GUIDE.md) ·
[Take part](#take-part)

![An agent gets a request in the chat. The function it writes appears line by line on the right, and new boxes and wires join the blueprint in the middle.](docs/pictures/watch.gif)

<sub>The app's own screens with its practice project, a small tea timer, at up to twice the speed. This agent follows
a script, so you can play the same thing yourself in two minutes, without an account.</sub>

## Why

Agents write code faster than you can read it. A list of changed files tells you where something happened.
It doesn't tell you what the change is connected to, why it was made that way, or how to get rid of the half
you didn't want.

Blueprint answers those three with a drawing, notes and a timeline. Around them is what you'd expect from an
IDE: an editor, a terminal, Git, a debugger and a chat with your agents.

## What you can do with it

### See the whole project, then one function

![The practice project as a blueprint: its components, hooks, data and library as boxes, with wires between them.](docs/pictures/screens/blueprint.png)

The blueprint starts with the big parts of your project. Open one and you see its files. Open a file and you
see its functions. Open a function and you're in its code. Point at a box to see its wires, narrow the
picture down to what's around it, or show only what changed today, by you or by one agent. A long function
can be taken apart into named steps that read from top to bottom.

It reads JavaScript, TypeScript, Python, Go, Rust, C, C++, C#, Java, Swift, PHP, Ruby, HTML and CSS, and
[a dozen more](docs/GUIDE.md#what-it-reads). There's nothing to set up, and nothing is added to your code.

### Read why it's like this

![A note from an agent beside the function it's about: the reason for a decision, who wrote it and when.](docs/pictures/screens/notes.png)

Agents that work here leave notes on the functions they build: a decision, something hard to follow, a trap,
or work that's left. Point at a box and you read them, with who wrote it and when. Write your own, and answer
theirs. When the code changes later, the note says that it's about an older version.

### Go back whenever you like

![The timeline: changes on a line, each with who made it, and one of them open beside it.](docs/pictures/screens/timeline.png)

Every change is on the timeline, whether you made it, an agent or another program. Go back with the whole
project, with one file or with one function. Or take out a single change and keep everything after it. Going
back can be undone too. It doesn't need Git, and it also keeps what happens between two commits.

### Bring the agents you have

Claude Code, Codex, GitHub Copilot CLI, Antigravity CLI, Gemini CLI, Grok Build, OpenCode and goose run as
the programs you installed, with their own sign-in. So does any other program that speaks the
[Agent Client Protocol](https://agentclientprotocol.com). If you only have the Claude or ChatGPT desktop app,
Blueprint looks for the Claude Code or Codex that came with it, and can install one next to it when that one
doesn't start. Or use an API key, or a model on your own computer.
Commands, deleting and anything outside the project wait for your yes, and you see exactly what would run.

When you ask for something, "Watch your agent build" shows the one function that's being written, letter by
letter, with what it's connected to around it.

![Several agents on one goal, each with its own part and its own color.](docs/pictures/screens/swarm.png)

A bigger job can go to several agents at once. Each gets its own part, in the project folder or in a copy of
its own, and when two of them meet in the same function you see where.

### Commit what you understand

![The Git screen: changed files with checkboxes, the difference beside them, and a small blueprint of the functions this commit is about.](docs/pictures/screens/git.png)

Choose files, pieces or single lines, and see which functions a commit is about before you make it. History,
branches, pull, push, clashes and work put aside are here too, in plain words with Git's own word beside
them. It runs the Git you have, with your settings and your sign-in.

### Watch the program run

![A paused program: the current line in the editor with values beside it, and the way the program came lit up on the blueprint.](docs/pictures/screens/debug.png)

Put a breakpoint on a line, or on a box. While the program is paused, the blueprint lights up the way it
came, from function to function. Step, look into values, ask it something, or hand the error to your agent.
JavaScript and TypeScript run with your own Node.js. Python, Go, Rust, C, C++ and Ruby run with
[the debuggers people already use](docs/GUIDE.md#what-it-needs-for-each-language) for them.

### And the rest of an IDE

An editor with suggestions, error marks and several cursors. Search and replace in the whole project. Real
terminals. One box to go to any file, function or command. Everything works by keyboard, and you can change
every shortcut.

![The same window in all eight themes: Sunrise, Day, Sunset, Night, Cyanotype, Vellum, Carbon and High contrast.](docs/pictures/screens/themes.png)

There are eight themes. Four of them follow the time of day, and so does the sky on the home screen. If you
like it still, there's a calm version of everything that moves.

<details>
<summary><b>What each language gets</b></summary>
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

[What it follows in each language, and what it misses](docs/GUIDE.md#what-it-reads).

The timeline, notes on files, Git, search, agents and terminals work with every file.

</details>

## Try it in two minutes

**1. Get the newest version** from the [Releases page](https://github.com/Rookyard/blueprint/releases/latest).

| Your computer                         | The file                                                               |
| ------------------------------------- | ---------------------------------------------------------------------- |
| Windows 10 or 11                      | `Blueprint-Setup-...-x64.exe`, or the zip to run it without installing |
| Mac with Apple silicon (M1 and later) | `Blueprint-...-mac-arm64.dmg`                                          |
| Mac with an Intel processor           | `Blueprint-...-mac-x64.dmg`                                            |

**2. Open it.** We don't have signing certificates yet, so your system warns you the first time:

- Windows says "Windows protected your PC". Press **More info**, then **Run anyway**.
- macOS says it can't check the app. Close that message, open System Settings, **Privacy & Security**, scroll
  down and press **Open Anyway**.

Would you rather not run a file you can't check? [Build it yourself](#build-it-yourself), it takes a few
commands.

**3. Look around with the practice agent.** Say what it should call you, pick a look, and choose that button.
You get your own copy of a small project, a short walk through the app, and an agent that builds something in
it while you watch.

Then open a project of your own and connect an agent you use. The [guide](docs/GUIDE.md) goes through every
part, with all the shortcuts.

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

Your project stays a normal folder with normal files. Agents, your other editor and Git keep working in it
the way they always did. Blueprint watches that folder and does three things with every change:

1. **It reads the code,** with the TypeScript compiler or a parser for the other languages, and works out which
   functions there are and which use each other. It never runs your code to find out.
2. **It keeps the version before,** in its own folder outside your project.
3. **It writes down who did it.** An agent says what it's about to change, so the change carries its name.
   What nobody announced shows up as "another program".

Agents get three small tools along with your request: leave a note, see what a function is connected to, and
read the notes that are there. So an agent can look before it changes something half the project depends on.

### From far away to very close

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/blueprint-levels-night.svg">
  <img src="docs/pictures/blueprint-levels-day.svg" width="100%" alt="The same drawing from far to near: the whole project, the files in one part of it, one function with what it's connected to, and that function taken apart into steps.">
</picture>
</p>

A drawing of a thousand functions helps nobody. So each level shows about as much as fits in your head, and
wires are bundled until you go closer.

### Going back never loses work

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/timeline-night.svg">
  <img src="docs/pictures/timeline-day.svg" width="100%" alt="Changes on a line. Going back to an earlier point adds a new point at the end, so the work in between is still there and going back can be undone.">
</picture>
</p>

Before anything is put back, the timeline saves how things are now. Going back is then one more change at the
end of the line, and nothing in between disappears. Our tests kill the app in the middle of its work, again
and again, and look for something that got lost.

The longer version, with why it's built on Electron, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Which agents, and how sure we are

We built each one from its maker's documentation, and trying them all takes accounts we don't have. So this
is what was really tried:

| Agent                                                  | With the real program                                                     | With a real account |
| ------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------- |
| Claude Code, Codex                                     | Yes: talking, edits, questions, commands, notes, stopping, going on later | Not yet             |
| Gemini CLI, OpenCode                                   | Yes: talking, edits, questions, commands                                  | Not yet             |
| GitHub Copilot CLI                                     | Only that it starts                                                       | Not yet             |
| Antigravity CLI, Grok Build, goose                     | No, with a stand-in made from the protocol                                | Not yet             |
| An API key for Anthropic, OpenAI, Google or OpenRouter | With a stand-in for the service                                           | Not yet             |
| A model on your own computer                           | With a stand-in for the server                                            | It needs none       |

If one doesn't work for you, or if it does,
[tell us](https://github.com/Rookyard/blueprint/issues/new?template=agent.yml). Right now, nothing helps more.
Versions, sources and what each maker allows are in [docs/AGENTS.md](docs/AGENTS.md).

The copies that come with the Claude and ChatGPT desktop apps were tried with stand-ins, not with the real apps.

Blueprint starts your own copy of each program, unchanged. It never sees your password and never copies a
sign-in. None of the companies named here made or endorse Blueprint.

## What it keeps, and where

Settings, the timeline's copies of your files, notes and conversations stay on your computer:

|                    | Windows                               | macOS                                            |
| ------------------ | ------------------------------------- | ------------------------------------------------ |
| Blueprint's folder | `%APPDATA%\Blueprint`                 | `~/Library/Application Support/Blueprint`        |
| API keys           | Encrypted by Windows for your account | Encrypted, with the key to them in your keychain |

This is what leaves it, and all of it is up to you:

- **What you ask an agent** goes to that agent's provider, with the code it reads to answer you.
- **What you push** goes to your Git server.
- **"What's the newest version?"** goes to GitHub, a little after the start and then every few hours. Nothing about
  you or your project goes along. You can switch it off in Settings, About.

There are no statistics and no server of ours. If the app crashes, it keeps a short report without code or
keys in the `crashes` folder. It's never sent anywhere. You can read it, delete it, or attach it to an issue.
[docs/SECURITY.md](docs/SECURITY.md) says what Blueprint protects, and what it can't.

## On a Mac

The Mac version is new. On one of GitHub's Macs, with Apple silicon and macOS 26, it was built, opened and used
by our tests. It hasn't seen a day of real work yet. If something feels wrong on yours, please [tell us](https://github.com/Rookyard/blueprint/issues/new/choose).
What was and wasn't tested is in [docs/MAC.md](docs/MAC.md).

macOS only lets signed apps replace themselves. So until ours is signed, Blueprint says when there's a new
version and opens the page to get it. On Windows, a new version goes in when you close the app.

## Build it yourself

You need [Node.js](https://nodejs.org) 22.12 or newer and Git.

```
git clone https://github.com/Rookyard/blueprint
cd blueprint
npm install
npm run dev
```

That opens the app, and reloads it while you change the code. The first start downloads Electron, about
100 MB. For something you can install:

```
npm run dist:win       an installer and a zip, on Windows or Linux
npm run dist:mac       a dmg and a zip, on a Mac
```

You'll find them in `release`.

<details>
<summary><b>More about builds</b></summary>
<br>

- `npm run dist:win -- --quick` is much faster and makes a bigger file. `-- --arm64` makes one for Windows on Arm.
- The Windows installer installs for you alone, without an administrator. Uninstalling takes away exactly what
  it brought. Your settings, timeline and notes stay unless you tick the box, and your projects are never
  touched.
- An app you built yourself doesn't look for new versions.
- Linux isn't supported, but the app runs there well enough to work on it.
- [docs/RELEASING.md](docs/RELEASING.md) says how a version gets to the Releases page.

</details>

## Take part

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/change-night.svg">
  <img src="docs/pictures/change-day.svg" width="100%" alt="The way of a contribution: an idea, an issue, a change with a test and a picture, a review, and merged.">
</picture>
</p>

You don't have to write code. Try it with your own agent and your own project, and tell us what happened.

- **Something's wrong or missing:** [open an issue](https://github.com/Rookyard/blueprint/issues/new/choose).
- **You'd like to build something:** [CONTRIBUTING.md](CONTRIBUTING.md) goes from an idea to a merged change, and
  shows how to add a language, a theme, an agent or a debugger. It's written for coding agents too.
- **It could hurt someone:** please tell us in private first, the way [docs/SECURITY.md](docs/SECURITY.md) says.

This is where things are in the code:

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/parts-night.svg">
  <img src="docs/pictures/parts-day.svg" width="100%" alt="The code as boxes with wires: shared promises, core with what Blueprint knows, main for the desktop, renderer for the screens, web for the preview, and the bridge that agents start.">
</picture>
</p>

## What it can't do yet

- No agent has been tried with a real account yet. [The table](#which-agents-and-how-sure-we-are) says what was.
- The installers aren't signed, so your system warns you the first time.
- Suggestions and most error marks are for TypeScript and JavaScript only.
- The debugger follows programs, not a page in a browser.
- There are no extensions, and the interface is in English only.

[docs/PROGRESS.md](docs/PROGRESS.md) says what we'd like to do next.

## License

[MIT](LICENSE). Use it, change it and share it, and keep the notice. The packages it comes with are credited in
[resources/THIRD-PARTY-NOTICES.txt](resources/THIRD-PARTY-NOTICES.txt).

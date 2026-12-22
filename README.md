# Blueprint

Blueprint is a desktop IDE that shows you what your coding agents are building. Your code is drawn as
boxes with wires between them, next to an editor, a terminal and a chat with the agents you already use.
A timeline keeps every change and who made it, so you can always go back, and going back can be undone
too.

![The blueprint of a small app, with an agent at work](docs/pictures/blueprint.png)

It's early, and Windows comes first. There's no download page yet, so you make the installer yourself, below.

## Try it

You need Windows 10 or 11, [Node.js](https://nodejs.org) 22.12 or newer, and Git.

```
git clone https://github.com/Rookyard/blueprint
cd blueprint
npm install
npm run dev
```

The first start downloads Electron, about 100 MB. No agent yet? Pick "Look around with the practice agent"
when it asks. It follows a script in a small practice project and needs no account.

## What works

- **The blueprint.** Functions, components and classes as boxes, for TypeScript, JavaScript, Python, Go, Java
  and Swift, and for the scripts in Vue and Svelte files. Walk from the whole project down to one
  function, open a box to be in its code, or take a long function apart into named steps.
- **Notes.** Agents write down why they built something, on the function it's about. Hover a box to read
  them, with who and when.
- **The timeline.** Every change by you, an agent or another program. Go back with the whole project, a
  file or one function, or take out one change and keep the rest. It doesn't need Git and never touches
  yours.
- **Agents.** Claude Code, Codex, GitHub Copilot CLI, Antigravity CLI, Gemini CLI, Grok Build, OpenCode,
  goose, and any other program that speaks the Agent Client Protocol, each with its own sign-in. Or your own
  API key, or a model on your own computer. Several agents can work on parts of one goal at once.
- **Watch your agent build.** The function an agent is writing, while it's writing it.
- **The rest of an IDE.** Editor, search and replace, terminal, themes that follow the time of day, and
  everything by keyboard.

## What doesn't yet

- Only Claude Code was tried with the real program, and without an account. The others were tested against
  pretend ones written from their documentation, so expect surprises.
  [docs/AGENTS.md](docs/AGENTS.md) says how sure we are of each.
- It's built and tested on GitHub's Windows computers, but few people have used it on their own. The
  installer isn't signed, and the app doesn't update itself.
- Mac and Linux aren't supported. It runs on Linux well enough to work on it there.
- Suggestions while you type are for TypeScript and JavaScript only, and so are most error marks.
- There's no debugger, no extensions and no screen for Git. Commit in the terminal, or ask your agent.
- The interface is in English only.

## Make the installer

```
npm run dist:win
```

You'll find two files in `release`:

- `Blueprint-Setup-...exe` installs for you alone, without an administrator. You can pick the folder.
- `Blueprint-...zip` is the same app without installing: unpack it anywhere and open `Blueprint.exe`.

Windows shows a blue "Windows protected your PC" box the first time, because the installer isn't signed.
"More info" and then "Run anyway" goes on.

This works on Linux too. Add `-- --quick` for a much faster build with a bigger file, or `-- --arm64` for
Windows on Arm. Uninstalling takes away exactly what the installer brought. Your settings, timeline and
notes stay unless you tick the box, and your projects are never touched.

## What it keeps, and where

Everything stays on your computer, in `%APPDATA%\Blueprint`: settings, the timeline's copies of your
files, notes and conversations. API keys are encrypted by Windows for your account. Your code goes
nowhere except to an agent you connected. The app itself doesn't phone home, and there are no
statistics.

If it crashes, a short report without code or keys is kept in `%APPDATA%\Blueprint\crashes`. It's never
sent anywhere. You can read it, delete it or attach it to an issue.

## More

- [CONTRIBUTING.md](CONTRIBUTING.md): run it, test it, take pictures of it, send a change
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): what is where, and why
- [docs/DESIGN.md](docs/DESIGN.md): how it should look, move and sound
- [docs/AGENTS.md](docs/AGENTS.md): how each agent is run, and what its maker allows
- [docs/SECURITY.md](docs/SECURITY.md): what the app protects, what it can't, and how to report a problem
- [docs/PROGRESS.md](docs/PROGRESS.md): what's done and what comes next

## License

Not chosen yet. Until there is one, the code is here to read, and nobody has permission to reuse it. The
packages the app ships are credited in
[resources/THIRD-PARTY-NOTICES.txt](resources/THIRD-PARTY-NOTICES.txt).

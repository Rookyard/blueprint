# Blueprint

An IDE that shows you what your coding agents are building.

Your code is drawn as boxes with wires between them. Hover a box to see what it connects to, which
notes your agents left there and when. Click it and you're in the code. A timeline keeps every change,
so you can always go back, and going back can be undone too. Bring the agents you already use, one or
many at once.

It's early. There's no release to download yet, and Windows comes first.

## Try it

You need Windows 10 or 11, [Node.js](https://nodejs.org) 22.12 or newer, and Git.

```
git clone https://github.com/Rookyard/blueprint
cd blueprint
npm install
npm run dev
```

`npm run dev` opens the app and reloads it while you change the code. No agent yet? Pick "Look around
with the practice agent" when it asks. It follows a script in a small practice project and needs no
account.

## Make the installer

```
npm run dist:win
```

You'll find two files in `release`:

- `Blueprint-Setup-...exe` installs for you alone, without an administrator. You can pick the folder.
- `Blueprint-...zip` is the same app without installing: unpack it anywhere and open `Blueprint.exe`.

The installer isn't signed yet, so Windows shows a blue "Windows protected your PC" box the first time.
"More info" and then "Run anyway" goes on.

This works on Linux too, which is how it gets built most of the time. Add `-- --quick` for a much
faster build with a bigger file, or `-- --arm64` for Windows on Arm.

Uninstalling takes away exactly what the installer brought. Your settings, timeline and notes stay
unless you tick the box, and your projects are never touched.

## What it keeps, and where

Everything stays on your computer, in `%APPDATA%\Blueprint`: settings, the timeline's copies of your
files, notes and conversations. API keys are encrypted by Windows for your account. Your code goes
nowhere except to an agent you connected. The app itself doesn't phone home, and there are no
statistics.

If it crashes, a short report without code or keys is kept in `%APPDATA%\Blueprint\crashes`. It's never
sent anywhere. You can read it, delete it or attach it to an issue.

[docs/SECURITY.md](docs/SECURITY.md) says what the app protects, what it can't, and how to report a
problem.

## How it's put together

| Folder         | What's in it                                                                  |
| -------------- | ----------------------------------------------------------------------------- |
| `src/core`     | What Blueprint knows: files, boxes and wires, the timeline, notes, agents     |
| `src/main`     | The desktop side: windows, real files, programs, the terminal, secure storage |
| `src/renderer` | Everything you see                                                            |
| `src/shared`   | The promises between those three                                              |
| `src/web`      | The same app in a browser, with files in memory. For tests and pictures       |
| `resources`    | The practice project, icons and license notices                               |
| `packaging`    | The installer                                                                 |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the choices, and
[docs/DESIGN.md](docs/DESIGN.md) how it should look and sound.

## Checks

```
npm run typecheck
npm run lint
npm test
npm run build && npm run e2e     uses the real app like a person would
```

On GitHub, "Check" runs the first three for every pull request. "Windows" builds the real installer,
installs it, uses the installed app and takes it off again. Windows minutes are limited, so that one
runs when someone starts it by hand (Actions, Windows, Run workflow) or pushes a branch called
`windows/something`.

Every package the app ships is credited in
[resources/THIRD-PARTY-NOTICES.txt](resources/THIRD-PARTY-NOTICES.txt). `npm run notices` rewrites it
and stops when a license isn't on the list of ones we can ship.

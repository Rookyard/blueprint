# Guide

How to use Blueprint, part by part. You don't have to read it from top to bottom: the app shows you around
the first time you open a project, and every button says what it does.

Keys are written the Windows way. On a Mac, read `Ctrl` as ⌘ and `Alt` as ⌥. Where a Mac does it differently,
[the list at the end](#every-shortcut) says so. You can change every shortcut in Settings, Keyboard.

- [The first start](#the-first-start)
- [The window](#the-window)
- [The blueprint](#the-blueprint)
- [Take it apart](#take-it-apart)
- [Notes](#notes)
- [The timeline](#the-timeline)
- [Agents](#agents)
- [Several agents at once](#several-agents-at-once)
- [Git](#git)
- [The debugger](#the-debugger)
- [Files and search](#files-and-search)
- [The editor](#the-editor)
- [The terminal](#the-terminal)
- [How it looks and moves](#how-it-looks-and-moves)
- [New versions](#new-versions)
- [When something's wrong](#when-somethings-wrong)
- [Every shortcut](#every-shortcut)

## The first start

The very first time, a short film takes over the whole screen. Any key or click skips it, and Settings, You can play
it again. After that, Blueprint asks three things: what to call you, which look you like, and
which agent you'd like to use. You can leave the last one for later. **Look around with the practice agent** opens
a small project, a tea timer called Kettle, with an agent that follows a script. You get your own copy, so change
anything you like.

The first time a project opens, a short walk goes through the parts of the window with your own code in them.
`Escape` ends it. "Show me around" in the command box, or the button in Settings, You, brings it back.

At home you find your projects as houses in a town. Open a folder with the button, or drop one on the window.
"New project" asks for a name, a place and a language, and shows a building going up while you answer. With
"Start on a baseplate" the folder starts with a small program that runs, one test and a README. If you write a
message, your agent starts on it when the project opens. Nothing is installed or run for you.

![The home screen: a greeting on the sky of the hour, two buttons, and a row of houses that are your projects.](pictures/screens/home.png)

## The window

- **At the top left** is the project's name. Its menu switches between projects.
- **The field in the middle** goes anywhere. `Ctrl+P` opens it: type a part of a file's or function's name. Start
  with `>` for a command, `@` for a function in this file, `:` for a line. `Ctrl+Enter` opens what you picked
  beside what you have.
- **The sidebar** has a tile for each big view: blueprint, timeline, notes, search, Git and agents. `Alt` and the
  number of a tile opens it. Your open tabs are below them, and your files below that.
- **The right side** holds the chat, "Watch your agent build", the notes on this file and the debugger. `Ctrl+J`
  shows or hides it.
- **The bottom** holds the terminal, and beside it what a program says that you run with the debugger.

`Ctrl+\` puts a tab beside another one. `Shift+F11` leaves only the tab in front. `F6` goes from part to part by
keyboard, and `Alt+Left` goes back to where you were. Drag the edge of a panel to change its size, and double-click the
edge for the usual size.

## The blueprint

![The practice project as a blueprint: its components, hooks, data and library as boxes, with wires between them.](pictures/screens/blueprint.png)

Every box is something in your code, and its color says what kind: a function, a component, a hook, a class, a
value or a file. A wire goes from the one that uses something to the one it uses. A lighter wire means "probably":
the code doesn't say for sure.

- **Go closer.** Click a part of the project to go in, then a file, and you see its functions. `Escape` goes out
  again.
- **Point at a box** to see its wires, its notes, who uses it and when it last changed. By keyboard that's
  `Alt+Enter`.
- **Click a function** to pick it. Its wires stand out and a few buttons appear beside it. Double-click it, or press
  `Enter`, to go to its code. `Space` shows the code beside the drawing instead, and you can change it there.
- **Focus on this** (`F`) leaves only what's connected to a box, one to three steps around it.
- **What changed** shows only the boxes that changed today, by you or by one agent, with what they're connected
  to.
- **Move a box** and it stays where you put it. `Ctrl+Z` puts it back, and "Tidy up", with a right-click on the paper,
  puts everything back.
- **Put a frame** around boxes that belong together (`C`), and give it a title.
- **Save a picture** of what you see, as PNG or SVG, with a right-click on the paper.

The button at the top right turns the drawing into a list with the same boxes, which is quicker to read for some
people and works well with a screen reader.

| On the drawing |                                                                        |
| -------------- | ---------------------------------------------------------------------- |
| `Arrow keys`   | To the next box in that direction, along the wires where there are any |
| `Enter`        | Go in, or to the code                                                  |
| `Space`        | The code beside the drawing                                            |
| `F`            | Focus on this box                                                      |
| `C`            | Put a frame around the box, or around all you picked                   |
| `+` `-` `0`    | Closer, further, fit to the screen                                     |
| `Escape`       | Go out                                                                 |

### What it reads

In all of these you get boxes and wires, notes, `F12` and `Shift+F12`, and [functions taken apart](#take-it-apart). The
table says what the wires follow and what they miss.

| Language | What it follows | What it doesn't see | [Debugger](#what-it-needs-for-each-language) |
| --- | --- | --- | --- |
| TypeScript, JavaScript | Calls by type, with what React, Vue and Nuxt add | Names that are only put together while the program runs | Yes |
| Vue, Svelte | One box for each component: its script, its markup and its styles | What a plugin writes into it | No |
| Python | Calls through imports, classes and written types | Without written types, some wires are only likely | Yes |
| Go | Calls by type, also through interfaces and embedded types | Code that a generator would still have to write | Yes |
| Java | Calls by type, with inheritance and overloads | What annotations add, like Lombok's getters. Calls to and from Kotlin | No |
| Kotlin | Calls by type, through extensions, flows, `with` and `apply`. A `@Composable` is a component | Calls to and from Java | No |
| Scala | Calls by type, through traits, companions, cases, `for` and implicit classes. Scala 3 too, with `enum`, `extension` and `given` | What's handed over as `implicit` or `using`, and what macros write | No |
| C# | Calls by type, through interfaces, extension methods, LINQ and partial classes, with ASP.NET's services and Unity's messages | Razor and XAML files | Yes, but see below |
| Swift | Calls by type, through extensions and protocols. A SwiftUI view is a component | What a macro writes | Yes, but see below |
| Rust | Calls through modules, crates of a workspace, traits, closures, and inside macros | What a macro writes | Yes |
| C | Calls through headers, macros and structs of functions | A `#define` for a plain value has no box | Yes |
| C++ | Calls by type, through namespaces, templates, overrides, lambdas and smart pointers, and from a Qt signal to its slot | Operators. Overloads that take the same number of things are one | Yes |
| Objective-C | Messages by type, with categories, protocols, properties and blocks | C++ inside a `.mm` file is only partly seen | On a Mac |
| Zig | Calls through imports, types that are values, and functions that make types | What only `comptime` works out | Yes, but see below |
| Dart | Calls by type, through parts, exports and mixins. A Flutter widget is a component | Code that `build_runner` would still have to write | No |
| PHP | Calls through namespaces, `use`, `require` and traits, and types in comments, with Laravel's routes and WordPress' hooks | Blade templates | No |
| Ruby | Calls through modules, blocks and what `new` makes, with Rails' models, routes and jobs, and RSpec | Ruby has no written types, so some wires are only likely. What a gem adds by itself | Yes |
| Elixir | Calls through aliases, pipes, protocols and behaviours, with Phoenix' routes and pages. All clauses of a function are one box | What a macro writes | No |
| Lua | Calls through `require`, tables, metatables and the usual ways to make classes, with LÖVE and Roblox (Luau) | Calls inside Luau's `{}` texts | No |
| GDScript | Every script is a class. Calls through singletons, scenes and signals | Shaders, and scripts in C#, which count as C# | No |
| Shell | Functions, also from scripts that `source` brings in | Scripts that another one only runs have no wire. Much of what only zsh knows | No |
| PowerShell | Functions and classes, also from modules and through `.`, and what comes along a pipe | Names have to be written the same way, capitals too. A script that another one only runs has no wire | No |
| HTML | The page, and the elements that a script or a style is about | Pages that a program puts together | No |
| CSS, SCSS, Less | Groups of rules, and which page, component or script uses them | Class names that are put together while the program runs | No |

A lighter wire means probably: the name fits, and nothing says for sure. Other files are text, with colors for more than
a hundred languages. A project with none of these languages has no boxes, and everything else works as usual.

## Take it apart

Long functions are hard to read. `Alt+A` in the editor, or "Take it apart" on a box, pulls one into steps with a
name each, in the order they happen: "Remember total and left", "When running changes, repeat every 200 ms". Open a
step to see its smaller steps, and press `C` for its code. "Together" puts it back into plain code.

Nothing in your file changes, and no agent is involved. The names come from the code itself. If a step
should be a function of its own, its menu can ask your agent for that.

## Notes

![A note from an agent beside the function it's about: the reason for a decision, who wrote it and when.](pictures/screens/notes.png)

A note is about one function or file, and it's one of four kinds: **why** it's like this, **how** it works,
be **careful** here, or something **to do**. Agents write one when they add or change a function. `Alt+N` writes your
own. You can answer a note, tick off a to do, and send a note to an agent.

When the code changes after a note was written, the note says so. When the function is gone, the note is kept and you can
move it to where it belongs now.

Settings, Agents says whether agents write notes always, only when you ask, or never. Settings, Notes says where notes
live: on this computer, or in a `.blueprint` folder in the project, so that your team gets them too.

## The timeline

![The timeline: changes on a line, each with who made it, and one of them open beside it.](pictures/screens/timeline.png)

Every change to your project is a point on the line, with who made it: you, an agent, or another program. Pick one
to see what changed, as text or as boxes ("What it touched").

- **Go back to here** makes the whole project like it was then. You see which files change first. What you
  had is saved, and "Undo" is one press away.
- **Bring back one file, or one function,** from the menu beside a file.
- **Take out just this change** removes one change and keeps everything after it. If later work was built on top of it,
  Blueprint says so and changes nothing.
- **Save this point** (`Alt+S`) before you try something. Points you name or pin are never cleaned up.
- **Compare two points** by holding `Shift` while you pick the second.
- **Find** by words, a file, a function, or a person.

The timeline doesn't need Git and never touches your repository. It keeps 90 days, and up to 1 GB for each project.
Both are in Settings, Timeline. Files over 5 MB and files that `.gitignore` leaves out aren't copied, so you can't go
back to an older version of those.

## Agents

### Connect one

"Connect an agent" is on the home screen, in the chat and in Settings, Agents. Blueprint looks for the ones that are
installed and says which are signed in. For the others, "How to get it" shows the maker's own command, and one press
runs it in a terminal you can see. "It's somewhere else" points at a program that Blueprint didn't find. "Sign in" opens
the program's own sign-in in a terminal. Blueprint never sees your password.

**You have the Claude or ChatGPT desktop app?** Blueprint uses Claude Code and Codex, the programs behind them. When the
app brought one that starts, it's on the list as "Came with the Claude app". When it didn't, "Install it here" puts
one next to it. For Claude you sign in once more, because the app keeps its own sign-in to itself.

You can also use a key from Anthropic, OpenAI, Google or OpenRouter, connect a model that runs on your own computer, or
add any program that speaks the Agent Client Protocol by its command. Some agents can be connected twice, to keep work and
personal apart. [AGENTS.md](AGENTS.md) says what each of them can do here, and what its maker allows.

### Ask for something

`Ctrl+Shift+J` opens the chat. Write what you'd like and press `Enter`. `Shift+Enter` starts a new line. Type `@` to
point at a file or function, or drop files and pictures on the field. While an agent works you can write the
next thing already: it waits in line. `Arrow up` in an empty field brings back what you wrote before.

Every box, note, file and step has "Ask an agent about this", which brings it along.

### Say yes or no

Agents ask before they run a command, delete something, open a web page or leave the project, and you see exactly what
would happen. "Always" holds for that one thing, for that agent, in this project. "What you always allow", in the
chat's menu, takes it back. Settings, Agents has the choice between asking about everything, risky steps, or nothing.

An agent isn't in a cage. Read [SECURITY.md](SECURITY.md) once before you let one work without asking.

### Watch it build

`Alt+W` opens "Watch your agent build": the function that's being written, letter by letter, with the boxes around it
and a list of what it did so far. Click or type somewhere else and it lets go, until you press "Follow again". When the agent is
done, "Play it again" shows every edit once more, at your pace.

## Several agents at once

![Several agents on one goal, each with its own part and its own color.](pictures/screens/swarm.png)

"Start a swarm", in the Agents view, gives a few agents a part of the same goal. Write the parts yourself, or ask one agent
to split up the work and change what you don't like.

They work in one of two ways:

- **Same folder.** Everyone works in the project, and you see each change right away. When two change the same
  function, you see where, and the later one checks it when its turn ends.
- **A copy each.** Everyone gets a copy of the project. You bring in the work of each when it's done, and choose
  where two versions of a line meet.

The timeline keeps a point from right before they start. How many work at the same time is in Settings, Agents. More agents
finish sooner, and use up your plans faster.

## Git

![The Git screen: changed files with checkboxes, the difference beside them, and a small blueprint of the functions this commit is about.](pictures/screens/git.png)

The Git view uses the Git on your computer, with your settings and your sign-in. If Git isn't there, it says how
to get it. If the project doesn't use it yet, one button starts it.

- **Changes** has what's different since the last commit. Tick files, pieces or single lines, write a message and commit. "This
  commit" shows the functions it's about, as a small blueprint. An agent can write the message for you, and
  you change what you like.
- **History** draws the commits on a line, with branches. Pick one to see what it did, take it out again with a new
  commit, or copy its number.
- **Branches** switches, makes, renames and removes them, and brings one into another. If you have open changes, you
  choose: take them along, or put them on the shelf. The branch you're on is in the title bar.
- **Pull, push and fetch** say in words what the server has that you don't, and the other way around. Pushing never
  writes over work you haven't seen. In Settings, Git you can have Blueprint look on the server every few minutes. That changes
  none of your files.
- **Clashes,** where both sides changed the same lines, open with the two versions next to each other. Take one, take both, or
  write it yourself. You can also give up, and everything is as it was.

Before anything here changes your files, the timeline keeps a point, so throwing away the wrong thing isn't the end.
In the editor, thin bars mark lines that changed since the last commit.

When a push needs you to sign in, Blueprint uses the sign-in Git has. If that doesn't work, it says which
command to run once in the terminal. If a project comes with Git settings that would run programs of their own or
send your work somewhere else, nothing runs until you've seen them and said yes.

## The debugger

![A paused program: the current line in the editor with values beside it, and the way the program came lit up on the blueprint.](pictures/screens/debug.png)

1. Click beside a line number, or press `F9`, to put a breakpoint there. The program will stop before that line runs.
2. Press `F5`. The first time, a list shows what can be started: scripts, files and tests of this project. After
   that, `F5` does the same thing again.
3. When it stops, you see values beside the code, and the blueprint lights up the way the program came.

| While it's paused |                                               |
| ----------------- | --------------------------------------------- |
| `F5`              | Go on                                         |
| `F10`             | Step over: run this line and stop at the next |
| `F11`             | Step into the function that's called here     |
| `Shift+F11`       | Step out: run until this function is done     |
| `Shift+F5`        | Stop the program                              |

- **A breakpoint can wait for something.** Right-click it to stop only when a condition is true, only from a certain time
  on, or to write a line down instead of stopping.
- **Boxes too.** "Stop here" in a box's menu stops when that function is called.
- **Values.** Point at a name in the code, or open the Debug panel for all of them, for how the program got here, and for
  what you want to keep an eye on. You can change a value while the program waits.
- **Ask it something.** Type an expression where the program's output is, and it answers with what it knows at that point.
- **Errors.** It stops at errors nobody caught. "Ask your agent about this" puts the error, the way there and the
  values in a message, which you read and send yourself.

### What it needs for each language

The debugger uses the tools of the language itself, the ones you have or would install anyway. If something is
missing, Blueprint says which command gets it. It doesn't install anything by itself, and it builds only after `F5`.

| Language | What it needs | What you can start | Tried with the real one |
| --- | --- | --- | --- |
| JavaScript and TypeScript | Node.js | Scripts from `package.json`, files, tests | Yes |
| Python | `debugpy` in the project's environment | Files, modules, tests | Yes |
| Go | Delve | Packages, tests, single files | Yes |
| Rust | Cargo and LLDB | Programs, examples, tests of a package or of one file, a file by itself | Yes, but not on Windows |
| C and C++ | A compiler, and LLDB or GDB 14 and newer | CMake and Make targets, a file by itself, a program that's there already | Yes |
| Objective-C | Apple's command line tools | The same as C | Only on a Mac |
| Ruby | `rdbg`, which comes with Ruby 3.1 and newer | Scripts, tests, RSpec, the Rails server | Yes |
| C# and F# | The .NET SDK 8 or newer, and `netcoredbg` | Projects that make a program | Not yet |
| Zig | Zig and LLDB | Programs from `build.zig`, a file by itself, the tests in a file | Not yet |
| Swift | Swift with its own LLDB (Xcode has it) | Programs of a package, `main.swift` by itself | Not yet |

"Not yet" means that it was only tried with a debugger that pretends. Tell us how it goes.

LLDB means `lldb-dap`. On a Mac it comes with Apple's command line tools (Xcode 16 and newer), on Windows with LLVM.

Good to know:

- **Rust, C and C++ on Windows.** Programs built with Microsoft's tools, which is how Rust does it there by default,
  keep what a debugger needs in a separate `.pdb` file. LLDB reads it: lines, steps and simple values work. Lists,
  texts and maps can look raw. Programs built with Clang or MinGW show all of it.
- **On Windows these programs can open a window of their own**, and print and read there.
- **CMake.** Set up a build folder once, with `-DCMAKE_BUILD_TYPE=Debug`. Blueprint finds it and builds the target you
  pick. A release build runs too, but lines and values are missing, and Blueprint says so.
- **Rust.** It stops at every panic, with what the panic says. You can ask for names, fields and sums, not for functions.
- **C and C++.** "Every error" also stops where something is thrown, before anybody catches it.
- **Ruby.** Pointing at a name shows it. Behind a dot everything in Ruby runs something, so ask for that yourself.
- **C#.** What you type doesn't reach the program while it's debugged. Test projects can't be started here yet.

Only programs you start are followed, and only on this computer. Pages in a browser aren't, for now.

## Files and search

The list in the sidebar shows folders. Its title switches to "By what they are" or "Recently changed". Dots
show who changed a file lately. Start typing in the list to find a file. Drag to move, hold `Ctrl` while you drop to copy.

| In the list |                                                |
| ----------- | ---------------------------------------------- |
| `Enter`     | Open it. `Ctrl+Enter` opens it beside          |
| `Space`     | Have a look and stay in the list               |
| `F2`        | Rename                                         |
| `Ctrl+D`    | Duplicate                                      |
| `Delete`    | Move to the Recycle Bin, or the Trash on a Mac |
| `Ctrl+Z`    | Take back the last delete, move or new name    |

`Ctrl+Shift+F` searches in all files. Whole words, capitals and patterns are the buttons in the field, and replacing goes
on the timeline as one change you can take back. `F4` goes to the next result from anywhere.

## The editor

It has what you'd expect: several cursors (`Ctrl+D` also picks the next one like this), folding, find and replace, and
colors for more than a hundred languages. For TypeScript and JavaScript there are suggestions, types and errors too.
The other languages the blueprint reads show when a line can't be read.

- `F12` goes to where something is made, and `Shift+F12` shows what uses it. `Ctrl`-click works too.
- `Alt+B` shows the function you're in on the blueprint.
- Marks beside functions say that there's a note, or that an agent changed it lately. Click one to see what.
- If a file changes on the disk while you have unsaved work in it, you get to compare and choose. Nothing is written over
  quietly.

`Ctrl+S` saves. Settings, Editor can also save by itself, a moment after you stop typing.

## The terminal

`` Ctrl+` `` opens it, `` Ctrl+Shift+` `` makes another one. They're real shells, in the project's folder: PowerShell, Command
Prompt, Git Bash or WSL on Windows, and your own shell on a Mac. Settings, Terminal says which one opens.

`Ctrl+C` copies when something is selected and stops the program when nothing is. `Ctrl+Shift+F` finds in the output.
`Ctrl`-click opens a link, or a file at its line. Pasting several lines asks first, because some shells run them right away.

## How it looks and moves

![The same window in all eight themes: Sunrise, Day, Sunset, Night, Cyanotype, Vellum, Carbon and High contrast.](pictures/screens/themes.png)

Settings, Appearance has the eight themes. "Follow the time of day" goes through Sunrise, Day, Sunset and Night, at hours you
can move. The opening can play every time, once a day or never. "Calm" keeps everything still that only moves for show, and
Blueprint follows your system's setting for that unless you say otherwise.

`Ctrl+=` and `Ctrl+-` make everything bigger or smaller. On Windows, a contrast theme from the system comes before ours.

## New versions

Blueprint asks GitHub now and then whether there's a newer version, and sends nothing about you with it. On Windows it
downloads the new one and puts it in place when you close the app, or right away if you ask. On a Mac it tells you, and
you get it from the page. Settings, About has the choice: install it, only tell me, or don't look.

The zip for Windows, and an app you built yourself, don't update themselves.

## When something's wrong

- **An agent doesn't answer.** The conversation says what happened and has a button for what would help. If it doesn't, try
  the same agent in the terminal: when it doesn't work there either, the problem is between it and its maker.
- **The blueprint misses something.** Files that `.gitignore` leaves out aren't drawn, and neither are folders that tools make,
  such as `node_modules`. Code that's half written keeps its last good drawing.
- **Something you did is gone.** Look on the timeline before anything else. Right after you removed a file it's also in the Recycle
  Bin or the Trash.
- **The app closed by itself.** There's a short report in `%APPDATA%\Blueprint\crashes`, or
  `~/Library/Application Support/Blueprint/crashes` on a Mac. It has no code and no keys in it, and it's never sent.
  [Attach it to an issue](https://github.com/Rookyard/blueprint/issues/new?template=bug.yml) if you can.
- **You want to start over.** Close the app and move its folder away: `%APPDATA%\Blueprint`, or
  `~/Library/Application Support/Blueprint`. That's also where the timeline and your notes are, so keep the folder until
  you're sure.

## Every shortcut

Change any of them in Settings, Keyboard. Commands without a shortcut are in the command box, `Ctrl+Shift+P`, and you can
give them one.

<!-- shortcuts: written by src/renderer/app/guide.test.ts -->

### Agents

| | Windows | Mac |
| --- | --- | --- |
| New conversation with an agent | `Ctrl+Shift+N` | `⇧⌘N` |
| Watch your agent build | `Alt+W` | `⌥⌘J` |

### App

| | Windows | Mac |
| --- | --- | --- |
| Settings | `Ctrl+,` | `⌘,` |

### Blueprint

| | Windows | Mac |
| --- | --- | --- |
| Find a box | `Ctrl+F` | `⌘F` |
| Show the blueprint | `Alt+1` | `⌥⌘1` |

### Code

| | Windows | Mac |
| --- | --- | --- |
| Take this function apart | `Alt+A` | `⌥⌘A` |

### Debug

| | Windows | Mac |
| --- | --- | --- |
| Go on until the next breakpoint | `F5` | `F5` |
| Run it again from the start | `Ctrl+Shift+F5` | `⇧⌘F5` |
| Run it and stop at breakpoints | `F5` | `F5` |
| Run to the line you are on | `Ctrl+F10` | `⌘F10` |
| Show or hide the debugger | `Ctrl+Shift+D` | `⇧⌘D` |
| Show or hide what the program says | `Ctrl+Shift+Y` | `⇧⌘Y` |
| Step into the call | `F11` | `⌘;` |
| Step out of this function | `Shift+F11` | `⇧⌘;` |
| Step over | `F10` | `⌘'` |
| Stop on this line, or not anymore (breakpoint) | `F9` | `F9` |
| Stop the program | `Shift+F5` | `⇧F5` |

### Edit

| | Windows | Mac |
| --- | --- | --- |
| Copy lines down | `Alt+Shift+Down` | `⌥⇧↓` |
| Copy lines up | `Alt+Shift+Up` | `⌥⇧↑` |
| Delete lines | `Ctrl+Shift+K` | `⇧⌘K` |
| Find in this file | `Ctrl+F` | `⌘F` |
| Match before this one | `Shift+F3` | `⇧⌘G` |
| Move lines down | `Alt+Down` | `⌥↓` |
| Move lines in | `Ctrl+]` | `⌘]` |
| Move lines out | `Ctrl+[` | `⌘[` |
| Move lines up | `Alt+Up` | `⌥↑` |
| New line above | `Ctrl+Shift+Enter` | `⇧⌘↩` |
| New line below | `Ctrl+Enter` | `⌘↩` |
| Next match | `F3` | `⌘G` |
| Replace in this file | `Ctrl+H` | `⌥⌘F` |
| Turn lines into a comment or back | `Ctrl+/` | `⌘/` |
| Wrap in a comment | `Alt+Shift+A` | `⌥⇧⌘A` |

### File

| | Windows | Mac |
| --- | --- | --- |
| Save | `Ctrl+S` | `⌘S` |
| Save all files | `Ctrl+Shift+S` | `⇧⌘S` |

### Files

| | Windows | Mac |
| --- | --- | --- |
| Go to the file list | `Ctrl+Shift+E` | `⇧⌘E` |
| New file | `Ctrl+N` | `⌘N` |
| Next search result | `F4` | `F4` |
| Previous search result | `Shift+F4` | `⇧F4` |
| Search in files | `Ctrl+Shift+F` | `⇧⌘F` |

### Git

| | Windows | Mac |
| --- | --- | --- |
| Change before this one since the last commit | `Alt+Shift+F5` | `⌥⇧F5` |
| Next change since the last commit | `Alt+F5` | `⌥F5` |
| See what changed in Git | `Ctrl+Shift+G` | `⌃⇧G` |
| Switch to another branch | `Ctrl+Shift+B` | `⇧⌘B` |

### Go

| | Windows | Mac |
| --- | --- | --- |
| Back to where you were | `Alt+Left` | `⌃⌘←` |
| Forward again | `Alt+Right` | `⌃⌘→` |
| Go to a file or function | `Ctrl+P` | `⌘P` |
| Go to a function in this file | `Ctrl+Shift+O` | `⇧⌘O` |
| Go to a line | `Ctrl+G` | `⌃G` |
| Go to where this is made | `F12` | `F12` |
| Next problem | `F8` | `F8` |
| Problem before this one | `Shift+F8` | `⇧F8` |
| Run a command | `Ctrl+Shift+P` | `⇧⌘P` |
| Show this in the blueprint | `Alt+B` | `⌥⌘B` |
| Show what this is | `Alt+Enter` | `⌥↩` |
| Show what uses this | `Shift+F12` | `⇧F12` |

### Notes

| | Windows | Mac |
| --- | --- | --- |
| Show all notes | `Alt+3` | `⌥⌘3` |
| Show what this connects to | `Alt+Enter` | `⌥↩` |
| Write a note | `Alt+N` | `⌥⌘N` |

### Project

| | Windows | Mac |
| --- | --- | --- |
| Close project and go home | `Ctrl+Shift+W` | `⇧⌘W` |
| Open another folder | `Ctrl+O` | `⌘O` |

### Selection

| | Windows | Mac |
| --- | --- | --- |
| Also select the next one like this | `Ctrl+D` | `⌘D` |
| Another cursor above | `Ctrl+Alt+Up` | `⌥⌘↑` |
| Another cursor below | `Ctrl+Alt+Down` | `⌥⌘↓` |
| Select every one like this | `Ctrl+Shift+L` | `⇧⌘L` |
| Select the line | `Ctrl+L` | `⌘L` |

### Tabs

| | Windows | Mac |
| --- | --- | --- |
| Close tab | `Ctrl+W` | `⌘W` |
| Move tab down | `Ctrl+Shift+Page Down` | `⌃⌘↓` |
| Move tab up | `Ctrl+Shift+Page Up` | `⌃⌘↑` |
| Next tab | `Ctrl+Page Down` | `⇧⌘]` |
| Open the last closed tab again | `Ctrl+Shift+T` | `⇧⌘T` |
| Previous tab | `Ctrl+Page Up` | `⇧⌘[` |
| Switch tabs the other way | `Ctrl+Shift+Tab` | `⌃⇧⇥` |
| Switch to the last used tab | `Ctrl+Tab` | `⌃⇥` |

### Terminal

| | Windows | Mac |
| --- | --- | --- |
| New terminal | `` Ctrl+Shift+` `` | `` ⌃⇧` `` |
| Show or hide the terminal | `` Ctrl+` `` | `` ⌃` `` |

### Timeline

| | Windows | Mac |
| --- | --- | --- |
| Open the timeline | `Alt+2` | `⌥⌘2` |
| Save this point on the timeline | `Alt+S` | `⌥⌘S` |

### View

| | Windows | Mac |
| --- | --- | --- |
| Chat with your agents | `Ctrl+Shift+J` | `⇧⌘J` |
| Focus mode: only the tab in front | `Shift+F11` | `⌃⇧⌘F` |
| Fold this part | `Ctrl+Shift+[` | `⌥⌘[` |
| Full screen | `F11` | `⌃⌘F` |
| Go to Agents | `Alt+6` | `⌥⌘6` |
| Go to Git | `Alt+5` | `⌥⌘5` |
| Go to Search in files | `Alt+4` | `⌥⌘4` |
| Go to the left side | `Ctrl+1` | `⌘1` |
| Go to the right side | `Ctrl+2` | `⌘2` |
| Next part of the window | `F6` | `F6` |
| Normal zoom | `Ctrl+0` | `⌘0` |
| Open side by side | `Ctrl+\` | `⌘\` |
| Previous part of the window | `Shift+F6` | `⇧F6` |
| Show or hide the right panel | `Ctrl+J` | `⌘J` |
| Show or hide the sidebar | `Ctrl+B` | `⌘B` |
| Unfold this part | `Ctrl+Shift+]` | `⌥⌘]` |
| Wrap long lines, or stop wrapping | `Alt+Z` | `⌥⌘Z` |
| Zoom in | `Ctrl+=` | `⌘=` |
| Zoom out | `Ctrl+-` | `⌘-` |

<!-- end of shortcuts -->

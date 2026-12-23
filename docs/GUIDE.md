# Guide

This covers every part of Blueprint. You don't need to read it in order. The app gives you a short tour the first time
you open a project, and you can look things up here when you need them.

Shortcuts are written for Windows. On a Mac, read `Ctrl` as ⌘ and `Alt` as ⌥. The ones that differ are in
[the list at the end](#every-shortcut). You can change every shortcut in Settings, Keyboard.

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

The first time you run Blueprint, a short film plays over the whole screen. Press any key or click to skip it. You can
play it again from Settings, You.

After that, Blueprint asks for your name, a theme and which agent you'd like to use. You can leave the agent for later.
**Look around with the practice agent** opens Kettle, a small tea timer project, with an agent that follows a script.
It's your own copy, so change anything you like.

The first time you open a project, a short tour shows you the parts of the window using your own code. Press `Escape` to
end it. To see it again, use "Show me around" in the command box or the button in Settings, You.

The home screen shows your projects as houses in a town. Open a folder with the button, or drop one on the window.
"New project" asks for a name, a place and a language, and draws a building going up while you answer. "Start on a
baseplate" adds a small working program with one test and a README. If you write a message, your agent starts on it when
the project opens. Blueprint doesn't install or run anything for you here.

![The home screen: a greeting on the sky of the hour, two buttons, and a row of houses that are your projects.](pictures/screens/home.png)

## The window

The project's name is at the top left. Click it to switch projects.

The field in the middle takes you anywhere. Open it with `Ctrl+P` and type part of a file or function name. Start with
`>` for a command, `@` for a function in this file, or `:` for a line number. `Ctrl+Enter` opens the result beside what
you already have open.

The sidebar has a tile for each main view: blueprint, timeline, notes, search, Git and agents. Press `Alt` and the tile's
number to open it. Your open tabs are below the tiles, and your files are below the tabs.

The right side has the chat, "Watch your agent build", the notes on the current file, and the debugger. `Ctrl+J` shows or
hides it. The bottom has the terminal, next to the output of any program you're running with the debugger.

`Ctrl+\` puts a tab beside another one, and `Shift+F11` hides everything except the current tab. `F6` moves between the
parts of the window by keyboard, and `Alt+Left` goes back to where you were. Drag the edge of a panel to resize it, or
double-click the edge to reset it.

## The blueprint

![The practice project as a blueprint: its components, hooks, data and library as boxes, with wires between them.](pictures/screens/blueprint.png)

Every box is something in your code. Its color shows what kind: a function, component, hook, class, value or file. A wire
goes from the code that uses something to the thing it uses. A lighter wire means "probably", because the code doesn't
say for sure.

- Click a part of the project to go in, then click a file to see its functions. `Escape` goes back out.
- Point at a box to see its wires, its notes, who uses it and when it last changed. The keyboard shortcut is `Alt+Enter`.
- Click a function to select it. Its wires stand out and a few buttons appear beside it. Double-click it or press `Enter`
  to go to its code. `Space` shows the code beside the drawing, where you can also edit it.
- "Focus on this" (`F`) shows only what's connected to a box, one to three steps out.
- "What changed" shows only the boxes that you or one agent changed today, with what they're connected to.
- Drag a box and it stays where you put it. `Ctrl+Z` moves it back. To reset everything, right-click the paper and choose
  "Tidy up".
- Press `C` to put a frame around boxes that belong together, and give it a title.
- Right-click the paper to save a picture as PNG or SVG.

The button at the top right shows the same boxes as a list. Some people find that quicker to read, and it works well with
a screen reader.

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

All of these languages have boxes and wires, notes, `F12` and `Shift+F12`, and [functions taken apart](#take-it-apart).
This is what the wires follow in each one, and what they miss:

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

Other files open as text, with syntax colors for more than a hundred languages. A project with none of the languages above
has no boxes, but everything else works as usual.

## Take it apart

"Take it apart" breaks a long function into named steps, in the order they happen, such as "Remember total and left" or
"When running changes, repeat every 200 ms". Press `Alt+A` in the editor, or use the button on a box. Open a step to see
the smaller steps inside it, and press `C` to see its code. "Together" turns it back into plain code.

This doesn't change your file or use an agent. The names come from the code itself. If a step should be its own function,
you can ask your agent to do that from the step's menu.

## Notes

![A note from an agent beside the function it's about: the reason for a decision, who wrote it and when.](pictures/screens/notes.png)

A note belongs to one function or file. There are four kinds: **why** it's like this, **how** it works, be **careful**
here, and something **to do**. Agents write notes when they add or change a function. Press `Alt+N` to write your own. You
can reply to a note, tick off a to do, or send a note to an agent.

If the code changes after a note was written, the note says so. If the function is deleted, the note is kept and you can
move it to wherever it belongs now.

In Settings, Agents you can choose whether agents write notes always, only when you ask, or never. In Settings, Notes you
can choose where notes are stored: on this computer, or in a `.blueprint` folder in the project so your team gets them too.

## The timeline

![The timeline: changes on a line, each with who made it, and one of them open beside it.](pictures/screens/timeline.png)

Every change to your project is a point on the timeline, marked with who made it: you, an agent or another program. Select
one to see what changed, as text or as boxes ("What it touched").

"Go back to here" returns the whole project to how it was at that point. You see which files will change first. Your current
work is saved, and you can press "Undo" to return to it. To restore only one file or function, use the menu beside a file.

"Take out just this change" removes one change and keeps everything after it. If later work was built on top of it,
Blueprint tells you and changes nothing.

Use "Save this point" (`Alt+S`) before you try something risky. Points you name or pin are never cleaned up. To compare two
points, hold `Shift` while you select the second. You can search the timeline by words, file, function or person.

The timeline doesn't need Git and never touches your repository. It keeps 90 days of changes and up to 1 GB per project. You
can change both in Settings, Timeline. Files over 5 MB and files ignored by `.gitignore` aren't copied, so you can't restore
older versions of those.

## Agents

### Connect one

"Connect an agent" is on the home screen, in the chat and in Settings, Agents. Blueprint finds the agents you have installed
and shows which ones are signed in. For the others, "How to get it" shows the vendor's install command, and one click runs it
in a terminal you can see. If Blueprint missed a program, point to it with "It's somewhere else". "Sign in" opens the program's
own sign-in in a terminal. Blueprint never sees your password.

If you have the Claude or ChatGPT desktop app, Blueprint uses Claude Code or Codex, the programs behind them. If the app came
with a copy that starts, it's listed as "Came with the Claude app". If not, "Install it here" installs one alongside it. For
Claude you need to sign in once more, because the app doesn't share its sign-in.

You can also use an API key from Anthropic, OpenAI, Google or OpenRouter, connect a model running on your own computer, or add
any program that speaks the Agent Client Protocol by its command. Some agents can be connected twice, for example to keep work
and personal accounts separate. [AGENTS.md](AGENTS.md) lists what each one can do here and what its vendor allows.

### Ask for something

Open the chat with `Ctrl+Shift+J`, write what you'd like and press `Enter`. `Shift+Enter` starts a new line. Type `@` to
mention a file or function, or drop files and pictures on the field. You can write your next message while the agent is still
working, and it will be queued. `Arrow up` in an empty field brings back your earlier messages.

Every box, note, file and step also has "Ask an agent about this", which adds it to your message.

### Say yes or no

Agents ask before they run a command, delete something, open a web page or leave the project. You see exactly what would
happen. "Always" applies to that one thing, for that agent, in this project. You can take it back under "What you always allow"
in the chat's menu. In Settings, Agents you can choose whether agents ask about everything, about risky steps, or about nothing.

Agents aren't sandboxed. Read [SECURITY.md](SECURITY.md) before you let one work without asking.

### Watch it build

`Alt+W` opens "Watch your agent build". It shows the function being written, letter by letter, with the boxes around it and a
list of what the agent has done so far. If you click or type somewhere else it stops following until you press "Follow again".
When the agent is done, "Play it again" replays every edit at your own pace.

## Several agents at once

![Several agents on one goal, each with its own part and its own color.](pictures/screens/swarm.png)

"Start a swarm", in the Agents view, splits one goal between a few agents. You can write the parts yourself, or have an agent
suggest a split and edit it.

Agents can work in the same folder or in a copy each. In the same folder, you see every change right away. If two agents change
the same function, Blueprint shows you where, and the later one checks it when its turn ends. With a copy each, you bring in
each agent's work when it's done and choose what to keep where two versions conflict.

The timeline saves a point right before they start. You can set how many work at the same time in Settings, Agents. More agents
finish sooner but use up your plans faster.

## Git

![The Git screen: changed files with checkboxes, the difference beside them, and a small blueprint of the functions this commit is about.](pictures/screens/git.png)

The Git view uses the Git installed on your computer, with your settings and sign-in. If Git isn't installed, it tells you how
to get it. If the project isn't a repository yet, one button makes it one.

**Changes** shows what's different since the last commit. Tick files, pieces or single lines, write a message and commit. "This
commit" shows the affected functions as a small blueprint. You can ask an agent to write the message and then edit it.

**History** draws your commits and branches. Select a commit to see what it did, undo it with a new commit, or copy its number.

**Branches** lets you switch, create, rename, delete and merge branches. If you have open changes when you switch, you can take
them along or put them on the shelf (a stash). The current branch is shown in the title bar.

**Pull, push and fetch** tell you what the server has that you don't, and the other way around. Pushing never overwrites work
you haven't seen. In Settings, Git you can have Blueprint check the server every few minutes, which doesn't change any of your
files.

**Clashes** are merge conflicts. You see both versions side by side and can take one, take both, or write it yourself. You can
also cancel, which puts everything back as it was.

The timeline saves a point before anything here changes your files, so you can recover something you threw away by mistake. In
the editor, thin bars mark the lines that changed since the last commit.

When a push needs you to sign in, Blueprint uses the sign-in Git already has. If that doesn't work, it tells you which command to
run once in the terminal. If a project's Git settings would run programs or send your work somewhere else, nothing runs until
you've seen them and agreed.

## The debugger

![A paused program: the current line in the editor with values beside it, and the way the program came lit up on the blueprint.](pictures/screens/debug.png)

1. Click beside a line number, or press `F9`, to set a breakpoint. The program will stop before that line runs.
2. Press `F5`. The first time, you choose what to start from a list of the project's scripts, files and tests. After that,
   `F5` starts the same thing again.
3. When it stops, you see values beside the code, and the blueprint lights up the path the program took.

| While it's paused |                                               |
| ----------------- | --------------------------------------------- |
| `F5`              | Go on                                         |
| `F10`             | Step over: run this line and stop at the next |
| `F11`             | Step into the function that's called here     |
| `Shift+F11`       | Step out: run until this function is done     |
| `Shift+F5`        | Stop the program                              |

Right-click a breakpoint to stop only when a condition is true, stop only from a certain time on, or log a line instead of
stopping. "Stop here" in a box's menu stops whenever that function is called.

Point at a name in the code to see its value. The Debug panel has all the values, the call stack and anything you want to keep an
eye on. You can change a value while the program is paused, or type an expression where the program's output is to evaluate it.

The debugger also stops at uncaught errors. "Ask your agent about this" puts the error, the path to it and the values in a
message, which you can read before you send it.

### What it needs for each language

The debugger uses each language's own tools. If something is missing, Blueprint tells you which command installs it. It doesn't
install anything itself, and it only builds your program after you press `F5`.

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

"Not yet" means it was only tested with a mock debugger. If you use one of these, tell us how it goes.

LLDB means `lldb-dap`. On a Mac it comes with Apple's command line tools (Xcode 16 and newer), and on Windows with LLVM.

Some details that are good to know:

- Rust, C and C++ programs built with Microsoft's tools keep their debug information in a separate `.pdb` file. That's the default
  for Rust on Windows. LLDB can read it, so lines, steps and simple values work, but lists, strings and maps can look raw. Programs
  built with Clang or MinGW show everything.
- On Windows, these programs can open their own window for input and output.
- For CMake, set up a build folder once with `-DCMAKE_BUILD_TYPE=Debug`. Blueprint finds it and builds the target you pick. A
  release build runs too, but without lines and values, and Blueprint tells you so.
- In Rust, it stops at every panic and shows the message. You can evaluate names, fields and arithmetic, but not function calls.
- In C and C++, "Every error" also stops where an exception is thrown, before anything catches it.
- In Ruby, pointing at a name shows its value. Anything after a dot runs code in Ruby, so you have to evaluate that yourself.
- In C#, the program can't receive typed input while it's being debugged, and test projects can't be started yet.

The debugger only follows programs you start, on this computer. It can't debug pages in a browser yet.

## Files and search

The sidebar lists your folders. Click its title to switch to "By what they are" or "Recently changed". Dots show who changed a file
lately. Start typing in the list to find a file. Drag files to move them, and hold `Ctrl` while you drop to copy.

| In the list |                                                |
| ----------- | ---------------------------------------------- |
| `Enter`     | Open it. `Ctrl+Enter` opens it beside          |
| `Space`     | Have a look and stay in the list               |
| `F2`        | Rename                                         |
| `Ctrl+D`    | Duplicate                                      |
| `Delete`    | Move to the Recycle Bin, or the Trash on a Mac |
| `Ctrl+Z`    | Take back the last delete, move or new name    |

`Ctrl+Shift+F` searches all files. The buttons in the field turn on whole words, matching case and patterns. A replace is recorded
on the timeline as one change, so you can undo it. `F4` goes to the next result from anywhere.

## The editor

The editor has multiple cursors (`Ctrl+D` also selects the next match), folding, find and replace, and syntax colors for more than a
hundred languages. TypeScript and JavaScript also get suggestions, types and errors. In the other languages the blueprint reads,
the editor marks syntax errors.

- `F12` goes to where something is defined, and `Shift+F12` shows what uses it. `Ctrl`-click works too.
- `Alt+B` shows the current function on the blueprint.
- Marks beside a function show that it has a note or that an agent changed it lately. Click one for details.
- If a file changes on disk while you have unsaved edits, you can compare the two and choose. Blueprint won't silently overwrite
  either one.

`Ctrl+S` saves. In Settings, Editor you can turn on saving automatically a moment after you stop typing.

## The terminal

`` Ctrl+` `` opens the terminal and `` Ctrl+Shift+` `` opens another one. These are real shells that start in the project's folder:
PowerShell, Command Prompt, Git Bash or WSL on Windows, and your own shell on a Mac. Choose the default in Settings, Terminal.

`Ctrl+C` copies if text is selected and stops the program if not. `Ctrl+Shift+F` searches the output. `Ctrl`-click opens a link, or a
file at the right line. Blueprint asks before pasting several lines, because some shells run them immediately.

## How it looks and moves

![The same window in all eight themes: Sunrise, Day, Sunset, Night, Cyanotype, Vellum, Carbon and High contrast.](pictures/screens/themes.png)

Settings, Appearance has the eight themes. "Follow the time of day" switches between Sunrise, Day, Sunset and Night at times you can
change. The opening can play every time, once a day or never. "Calm" turns off decorative motion. Blueprint follows your system's
setting for that unless you change it here.

`Ctrl+=` and `Ctrl+-` make everything bigger or smaller. If you use a Windows contrast theme, it takes priority over ours.

## New versions

Blueprint checks GitHub now and then for a newer version, and sends nothing about you when it does. On Windows it downloads the
update and installs it when you close the app, or right away if you ask. On a Mac it tells you, and you download it from the page. In
Settings, About you can choose to install updates, only be told about them, or not check.

The Windows zip and apps you built yourself don't update themselves.

## When something's wrong

**An agent doesn't answer.** The conversation says what happened and has a button for the likely fix. If that doesn't help, try the
same agent in the terminal. If it doesn't work there either, the problem is with the agent and not with Blueprint.

**The blueprint is missing something.** Files ignored by `.gitignore` aren't drawn, and neither are generated folders such as
`node_modules`. Half-written code keeps its last good drawing.

**Something you did is gone.** Check the timeline first. A file you just deleted is also in the Recycle Bin or the Trash.

**The app closed by itself.** There's a short report in `%APPDATA%\Blueprint\crashes`, or
`~/Library/Application Support/Blueprint/crashes` on a Mac. It doesn't contain code or keys, and it's never sent. If you can,
[attach it to an issue](https://github.com/Rookyard/blueprint/issues/new?template=bug.yml).

**You want to start over.** Close the app and move its folder somewhere else: `%APPDATA%\Blueprint`, or
`~/Library/Application Support/Blueprint`. Your timeline and notes are in there too, so keep the folder until you're sure.

## Every shortcut

You can change any of these in Settings, Keyboard. Commands without a shortcut are in the command box (`Ctrl+Shift+P`), and you can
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

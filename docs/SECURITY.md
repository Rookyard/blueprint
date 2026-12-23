# Security

What Blueprint protects, what it can't, and how to report a problem.

## Overview

Your code, notes and timeline stay on your computer. Your agents send what they need to their own providers, and you push
to your own Git server. There's no telemetry and no account with us. Shortly after launch and every few hours after that,
Blueprint asks GitHub for the latest version number. That request contains nothing about you or your project, and you can
turn it off in Settings, About.

An agent is a program that can change files and run commands as you. Blueprint asks before the risky parts, shows exactly
what will run, and keeps every version so you can go back. It isn't a sandbox. If you wouldn't run a project's code
yourself, don't let an agent run it either.

## What it protects

### Opening someone else's project

Opening a project doesn't run any of it. Blueprint only reads the code. Names, notes and Markdown are shown as text, with
no scripts and no images from the web, and links that lead out of the project aren't followed.

Some project settings can make Claude Code run commands on its own. If a project has any, Blueprint asks you first, and
asks again when they change. Git has settings like that too. Blueprint reads them as plain text before Git does, and
nothing they would start runs until you agree.

### Debugging

Blueprint only reads files to find what can be started. A program runs when you start it, with your permissions, like in a
terminal. Its debugger only listens on this computer.

### Agents that make mistakes or get manipulated

Text in a file or on a web page can try to give an agent instructions, so the decision stays with you:

- Commands, deletions, web pages and anything outside the project need your approval. So do changes to files that make
  other programs act, such as git hooks, editor tasks and the agents' own settings.
- Blueprint's own agent asks before reading a file that looks like it holds keys, such as `.env`. Other agents decide that
  themselves.
- "Always" covers one agent, in one project, for exactly what it says: the same command in the same folder. You can see and
  remove these in the chat's menu.
- Invisible characters, and characters that reverse text, are shown as their number.
- When an agent gets its own copy of the project, private files are left out unless you tick the box.

### API keys

Windows encrypts your keys for your account. On a Mac, the key that unlocks them is in your keychain. The window never gets a
saved key back.

A key goes only to the program it's for, or straight to the provider you chose, over a secure connection or to a server on
this computer. If an agent's address changes, the key doesn't follow it. Keys are removed from anything that's shown, saved in
a conversation or written in a crash report.

### The app window

The window only shows Blueprint's own files and can't open web pages. It can only ask the desktop side for a fixed list of
things. "Locks" in [ARCHITECTURE.md](ARCHITECTURE.md) has the details.

## What it can't protect

- **What you allow.** Approving `npm test` runs whatever the project's test script says, now and after someone changes it.
- **Agents you install.** Claude Code, Codex and the others are separate programs. They run with your permissions and follow
  their own rules. Blueprint only decides about the things they ask.
- **Disguised commands.** Blueprint checks whether a command leaves the project and errs on the careful side, but a program can
  hide what it does. If you turn asking off, that check is all there is.
- **Other programs running as you.** They can read your projects and Blueprint's folder, just like your other files. Saved keys
  are encrypted, but a program running as you can ask the system to unlock them.
- **Someone at your unlocked computer.** The timeline keeps older versions of your files in Blueprint's folder, unencrypted. If
  you once saved a key in a file Git doesn't ignore, it's still there after you delete it.
- **The terminal.** It's a real one. Blueprint asks before pasting several lines and removes invisible characters, but what you
  run is up to you.
- **Unencrypted connections at home.** A model server on your own network may not use encryption, so others on that network could
  read the traffic. Blueprint never sends a key that way.

The app isn't signed yet, so Windows and macOS can't tell you who made it. Only download it from the project's own page. Updates
come from there too, over an encrypted connection, and are thrown away if they don't match the release exactly. Until releases
are signed, that protects you from a broken download but not from someone who can publish on that page.

If you manage computers that only allow known programs, note that `Blueprint.exe` can also run scripts.
[ARCHITECTURE.md](ARCHITECTURE.md) explains why.

## Reporting a problem

Please don't open a public issue for a security problem. Write to:

> **To fill in by the owner:** an email address, or "Report a vulnerability" on GitHub (switch it on
> under Settings, Security, Private vulnerability reporting).

Tell us what you did, what happened and which version you have (Settings, About). A small project that reproduces it helps most.
Leave out real keys and private code.

# Security

What Blueprint protects, what it can't, and how to tell us about a problem.

## The short version

Your code, notes and timeline stay on your computer. The only thing that leaves is what an agent you
connected sends to its own provider, and what you push to your Git server. There are no statistics and no
account with us. A little after the start and then every few hours, Blueprint asks GitHub which version is the
newest. Nothing about you or your project goes along, and Settings, About switches it off.

An agent is a program that can change files and run commands as you. Blueprint asks before the risky
parts, shows exactly what will run, and keeps every version so you can go back. It isn't a cage. If you
wouldn't run a project's code yourself, don't let an agent run it either.

## What it protects

**From a project someone else made.** Opening a project runs nothing of it. Its code is read, never
started. Names, notes and Markdown are shown as text: no scripts, no pictures from the web. Links that
lead out of the project aren't followed. When a project brings settings that would let Claude Code run
commands by itself, you're asked first, and again when they change. Git has settings like that too. They're
read as plain text before Git sees them, and nothing they'd start runs until you said yes.

**From a program you debug.** Looking for what can be started only reads files. A program runs when you
start it, with your rights, like in a terminal. Its debugger listens on this computer only.

**From an agent that makes a mistake, or was talked into something.** Text in a file or on a web page
can try to give an agent orders, so your yes is what counts:

- Commands, deleting, web pages, and anything outside the project wait for you. So do changes to files
  that make other programs act, such as git hooks, editor tasks and the agents' own settings.
- Reading a file that looks like it holds keys, such as `.env`, is asked about when it's Blueprint's own
  agent. Other agents decide that themselves.
- "Always" is for one agent, in one project, and for exactly what it says: the same command, in the same
  folder. The menu of the chat lists what you always allow, and takes it back.
- Letters you can't see, or that turn text around, show up as their number.
- A copy of the project for an agent leaves private files out unless you tick the box.

**Your API keys.** Windows encrypts them for your account. On a Mac, the key that opens them is in your
keychain. The window never gets a saved key back. A key
goes to the one program it's for, or straight to the provider you chose: over a secure connection, or to
a server on this computer. It doesn't follow an agent to a new address. Keys are taken out of what's
shown, saved in a conversation or written in a crash report.

**The window itself.** It shows only Blueprint's own files and can't open web pages. It can ask the
desktop side for a fixed list of things and nothing else. "Locks" in
[ARCHITECTURE.md](ARCHITECTURE.md) has the details.

## What it can't protect

- **From what you allow.** A yes to `npm test` runs whatever the project's test script says, today and
  after someone changes it.
- **From agents you install.** Claude Code, Codex and the others are programs of their own. They run with
  your rights and follow their own rules. Blueprint only decides about what they ask.
- **From clever commands.** Blueprint reads a command to see if it leaves the project, and errs on the
  careful side, but a program can hide what it does. With asking switched off, that check is all there is.
- **From other programs running as you.** They can read your projects and Blueprint's folder, like they
  can read everything else of yours. Saved keys are encrypted, but a program running as you can ask
  the system to open them.
- **From someone at your unlocked computer.** The timeline keeps older versions of your files in
  Blueprint's own folder, and they aren't encrypted. A key you once saved in a file git doesn't ignore is
  still in there after you delete it.
- **In the terminal.** It's a real one. Pasting several lines asks first, and invisible characters are
  taken out, but what you run is up to you.
- **A plain connection at home.** A model server on your own network may answer without encryption, and
  then others on that network could read along. A key is never sent that way.

The app isn't signed yet, so Windows and macOS can't tell you who made it. Get it only from the project's own
page. New versions come from there too, over an encrypted connection, and are thrown away when they aren't exactly
what the release says. Until they're signed, that protects against a broken download, not against someone who
can publish on that page. On company computers that allow only known programs, note that `Blueprint.exe` can also run scripts.
ARCHITECTURE.md says why.

## Tell us about a problem

Please don't open a public issue for something that could hurt people. Write to:

> **To fill in by the owner:** an email address, or "Report a vulnerability" on GitHub (switch it on
> under Settings, Security, Private vulnerability reporting).

Say what you did, what happened and which version you have (Settings, About). A small project that shows
it helps most. Leave real keys and private code out.

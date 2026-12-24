# Agents

How Blueprint finds, runs and signs in to coding agents.

## Our rules

1. **You bring your own agent.** Blueprint runs the program that's already on your computer,
   unchanged, with that program's own sign-in, or with an API key you give it.
2. **We never offer a provider's sign-in ourselves.** "Sign in" opens the program's own command in a
   terminal. We don't show a login page, and we don't handle passwords or codes.
3. **We never read, copy or store a program's sign-in.** The only question asked is the program's own
   "am I signed in" command, where it has one.
4. **We never ship their programs,** or a package that carries a copy of one.
5. **Second accounts are for keeping work and personal apart.** Agents never switch accounts by themselves, even
   when one reaches a limit. A new swarm starts with one account of each program, and the person picks
   another one by hand.
6. **We only use names in plain text.** No logos, and nothing that suggests a vendor built or endorses Blueprint.

## How each one runs

| Agent              | Started as                            | Way of talking                      | Second account           | API key                  | Knows if it's signed in   |
| ------------------ | ------------------------------------- | ----------------------------------- | ------------------------ | ------------------------ | ------------------------- |
| Claude Code        | `claude -p` with JSON lines both ways | its documented non-interactive mode | yes, `CLAUDE_CONFIG_DIR` | yes, `ANTHROPIC_API_KEY` | yes, `claude auth status` |
| Codex              | `codex app-server`                    | JSON-RPC lines                      | yes, `CODEX_HOME`        | no, see below            | yes, `codex login status` |
| GitHub Copilot CLI | `copilot --acp --stdio`               | Agent Client Protocol               | no                       | no                       | no                        |
| Antigravity CLI    | `agy acp`                             | Agent Client Protocol               | no                       | yes, `GEMINI_API_KEY`    | no                        |
| Gemini CLI         | `gemini --acp`                        | Agent Client Protocol               | yes, `GEMINI_CLI_HOME`   | yes, `GEMINI_API_KEY`    | no                        |
| Grok Build         | `grok agent stdio`                    | Agent Client Protocol               | no                       | yes, `XAI_API_KEY`       | no                        |
| OpenCode           | `opencode acp`                        | Agent Client Protocol               | no                       | set up inside it         | no                        |
| goose              | `goose acp`                           | Agent Client Protocol               | no                       | set up inside it         | no                        |
| Another agent      | the command the person types          | Agent Client Protocol               | add it twice             | set up inside it         | no                        |

"No" under second account means the vendor documents no separate place for a second sign-in, or keeps
the sign-in in the system's own key store, where both would share it. When a program can't say whether
it's signed in, connecting it sends one short "hello", which uses a little of the person's own plan.

### Which copy is used

A computer can have several copies of one program. The first that really starts (`--version`) is used, in
this order:

1. The one the person picked with "It's somewhere else". Kept per kind in `agent-programs.json`.
2. Normal installs: the PATH a new terminal would get, then the folders installers use, then folders with
   a version in their name (nvm, fnm, Codex's own releases), newest first by number.
3. What the vendor's desktop app brought along (`desktop-apps.ts`).

The desktop apps replace their copy when they update, so a path is looked up again for every start and
never kept. When nothing is found, `Detected` says which folders were looked in, whether the desktop app is
here, and which Linux systems are inside Windows, where nothing is looked for.

`Claude.exe` is also the name of the Claude app itself, and the one from the Store puts a link with that name
on the PATH. Asking that one for its version opens a window. So `isWindowedApp` looks before anything is
started: at where the link leads, and for the `app.asar` that such apps have beside them.

### What the desktop apps bring along

| App     | On      | Where its program is                                                                                                                                                                         |
| ------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude  | Windows | `claude-code\<version>\claude.exe` in `%APPDATA%\Claude`, or for the Store kind in `%LOCALAPPDATA%\Packages\Claude_…\LocalCache\Roaming\Claude`. For companies in `%LOCALAPPDATA%\Claude-3p` |
| Claude  | Mac     | `claude-code/<version>/claude.app/Contents/MacOS/claude`, or `…/<version>/claude`, in `~/Library/Application Support/Claude`                                                                 |
| ChatGPT | Windows | `%LOCALAPPDATA%\OpenAI\Codex\bin`, itself or a folder in it, newest file first. Then `~\.codex\plugins\.plugin-appserver`                                                                    |
| ChatGPT | Mac     | `Contents/Resources/codex` in `ChatGPT.app` or `Codex.app`                                                                                                                                   |

Blueprint never touches the apps' own data, including their sign-ins, conversations and settings. This hasn't been tried
with the real desktop apps yet. If a copy isn't found or won't start, "Install it here" installs one.

### Installing from here

"Install it here" runs the command from the catalog, which is on the screen before the press, in a terminal the
person can see and type in. The window can only name an agent, never send a command. `; exit` is added, so
the end of the terminal says that it's time to look again. On Windows this one terminal gets
`PSExecutionPolicyPreference=RemoteSigned`, because Windows starts out refusing every script and npm is one.

### What a program may do

- Every question a program asks goes through `context.ask` with what it's about: the exact command,
  the paths (in full when they're outside the project) or the web address. The person's asking rules
  decide from that, not from the program's own words.
- "Always allow" is remembered by Blueprint and never handed to the program, so taking it back works.
- Reading, writing and commands that go through Blueprint (the Agent Client Protocol allows that) are
  refused outside the project.
- A finished plan is always shown to the person.
- Programs decide for themselves what they ask about. Claude Code goes ahead with commands that only look
  around, also when the person wants to be asked about everything. Codex asks about every command, so for
  that one `looks.ts` lets the same few through, inside the project only. The settings say so.
- Our own three tools never ask. A step counts as one of them only by the tool's exact name, or by the
  server Gemini CLI names with it. Words inside a command never count.

### When something goes wrong

A driver throws an `AppError`. Its code says what would help (`core/agents/fix.ts`): signing in, a new key
or installing. The conversation shows the message, the hint and the button for it. A program that threw is
started again with the next message. One that only reported a problem keeps running, and keeps its memory.

### Setup that comes with a project

A project someone downloaded can hold settings that make an agent run commands.

- **Claude Code** skips its "do you trust this folder" question in the mode used here. So Blueprint
  looks first (`claude-setup.ts`): with hooks, tool servers, sign-in helpers, permissions or skills that
  allow themselves commands, or anything it cannot read, it
  asks before anything starts. On a no, Claude Code runs with `--setting-sources user`. "Always use it
  here" holds for exactly that setup in that folder. A change to it brings the question back.
- **Codex** marks a Git project as trusted, for good, when a thread starts with permission to write.
  So threads start read-only, and what it may really do goes along with every message. Project
  settings then only count when the person trusted that project in Codex itself.
- **Gemini CLI** starts no tool servers in a folder that nobody trusted in Gemini CLI itself. Ours is one
  too, so it leaves no notes until then. Run `gemini` once in that folder's terminal and say yes.
- The other agents follow their own rules, the same as in a terminal.

### Keys

- Kept with the system's own encryption (`safeStorage`: DPAPI on Windows). When that isn't available,
  saving is refused.
- Given to a program only through the variable its vendor documents, and only to that one program.
- Hidden in anything shown or logged, and removed when the agent is disconnected.

### Second accounts

The program gets its own settings folder in Blueprint's data folder and signs in there on its own.
Disconnecting runs the program's own sign-out, then removes the folder. Variables that would quietly
win over that sign-in (such as `ANTHROPIC_API_KEY` set for the whole computer) are left out for it.

## What we left out

- **An API key for Codex.** Its pages name no variable that gives a key to the app server. People can
  sign in to Codex itself with a key, and it works here from then on.
- **The Cursor CLI.** Its pages now lead to Grok Build, and its developers describe the switch as an
  update, so Grok Build is on the list instead.
- **`claude-agent-acp` and `codex-acp`,** the adapters in the protocol's registry. Both carry their own
  copy of the program instead of using the person's.
- **The Claude Agent SDK.** It brings its own copy too.

## What has been tested

- Claude Code 2.1.355, Codex 0.179.0, Gemini CLI 0.74.1 and OpenCode 1.19.6: tested with the real programs,
  a mock service and an empty profile, so without an account: starting, talking, edits, questions and
  commands, and for the first two also notes, stopping and picking up later. On Linux, and on Windows with
  the Actions workflow "Real agents". By hand, for example:
  `REAL_CODEX=/path/to/codex npx vitest run tests/node/agents/codex-real.test.ts`
- GitHub Copilot CLI 1.0.129: only that it starts, and says that nobody is signed in.
- Antigravity CLI, Grok Build and goose: tested against mock programs written from the published types.
  None of these three has been run for real yet.
- With a signed-in account: Claude Code, Codex and Gemini CLI work. The others haven't been tried with one yet.
- Don't use a real sign-in command for testing. To see the desktop app with agents, give
  `scripts/look.mjs --desktop --agents <folder>` a folder with mock ones. Without it, none are found.
- The folders of the desktop apps: built with stand-in programs, in `tests/e2e/desktop-apps.test.ts` and on a
  real Windows by `tests/windows/desktop-apps.ps1`.
- Finding programs, `.cmd` files, `cmd.exe` and ending a whole process tree on Windows: checked on GitHub's
  Windows computers with the same mock programs, installed the way npm installs them.

## Code layout

```
src/core/agents/catalog      who can be connected, with the words people read
src/main/agents/find.ts      finds programs, also ones installed a minute ago
src/main/agents/desktop-apps.ts    what the Claude and ChatGPT apps bring along
src/main/agents/launch.ts    starts and ends them, .cmd files included
src/main/agents/programs.ts  the table above, as code
src/main/agents/keys.ts      encrypted keys
src/main/agents/trust.ts     projects whose own setup may be used
src/main/agents/claude-code.ts, codex.ts, acp.ts    the three ways of talking
src/main/agents/host.ts      puts it together for main/index.ts
src/renderer/features/agents the screens
tests/node/agents            mock programs, and the tests that use them. `together.test.ts` goes from
                             message to screen with each of them, and with the real notes bridge
```

To add an agent that speaks the Agent Client Protocol: one entry in the catalog and one in `programs.ts`.

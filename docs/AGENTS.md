# Agents

How Blueprint finds, runs and signs in to coding agents, what their makers allow, and where each fact
comes from. Everything below was read on 22 December 2026. Providers change their terms and commands
often, so check the source before changing a line in `src/core/agents/catalog` or
`src/main/agents/programs.ts`, and update the date here.

## The rules we hold

1. **People bring their own agent.** Blueprint runs the program that's already on the computer,
   unchanged, with that program's own sign-in, or with an API key the person gives.
2. **We never offer a provider's sign-in ourselves.** "Sign in" opens the program's own command in a
   terminal. We don't show a login page, and we don't handle passwords or codes.
3. **We never read, copy or store a program's sign-in.** The only question asked is the program's own
   "am I signed in" command, where it has one.
4. **We never ship their programs,** or a package that carries a copy of one.
5. **A second account is for work and personal.** Agents never switch accounts by themselves, also not
   when one reaches a limit. A new swarm starts with one account of each program, and the person picks
   another one by hand.
6. **Names in plain text only.** No logos, and nothing that suggests a maker built or endorses this.

## Still to decide

**Claude Code.** Anthropic's page says that "preinstalling or running Claude Code in your products or
services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial
Terms of Service", and sets two conditions: the program stays unmodified with every way of signing in
intact, and nobody pays for or passes on usage for someone else. Blueprint meets both conditions: it
runs the person's own copy, and they pay for their own use. Whether starting a program that someone
installed themselves counts as "running Claude Code in your product" isn't spelled out. Before a public
release, Rookyard should read those terms, and accept them or ask Anthropic.

**Codex.** The app that runs Codex gives its name (`clientInfo.name`, here `blueprint`), which OpenAI
uses in its compliance logs for companies. OpenAI asks makers of apps meant for enterprise use to get in
touch, to be put on a list of known clients.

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

"No" under second account means the maker documents no separate place for a second sign-in, or keeps
the sign-in in the system's own key store, where both would share it. When a program can't say whether
it's signed in, connecting it sends one short "hello", which uses a little of the person's own plan.

### Which copy is used

A computer can have several copies of one program. The first that really starts (`--version`) is used, in
this order:

1. The one the person picked with "It's somewhere else". Kept per kind in `agent-programs.json`.
2. Normal installs: the PATH a new terminal would get, then the folders installers use, then folders with
   a version in their name (nvm, fnm, Codex's own releases), newest first by number.
3. What the maker's desktop app brought along (`desktop-apps.ts`).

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

**Is that allowed?** Nothing found in either maker's pages forbids it. Anthropic asks that Claude Code runs
"as published by Anthropic", unchanged and with every way of signing in intact, and each person signs in with
their own account: this is that same program, started from where Anthropic put it. Codex is open source, and
OpenAI offers its app server for other apps without saying which copy to run. What stays off limits is the
apps' own data: no sign-in, conversation or setting of theirs is opened. "Still to decide" above counts for
these copies too.

**What's a guess.** Nobody has tried this with the real desktop apps yet. The folders come from Anthropic's
page about its app for companies and from bug reports by users, and either maker can move them in any
update. Also guessed: that the copy from the Claude app says it isn't signed in, that the copy in
`OpenAI\Codex\bin` starts from outside, that `ChatGPT Classic` and `OpenAI.ChatGPT-Desktop` have no Codex,
and everything about Claude on Linux (`~/.config/Claude`). A wrong guess costs a press on "Install it here".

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
  server Gemini CLI names with it. Never by words inside a command.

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
- Given to a program only through the variable its maker documents, and only to that one program.
- Hidden in anything shown or logged, and removed when the agent is disconnected.

### Second accounts

The program gets its own settings folder in Blueprint's data folder and signs in there by itself.
Disconnecting runs the program's own sign-out, then removes the folder. Variables that would quietly
win over that sign-in (such as `ANTHROPIC_API_KEY` set for the whole computer) are left out for it.

## Left out, and why

- **An API key for Codex.** Its pages name no variable that gives a key to the app server. People can
  sign in to Codex itself with a key, and it works here from then on.
- **The Cursor CLI.** Its pages now lead to Grok Build, and its makers describe the switch as an
  update, so Grok Build is on the list instead.
- **`claude-agent-acp` and `codex-acp`,** the adapters in the protocol's registry. Both carry their own
  copy of the program instead of using the person's.
- **The Claude Agent SDK.** It brings its own copy too.

## How sure this is

- Claude Code 2.1.355, Codex 0.179.0, Gemini CLI 0.74.1 and OpenCode 1.19.6: checked with the real programs,
  a pretend service and an empty profile, so without an account: starting, talking, edits, questions and
  commands, and for the first two also notes, stopping and picking up later. On Linux, and on Windows with
  the Actions workflow "Real agents". By hand, for example:
  `REAL_CODEX=/path/to/codex npx vitest run tests/node/agents/codex-real.test.ts`
- GitHub Copilot CLI 1.0.129: only that it starts, and says that nobody is signed in.
- Antigravity CLI, Grok Build and goose: checked against pretend programs written from the published types.
  **None of these three were run for real yet.**
- An account that's really signed in, with any of them: **not tried yet.**
- **Never try a real sign-in command to test something.** To look at the desktop app with agents, give
  `scripts/look.mjs --desktop --agents <folder>` a folder with pretend ones. Without it none are found.
- The folders of the desktop apps: built with stand-in programs, in `tests/e2e/desktop-apps.test.ts` and on a
  real Windows by `tests/windows/desktop-apps.ps1`. **That Windows script has not run yet.**
- Finding programs, `.cmd` files, `cmd.exe` and ending a whole process tree on Windows: checked on GitHub's
  Windows computers with the same pretend programs, installed the way npm installs them.

## Sources

The commands for a Mac are from the same install pages, read on 22 December 2026.

**Claude Code** (Anthropic)

- What's allowed: https://code.claude.com/docs/en/legal-and-compliance
- Install and plans: https://code.claude.com/docs/en/setup. The installer it recommends keeps itself up to
  date, the one from WinGet doesn't
- Sign-in, accounts: https://code.claude.com/docs/en/authentication and
  https://code.claude.com/docs/en/env-vars
- Non-interactive mode: https://code.claude.com/docs/en/headless and
  https://code.claude.com/docs/en/cli-reference
- Permissions and tool servers: https://code.claude.com/docs/en/permissions and
  https://code.claude.com/docs/en/mcp

- What the desktop app keeps where: https://claude.com/docs/third-party/claude-desktop/data-storage.md and
  https://github.com/anthropics/claude-code/issues/58421. The link called `Claude.exe`:
  https://github.com/anthropics/claude-code/issues/25075

**Codex** (OpenAI)

- The copy the Windows app makes for itself:
  https://community.openai.com/t/windows-regression-chatgpt-desktop-26-820-9563-0-26-825-3734-0-hangs-before-renderer-startup-when-bundled-runtime-relocation-fails/1393157
  and the one for plugins: https://community.openai.com/t/codex-desktop-for-windows-sandbox-setup-refresh-fails-when-the-windowsapps-helper-cannot-launch-os-error-5/1389334
- It shares `~/.codex` with the app: https://learn.chatgpt.com/codex/windows/windows-app
- App server, "a deep integration inside your own product": https://learn.chatgpt.com/docs/app-server
- Protocol and project trust: https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md
- Sign-in: https://learn.chatgpt.com/docs/auth
- Install: https://github.com/openai/codex#quickstart

**GitHub Copilot CLI**

- Running it in other apps, a public preview:
  https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server
- Install and sign-in: https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli

**Gemini CLI and Antigravity CLI** (Google)

- Gemini in other apps, and how it marks the tools of a server we gave it:
  https://geminicli.com/docs/cli/acp-mode/
- Gemini terms. Using its Google sign-in in other software breaks them, running the program itself is
  its documented mode: https://geminicli.com/docs/resources/tos-privacy/
- Who can still use Gemini CLI since 18 June 2026: the announcement of 19 May 2026 on
  https://developers.googleblog.com
- Antigravity in other apps: https://antigravity.google/docs/ide/extensions/acp
- Antigravity terms, section 6: https://antigravity.google/terms

**Grok Build** (SpaceXSI, earlier the Cursor CLI)

- Overview, install, sign-in: https://docs.grok.com/build/overview
- The change from Cursor, 30 November 2026: https://forum.cursor.com/t/cursor-is-now-grok-build/179623
- Terms, last changed 27 October 2026: https://spacexsi.com/legal/terms-of-service

**OpenCode**: https://opencode.ai/docs/acp and https://github.com/anomalyco/opencode#installation

**goose**: https://goose-docs.ai/docs/guides/acp-clients and
https://goose-docs.ai/docs/getting-started/installation

**Agent Client Protocol**: https://agentclientprotocol.com and its registry,
https://agentclientprotocol.com/get-started/registry

## Where it is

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
tests/node/agents            pretend programs, and the tests that use them. `together.test.ts` goes from
                             message to screen with each of them, and with the real notes bridge
```

To add an agent that speaks the Agent Client Protocol: one entry in the catalog, one in `programs.ts`,
and its sources here.

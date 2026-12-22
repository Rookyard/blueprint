# Progress

For whoever picks this up next. Newest first.

## 2026-12-22, one app

Branch `dev`. All sixteen areas are joined and work together: opening, setup, home, workspace, files,
editor, blueprint, timeline, notes, chat and swarms, watch, take apart, terminal, settings, the
practice agent, the key agent, Claude Code and other programs. About 1,400 unit tests and 20 window
tests pass on Linux. Next: reviews (safety of people's work, security, real agents, speed on big
projects, keyboard and screen readers, design, first use), then a tested Windows installer.

Windows builds: push `dev` to a branch called `windows/<something>`. `windows/release...` also keeps
the installer for three days. Each run costs about $0.15 of the free monthly allowance.

## 2026-12-22, foundation

Branch `foundation`. Done: contracts for every domain, simple first versions of files, graph,
timeline, notes and agents that work end to end in memory, desktop shell, eight themes, the dot-art
sky and town, the shared interface kit, `scripts/look.mjs` for pictures.
Next: 16 areas in parallel, one branch each (`area/<name>`), see `docs/AREAS.md`.

How to build: `npm install`, `npm run build`, `node scripts/look.mjs --desktop`.

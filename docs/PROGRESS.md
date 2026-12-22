# Progress

Where Blueprint stands, for whoever picks it up next.

## 0.1.0, December 22, 2026

The first version you can install and use on Windows. [The README](../README.md) says what works and what
doesn't. About 1,750 unit tests, and tests that use the whole app like a person, pass on Linux and on
GitHub's Windows computers. There the installer also installs, opens and uninstalls cleanly.

## Next

Before it's public:

- Pick a license, and look into the name: at least one other coding tool is called Blueprint.
- Put a contact for security problems in [SECURITY.md](SECURITY.md).
- Read again what each agent's maker allows. [AGENTS.md](AGENTS.md) has what we found, with dates.
- Sign the installer, so Windows stops warning about it. Then the app can update itself too.

The app:

- Try every agent with a real account. Only Claude Code was started for real, and nobody was signed in.
- Screens at 125% and 150%, with a graphics card, and with a screen reader, on a real computer.
- C# and Rust in the blueprint, and wires from HTML pages to their scripts.
- Pictures for agents that use an API key.
- Files over 5 MB, and files Git ignores, in the timeline.
- A screen for Git, a debugger, and Mac.

## Making a version

1. `npm run typecheck`, `npm run lint` and `npm test`.
2. `npm run build`, then `npm run e2e`. On Linux, put `xvfb-run -a` in front of the second one.
3. Push to a branch called `windows/<something>` to test the installer on Windows. A branch that starts with
   `windows/release` also keeps the installer for three days, on the run's page. A run costs about $0.15 of
   GitHub's free monthly minutes.

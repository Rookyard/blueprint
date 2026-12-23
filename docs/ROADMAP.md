# Roadmap

What we want to do next. For what's in each version so far, see [releases](releases).

## Before going public

- Look into the name. At least one other coding tool is called Blueprint.
- Add a security contact to [SECURITY.md](SECURITY.md) and one for conduct reports to
  [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).
- Re-read each agent vendor's terms. [AGENTS.md](AGENTS.md) has what we found, with dates, and two open questions.

## The app

- Test every agent with a real account. So far nobody has been signed in to any of them.
- Test the Claude Code and Codex copies inside the real desktop apps. Some of the folder locations are guesses.
- Sign the Windows installer and the macOS app. That gets rid of the warnings and lets the Mac version update itself.
- Use it for a few days of real work on a Mac, and on Windows at 125% and 150% scaling, with a graphics card and with
  a screen reader.
- Try C#, Zig and Swift with their real debuggers. So far they've only run against a mock.
- Draw wires from HTML pages to their scripts.
- Debug pages in the browser.
- Support pictures for agents that use an API key.
- Include files over 5 MB and files Git ignores in the timeline.

## How releases have been tested

The unit and end-to-end tests run on Linux. On GitHub's Windows and Mac machines we install the app and use it the way
a person would, and on Windows we also test updating and uninstalling. The Mac has Apple silicon and macOS 26.

[RELEASING.md](RELEASING.md) explains how to make a release.

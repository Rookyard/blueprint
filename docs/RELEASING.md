# Making a version

A version gets out in two steps. GitHub builds the installers and puts them in a **draft**, which only
people who can write to this repository see. Then a person reads the draft, tries it and presses Publish.
From that moment, every installed Blueprint finds the new version within a few hours.

## Step by step

1. **Pick the number.** `npm version 1.1.0 --no-git-tag-version` changes `package.json` and
   `package-lock.json`. It's three numbers: a fix raises the last, something new the middle.
2. **Write what's new** in `docs/releases`, in a file called `1.1.0.md`. A few lines, for the people who use it. The app shows
   them after the update, so no pictures. Links have to start with `https://`.
3. **Check it.** `npm run typecheck`, `npm run lint` and `npm test`. Then start the workflows `Windows`
   and `Mac` by hand (Actions, "Run workflow"). `Windows` also installs an older copy and lets it update itself.
4. **Build it.** Push the commit, then either push a tag (`git tag v1.1.0 && git push origin v1.1.0`) or
   start the workflow `Release` by hand.
5. **Read the draft.** Its page is linked from the run's summary, which also says what's missing. Download
   the files for your own computer from the draft and use them for a few minutes.
6. **Publish it** on that page, with "Set as the latest release" ticked. That's how the app knows.

Something wrong with the draft? Fix it, push, and start `Release` again. It puts the new files in the place of
the old ones. When only one system failed, "Re-run failed jobs" does just that one. It never touches a
version that's published.

## What's in it

| File                                           | For                                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `Blueprint-Setup-…-x64.exe`                    | Windows. Updates itself.                                                                                                                    |
| `Blueprint-Portable-…-x64.zip`                 | Windows, without installing. Only says when there's a new version.                                                                          |
| `Blueprint-…-arm64.dmg`, `Blueprint-…-x64.dmg` | Macs with Apple silicon, and with Intel.                                                                                                    |
| The other zips and `.blockmap` files           | What a signed Mac app downloads to update itself.                                                                                           |
| `latest.yml`, `latest-mac.yml`                 | What the app reads: the newest number, the notes, and the size and SHA-512 of each file. A download that isn't exactly that is thrown away. |

`scripts/release.mjs` checks those sums before it sends anything. Leave the names as they are.

## A bad version got out

Installed copies never go back by themselves, so taking a version away only helps those who don't have it yet.

1. Open the release on GitHub, press edit and tick "Set as a pre-release". The app stops finding it at once,
   and finds the one before it as the newest.
2. Fix it, give it a **higher** number, and publish that. Those who have the bad one get it by themselves.
3. If their app doesn't start anymore, it can't update itself either. Say on the release page that they have
   to get the new installer by hand. It keeps their settings and timeline.

Don't replace the files of a version that's published. Someone may be halfway through downloading it.

## While the repository is private

Nobody's app can see the releases then, not even yours. It says nothing about that and looks again later.
Updates start working the day the repository is public.

## Signing

Without a certificate, Windows and macOS warn people the first time. The app needs no change for the day
there is one: it looks at its own signature. The workflow needs the keys, as secrets of this repository,
handed to the build step in `release.yml` and to no other.

- **Windows**: `WIN_CSC_LINK` (the certificate, as base64) and `WIN_CSC_KEY_PASSWORD`. A signed app only installs
  new versions signed under the same name. So a new name on the certificate needs one version in between that
  knows both (`publisherName` in electron-builder).
- **macOS**: [MAC.md](MAC.md) says what's needed. A signed app updates itself. An unsigned one opens the page.

## Trying updates without GitHub

`tests/e2e/updates.test.ts` runs everything up to the installer on any computer. `tests/windows/update.ps1` does the
rest with two real installers. `BLUEPRINT_VERSION=99.0.0 npm run dist:win` packs the same code under another number.
`BLUEPRINT_UPDATES_FROM=http://127.0.0.1:8000/` makes the app look in a folder on your own computer. Any address
that isn't `127.0.0.1` is ignored.

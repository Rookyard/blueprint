# Making a release

GitHub builds the installers and puts them in a **draft** release, which only people with write access can see. Someone then tries
the draft and publishes it. Installed copies of Blueprint find the new version within a few hours of that.

## Step by step

1. **Pick the number.** `npm version 1.1.0 --no-git-tag-version` updates `package.json` and `package-lock.json`. Raise the last
   number for a fix and the middle one for something new.
2. **Write the release notes** in `docs/releases`, in a file named after the version, like `1.1.0.md`. Keep it to a few lines for the
   people who use the app. The app shows them after the update, so don't use pictures. Links have to start with `https://`.
3. **Test it.** Run `npm run typecheck`, `npm run lint` and `npm test`. Then start the `Windows` and `Mac` workflows by hand (Actions,
   "Run workflow"). `Windows` also installs an older copy and lets it update itself.
4. **Build it.** Push the commit, then either push a tag (`git tag v1.1.0 && git push origin v1.1.0`) or start the `Release` workflow
   by hand.
5. **Try the draft.** The run's summary links to it and lists anything that's missing. Download the files for your own computer and use
   them for a few minutes.
6. **Publish it** from that page, with "Set as the latest release" ticked. The app relies on that to find the new version.

If something's wrong with the draft, fix it, push, and start `Release` again. The new files replace the old ones. If only one system
failed, use "Re-run failed jobs". The workflow never touches a published release.

## What's in it

| File                                           | For                                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `Blueprint-Setup-…-x64.exe`                    | Windows. Updates itself.                                                                                                                    |
| `Blueprint-Portable-…-x64.zip`                 | Windows, without installing. Only says when there's a new version.                                                                          |
| `Blueprint-…-arm64.dmg`, `Blueprint-…-x64.dmg` | Macs with Apple silicon, and with Intel.                                                                                                    |
| The other zips and `.blockmap` files           | What a signed Mac app downloads to update itself.                                                                                           |
| `latest.yml`, `latest-mac.yml`                 | What the app reads: the newest number, the notes, and the size and SHA-512 of each file. A download that isn't exactly that is thrown away. |

`scripts/release.mjs` checks those sums before it uploads anything. Don't rename the files.

## If a bad version gets out

Installed copies never downgrade, so removing a release only helps people who don't have it yet.

1. Edit the release on GitHub and tick "Set as a pre-release". The app stops finding it right away and treats the one before it as the
   latest.
2. Fix the problem and publish it under a **higher** number. People with the bad version will get it automatically.
3. If the bad version doesn't start, it can't update itself. Say on the release page that people need to download the new installer by
   hand. It keeps their settings and timeline.

Don't replace the files of a published release. Someone may be halfway through downloading them.

## While the repository is private

Nobody's app can see the releases, including yours. It doesn't show an error and tries again later. Updates will start working when the
repository becomes public.

## Signing

Without a certificate, Windows and macOS warn people the first time they open the app. The app checks its own signature, so it won't need
changes once we have one. The workflow needs the keys as repository secrets, passed only to the build step in `release.yml`.

- **Windows**: `WIN_CSC_LINK` (the certificate, as base64) and `WIN_CSC_KEY_PASSWORD`. A signed app only installs updates signed under the
  same name. If the name on the certificate changes, you need one version in between that knows both (`publisherName` in
  electron-builder).
- **macOS**: see [MAC.md](MAC.md). A signed app updates itself. An unsigned one opens the download page.

## Testing updates without GitHub

`tests/e2e/updates.test.ts` runs everything up to the installer, on any computer. `tests/windows/update.ps1` does the rest with two real
installers. `BLUEPRINT_VERSION=99.0.0 npm run dist:win` packs the same code under another version number.
`BLUEPRINT_UPDATES_FROM=http://127.0.0.1:8000/` makes the app look in a folder on your own computer. Any address other than `127.0.0.1` is
ignored.

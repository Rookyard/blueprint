# Blueprint on a Mac

Blueprint runs on macOS 13 and newer, on Apple silicon (M1 and later) and Intel. Each has its own download. To see which chip
you have, open the Apple menu and choose **About This Mac**.

## Opening it the first time

We don't have an Apple certificate yet because it costs money every year. Until we do, macOS says it can't check the app. Only
bypass that warning for a file from [our own releases page](https://github.com/Rookyard/blueprint/releases/latest) or one you
built yourself.

1. Open the `.dmg` and drag Blueprint to **Applications**.
2. Open Blueprint from Applications. macOS says it couldn't be checked. Click **Done**, not "Move to Trash".
3. Open **System Settings**, go to **Privacy & Security** and scroll down to **Security**. Click **Open Anyway** next to
   Blueprint. The button is there for about an hour after step 2.
4. macOS asks once more and wants your password. After that, Blueprint opens like any other app.

These steps come from Apple's [guide](https://support.apple.com/guide/mac-help/mh40616/mac) and
[support page](https://support.apple.com/102445), read on 22 December 2026, when macOS 27 was the newest version. On a Mac from
work or school, an administrator may have turned this off.

### If there's no Open Anyway button

One [test on macOS 26](https://eclecticlight.co/2026/08/11/how-can-you-run-code-that-hasnt-been-notarised/) found that macOS only
offered to move an app like ours to the Trash. If that happens, run this in Terminal to remove the mark that says the app was
downloaded:

```sh
xattr -dr com.apple.quarantine /Applications/Blueprint.app
```

This also skips Apple's check for known malware at the first start, so be sure where the file came from. An app you
[build yourself](../README.md#build-it-yourself) never gets that mark.

## Permissions macOS may ask for

- Access to Documents, Desktop or Downloads, if your project is in one of them.
- The microphone, your local network or another app, if a program you started in the terminal wants it. macOS asks on behalf of
  the app that program runs in. Blueprint doesn't use any of these itself.
- Your keychain password, only if you save an API key in Blueprint. The key that locks it is in your keychain as "Blueprint Safe
  Storage".

Without a certificate, macOS treats every new version as a different app, so it may ask again after an update.

## Differences from Windows

- The menu bar has Blueprint's commands, with the shortcuts you chose.
- Closing the window leaves Blueprint running, along with its agents and terminals. Click the Dock icon to bring your project
  back. **Command+Q** quits completely, and asks first about unsaved files.
- You can drop a folder on the Dock icon to open it as a project, or right-click the icon for recent projects.
- Updates don't install themselves yet, because macOS only allows that for apps with a certificate.
- Settings, timelines and notes are in `~/Library/Application Support/Blueprint`. To remove Blueprint completely, move the app and
  that folder to the Trash and delete "Blueprint Safe Storage" in Keychain Access.

## Building it

`npm run dist:mac` makes a disk image and a zip for both chips in `release/`. You need a Mac to sign an app or make a disk image. On
Linux, the command makes unsigned zips, which are only good for looking inside.

Without a certificate, the app gets an anonymous ("ad hoc") signature, because Apple silicon won't start anything unsigned.

### With a certificate

The code already supports this. You only need to set these environment variables:

| Variable                               | What it is                                                                         |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| `CSC_LINK`                             | The "Developer ID Application" certificate as a `.p12` file, or the same in base64 |
| `CSC_KEY_PASSWORD`                     | Its password                                                                       |
| `APPLE_API_KEY`                        | The path of an App Store Connect API key, a `.p8` file                             |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Which key that is, and whose                                                       |

You need to be a member of the Apple Developer Program. With a certificate:

- The hardened runtime is turned on, with the exceptions in `packaging/mac.entitlements.plist`.
- Apple checks each version ("notarizing"), so people only see one ordinary question at the first start.
- Permissions and keychain access survive updates, and updates can install themselves.

Store these as repository secrets and pass them only to the step in `release.yml` that runs `npm run dist:mac`. Never put them in a
file in the repository.

## What was tested

We tested these on Linux, with the app told that it's on a Mac:

- closing the window and coming back, quitting with and without a window, and quitting with unsaved work
- dropping a folder on the icon, with and without a window
- the menu, and the space for the window's buttons
- that both packages contain what they should, and nothing for other systems

On one of GitHub's Macs, with Apple silicon and macOS 26, our tests built the app, installed it from its disk image, opened it and used
it. `.github/workflows/mac.yml` repeats that whenever someone starts it. It covers the unit tests, both builds and their signatures, the
Dock, the menu, the terminal and the same end-to-end tests as on Windows. It also starts the Intel version through Rosetta.

Nobody has tested a real Intel Mac, macOS 13 to 15 or 27, a real agent sign-in, two screens, a trackpad on the blueprint, VoiceOver,
or signing with a certificate.

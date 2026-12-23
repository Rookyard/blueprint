# Blueprint on a Mac

Blueprint runs on macOS 13 and newer, on Apple silicon (M1 and later) and on Intel. Each has its own download,
and the Apple menu, **About This Mac**, says which chip you have.

## Opening it the first time

Blueprint has no certificate from Apple yet. That costs money every year, and until we have one, macOS says it
can't check the app. Only go past that for a file from
[our own releases page](https://github.com/Rookyard/blueprint/releases/latest), or for one you built yourself.

1. Open the `.dmg` and drag Blueprint to **Applications**.
2. Open Blueprint from Applications. macOS says it couldn't be checked. Press **Done**, not "Move to Trash".
3. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**. It names Blueprint
   there. Press **Open Anyway**. The button is there for about an hour after step 2.
4. macOS asks once more, and wants your password. After that, Blueprint opens like any other app.

These are the steps in Apple's own [guide](https://support.apple.com/guide/mac-help/mh40616/mac) and
[support page](https://support.apple.com/102445), read on 22 December 2026, when the newest was macOS 27. On a Mac
from work or school, someone may have switched this off.

**If there's no Open Anyway.** One [test on macOS 26](https://eclecticlight.co/2026/08/11/how-can-you-run-code-that-hasnt-been-notarised/)
found that macOS only offered the Trash for an app like ours. Then this line in Terminal takes the mark off that
says the app was downloaded, and macOS stops asking:

```sh
xattr -dr com.apple.quarantine /Applications/Blueprint.app
```

It also means that Apple's check for known malware doesn't run at the first start. So be sure where the file
came from. An app you [build yourself](../README.md#build-it-yourself) never gets that mark.

## What macOS may ask

- **To look into Documents, Desktop or Downloads**, when your project is in one of them.
- **For the microphone, the network around you, or another app**, when a program you started in the terminal
  wants it. macOS asks on behalf of the app that program runs in. Blueprint itself uses none of these.
- **For your keychain password**, only when you keep an API key in Blueprint. The key that locks it is in your
  keychain as "Blueprint Safe Storage".

Without a certificate, every new version is a stranger to macOS, so after an update it may ask these again.

## What's different from Windows

- The menu at the top of the screen has Blueprint's commands, with the keys you chose.
- Closing the window keeps Blueprint running, and agents and terminals with it. Click its icon in the Dock and
  your project is there again. **Command+Q** stops everything, and asks first about files you haven't saved.
- Drop a folder on the icon in the Dock to open it as a project. Right-click it for your recent ones.
- New versions don't install themselves yet, because macOS only allows that to apps with a certificate.
- Settings, timelines and notes are in `~/Library/Application Support/Blueprint`. To remove Blueprint
  completely, move the app and that folder to the Trash, and delete "Blueprint Safe Storage" in Keychain Access.

## Building it

`npm run dist:mac` makes a disk image and a zip for both chips in `release/`. It needs a Mac: nothing else can
sign an app or make a disk image. On Linux it makes unsigned zips, good for looking inside.
Without a certificate it signs without a name ("ad hoc"), because Apple silicon starts nothing that isn't signed.

### With a certificate

The code is ready for it, and only these environment variables change:

| Variable                               | What it is                                                                         |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| `CSC_LINK`                             | The "Developer ID Application" certificate as a `.p12` file, or the same in base64 |
| `CSC_KEY_PASSWORD`                     | Its password                                                                       |
| `APPLE_API_KEY`                        | The path of an App Store Connect API key, a `.p8` file                             |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Which key that is, and whose                                                       |

It takes a membership of the Apple Developer Program. With it:

- macOS' strict rules (the hardened runtime) switch on, with the exceptions in `packaging/mac.entitlements.plist`.
- Apple checks each version and remembers it ("notarizing"). The first start is one ordinary question.
- Permissions and the keychain survive an update, and updates can install themselves.

Keep them as secrets of the repository and hand them only to the step in `release.yml` that runs
`npm run dist:mac`. They never belong in a file here.

## What was tested

By us on Linux, with the app told that it's on a Mac:

- closing the window and coming back, quitting with and without a window, and with unsaved work
- dropping a folder on the icon, with and without a window
- the menu, and the room for the window's buttons
- that both packages hold what they should, and nothing for other systems

On a real Mac, one of GitHub's with Apple silicon and macOS 26, the app was built, installed from its disk image,
opened and used by our tests. `.github/workflows/mac.yml` does that again whenever someone starts it: the unit tests,
both builds and their signatures, the Dock, the menu, the terminal and the same stories as on Windows. It also starts
the Intel version, through Rosetta.

Nobody has tested these yet: a real Mac with an Intel chip, macOS 13 to 15 and 27, a real sign-in of an agent,
two screens, a trackpad on the blueprint, VoiceOver, and signing with a certificate.

# Releasing Huddle as an app (.dmg)

Huddle is installed from this repo today (README → Install). This page is for later: packaging Huddle as a ready-made `Huddle.app` in a `.dmg`, so that someone can install it without Terminal. No download is published yet, and the build below is not signed with an Apple Developer ID.

## Building it

```sh
sh menubar/build/release.sh        # → menubar/dist/Huddle-<version>-universal.dmg and menubar/dist/mac-universal/Huddle.app
```

Needs Xcode command line tools (`swiftc`) and Node. The build is **universal**: one app that runs on Apple silicon and Intel Macs (about 185 MB). `HUDDLE_ARCH=arm64` or `HUDDLE_ARCH=x64` builds for one kind only (about 105 MB; the output folder and file name change to match). The script stages everything under `menubar/build/stage`, so it never touches `pipe/node_modules` or the helper apps you run from source.

What's in `Huddle.app` (config: `menubar/electron-builder.config.js`, paths: `menubar/paths.js`):

| In the bundle | What |
| --- | --- |
| `Contents/Resources/app.asar` | the menu-bar app (`menubar/`, no tests) |
| `Contents/Resources/pipe/` | the MCP server and mailbox with their `node_modules`, as real files: Claude Code runs `server.js` from here |
| `Contents/Helpers/HuddleListen.app`, `HuddleKeys.app` | the two Swift helpers, built for macOS 13+ (each one file for both kinds of Mac) |

- **First-run setup** (`menubar/setup.js`, packaged app only): runs `claude mcp add --scope user huddle -e ELECTRON_RUN_AS_NODE=1 -- <Huddle.app>/Contents/MacOS/Huddle <Huddle.app>/Contents/Resources/pipe/server.js`, so no `node` is needed, and the same through `codex mcp add` and `grok mcp add` if Codex or Grok is installed (Codex's config is first saved as `config.toml.before-huddle`). It replaces an existing `huddle` entry, **including the one from the source install above**; to go back, run the Install section's `claude mcp add` line again after `claude mcp remove --scope user huddle`. `HUDDLE_NO_SETUP=1` skips it.
- **Check a build without starting a second Huddle** (no tray, keys or mic; throwaway config so yours isn't touched):

  ```sh
  T=$(mktemp -d); HOME=$T CLAUDE_CONFIG_DIR=$T/claude CODEX_HOME=$T/codex GROK_HOME=$T/grok HUDDLE_SELFTEST=$T/report.json HUDDLE_SELFTEST_SETUP=1 \
    menubar/dist/mac-universal/Huddle.app/Contents/MacOS/Huddle; cat $T/report.json
  ```

  Put `arch -x86_64` in front of the app's path to check the Intel half on an Apple silicon Mac (needs Rosetta).

### Signing and notarization

With nothing set, the build is **ad-hoc signed and not notarized**: it runs on this Mac, and on other Macs Gatekeeper blocks it until the user allows it (see "Installing from the .dmg" below). The signed path below is wired in the config but **has never been run**: there was no certificate to run it with.

One-time Apple steps:

1. Join the Apple Developer Program (developer.apple.com, paid).
2. Create a **Developer ID Application** certificate (Xcode → Settings → Accounts → Manage Certificates → + → Developer ID Application) so it is in your login keychain. `security find-identity -v -p codesigning` must list it.
3. For notarization, either make an app-specific password for your Apple ID (account.apple.com → Sign-In and Security), or an App Store Connect API key (Users and Access → Integrations → Team keys, role Developer; download the `.p8`).

Then build with:

| Variable | What |
| --- | --- |
| `HUDDLE_SIGN=1` | Sign with the Developer ID certificate in the keychain, hardened runtime on, both helper apps signed too |
| `CSC_NAME` | Optional: which certificate, if there are several (the name after "Developer ID Application: ") |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | Instead of the keychain: a `.p12` export of the certificate (path or base64) and its password. Either one turns signing on |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarize with an Apple ID, **or** |
| `APPLE_API_KEY` (path to the `.p8`), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | notarize with an API key, **or** |
| `APPLE_KEYCHAIN_PROFILE` | notarize with a profile saved by `xcrun notarytool store-credentials` |

```sh
HUDDLE_SIGN=1 APPLE_ID=you@example.com APPLE_APP_SPECIFIC_PASSWORD=xxxx-xxxx-xxxx-xxxx APPLE_TEAM_ID=ABCDE12345 sh menubar/build/release.sh
spctl -a -vv -t exec menubar/dist/mac-universal/Huddle.app      # want: accepted, source=Notarized Developer ID
xcrun stapler validate menubar/dist/mac-universal/Huddle.app
```

- Signing without the notarization variables gives a signed, un-notarized app: Gatekeeper still warns.
- Entitlements: `menubar/build/entitlements.mac.plist` (JIT for Electron, Apple Events, microphone); the ad-hoc build uses `entitlements.adhoc.plist`, the same plus `disable-library-validation`. Speech Recognition and Input Monitoring need no entitlement, only the user's yes.
- The `.dmg` itself is not signed or notarized, only the app inside it (which is stapled). If Gatekeeper complains about the disk image: `xcrun notarytool submit <dmg> --wait`, then `xcrun stapler staple <dmg>`.
- With a real certificate, macOS keeps the user's permissions across updates. Ad-hoc builds lose them on every build.

## Installing from the .dmg

For the person who gets the `.dmg`. After these steps, the first launch, the permissions and the voice are as in [INSTALL.md](INSTALL.md).

1. Open `Huddle-<version>-universal.dmg`.
2. Drag **Huddle** onto **Applications**.
3. Open Huddle from Applications (not from the disk image: Huddle can't connect to Claude Code from there, and says so).

### "Apple could not verify Huddle…"

This build isn't signed with an Apple Developer ID yet, so macOS blocks the first launch. Do one of these, once:

- **Terminal (most reliable):** `xattr -dr com.apple.quarantine /Applications/Huddle.app`, then open Huddle.
- **Or in System Settings:** try to open Huddle, click **Done** on the warning, then go to System Settings → Privacy & Security, scroll down to "Huddle was blocked…", click **Open Anyway** and confirm. If macOS later blocks "Huddle Keys" or "Huddle Listen" the same way, use the Terminal line above: it clears all three.

- On first launch the app connects itself to Claude Code, and to Codex and Grok if they are installed. If you move Huddle.app later, open it again: it re-connects from the new place.
- Because the build isn't Developer ID signed, macOS treats every new version as a new app: after an update it asks for the permissions again.
- Uninstall: quit Huddle, delete it from Applications, then the `mcp remove` lines in INSTALL.md.

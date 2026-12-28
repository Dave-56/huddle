# Huddle

Your AI coding sessions, talking to each other. Voice first, from the Mac menu bar.

**Problem:** my knowledge is split across many AI sessions and tools, so I'm the one carrying it: passing findings between them and re-explaining the same things to each.

Huddle is two parts:

- **The pipe:** any Claude Code, Codex or Grok session on your Mac can ask another one by name, even one that is asleep.
- **The menu bar app:** hold ⌥, say what you want, let go. Huddle works out which session it is for, sends it, and says the answer aloud. A list shows which sessions need you, which are working, and which are done.

Early software, built and used on one Mac so far. macOS only.

## What's here

| Folder | What it is |
| --- | --- |
| `pipe/` | MCP server + local mailbox. A session asks another by name; asleep sessions are woken with their full memory. Name two or more for a group room: they answer, read each other's answers once, and you get one combined answer. Works by itself, without the menu bar app. |
| `menubar/` | The Mac menu-bar app: hold ⌥ to talk, a wave while it listens and speaks, one list of your sessions. |
| `app/` | An earlier group-chat window. Paused. |
| `board-test/` | The first experiment. Done. |

## Install

**Ask your agent.** Tell Claude Code, Codex or Grok: *"Install Huddle from github.com/Dave-56/huddle and get it working."* It reads [AGENTS.md](AGENTS.md), runs one command, and tells you the few clicks only you can do:

```sh
curl -fsSL https://raw.githubusercontent.com/Dave-56/huddle/main/install.sh | sh
```

`node ~/Huddle/app/pipe/doctor.js` says what works and what is left. Or do it by hand:

You need: a Mac, [Node.js](https://nodejs.org) 22 or newer, Xcode's command line tools (`xcode-select --install`), and [Claude Code](https://claude.com/claude-code) signed in.

Your sessions can be Claude Code, Codex or Grok in any mix. Huddle's own brain runs on Claude, so the Claude sign-in is needed either way.

```sh
git clone https://github.com/Dave-56/huddle.git && cd huddle

# 1. The pipe: lets every Claude Code session message the others
cd pipe && npm install
claude mcp add --scope user huddle -- node "$PWD/server.js"

# 2. The menu bar app
cd ../menubar && npm install
sh listen/build.sh && sh keys/build.sh   # two small helper apps: speech, and the ⌥ key
npm start
```

The first launch walks you through set-up, including the macOS permissions. Codex and Grok sessions: see `pipe/README.md`.

## Voice

Huddle hears you and speaks through Google's Gemini Live. It works as soon as you start it: no key, no sign-up.

| | Price | Voice a month |
| --- | --- | --- |
| Huddle's voice, free | $0 | 20 minutes |
| Huddle's voice, Plus | $12 a month | 120 minutes |
| Your own Gemini key | $0 to Huddle | no limit; you pay Google |

Every plan has every feature. When the month's voice is used up, Huddle stops and says so; the Huddle menu then shows **Upgrade** and **Use the key I copied**. Huddle never falls back to a robotic voice.

**Your own key:** make one at https://aistudio.google.com/apikey, copy it, click the Huddle icon → the Voice line → **Use the key I copied**. Huddle checks it with Google and puts it in your Mac's Keychain (as `gemini-api-key`), never in a file. Or from Terminal: `cd menubar && npm run key` (`-- --check` tells you whether one is saved, `-- --remove` deletes it).

**How Huddle's own voice works:** your Mac asks Huddle's voice service (`cloud/`) for a short-lived, single-use pass, then talks to Google directly with it. Nothing you say and nothing Huddle says passes through the service. It learns one thing: that this install, known only by a random code, used a pass for so many seconds.

## Install the app (no Terminal)

Build the `.dmg` with `sh menubar/build/release.sh` (a download will be on the [Releases page](https://github.com/Dave-56/huddle/releases) once one is published), drag Huddle to Applications, open it. Huddle connects itself to Claude Code on first launch. Steps, the Gatekeeper warning and every permission prompt: [INSTALL.md](INSTALL.md).

## Building a release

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

With nothing set, the build is **ad-hoc signed and not notarized**: it runs on this Mac, and on other Macs Gatekeeper blocks it until the user allows it (INSTALL.md). The signed path below is wired in the config but **has never been run**: there was no certificate to run it with.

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

## Using it

Hold ⌥, talk, let go. That is the one way in: Huddle has no text box.

| Say | What happens |
| --- | --- |
| "ask api how the test went" | Sends to that session; you hear a short spoken answer |
| "more" | Reads the rest of the last answer aloud |
| "what is billing about, what should I do?" | Huddle reads that session and answers you itself |
| "ask backend and website to agree on X" | Group room: each answers, reads the others once, you hear one combined answer |
| "send website's last answer to Research" | Types it into the ChatGPT chat "Research", labelled `from claude code (website):` |
| "send Research's reply to website" | Sends ChatGPT's latest reply to that session |
| "start a Codex session in my-project and fix X" | Starts a new session in that project folder |
| "cancel" | Stops before sending |

- Unsure who you mean? Huddle asks out loud ("I see 2 website sessions…") and never guesses.
- Talk over Huddle while it is speaking and it stops to listen (with a Gemini key; new, and little tested with speakers).
- Click the menu bar icon for the list: **Needs you**, **Working**, **Done**, and the rest. Click a row to read what you asked and what it said. When a session needs an answer, open its row, hold ⌥ and say it.
- Right-click the icon for "Read answers aloud" and "Quit Huddle".
- For exact text (a link, a long brief), say "paste this to the website session": Huddle opens that session and you paste it there.

More detail on each part: `menubar/README.md`.

## From inside a session

Once the pipe is installed, in any Claude Code session:

- "ask api how login works": that session answers, and the reply comes back here.
- "ask backend and website to agree on X": a group room, one combined answer.
- "ask ChatGPT to find Reddit threads about X": Huddle opens a new ChatGPT chat in a background browser tab, waits until ChatGPT has finished, and brings back the whole answer with the chat link. This one needs the menu bar app running.

## Browser chats

ChatGPT, Claude.ai and grok.com chats that are open in a Comet or Chrome tab show in the list, and you can send between them and your sessions.

- "send this Claude chat to ChatGPT, ask it to check the numbers": Huddle sends Claude's last answer and your note to a ChatGPT chat, waits for the full answer and reads it to you.
- "send that back to the Claude chat": types it into the Claude chat, waits until Claude has finished, and reads the reply to you. One hop per command: nothing is passed on again by itself.
- It all runs in your own browser tab, with your own sign-in. Nothing is set up on those sites.
- Claude.ai doesn't draw messages in a background tab, so Huddle reads them from claude.ai's own web API inside the page (read only). Artifacts Claude made are not in the text.

## Codex and Grok

Codex sessions (the desktop app and the `codex` CLI) and Grok sessions (the `grok` CLI) are members like Claude Code sessions: they show in the list, you can send to them, put them in a group room, and Huddle wakes them to answer. So that they can ask others too: `sh pipe/install-codex.sh`, `sh pipe/install-grok.sh` (see `pipe/README.md`).

## What leaves your Mac

- **Messages between sessions** stay on this Mac, in `~/Huddle`.
- **Working out what you meant** goes through Claude, with your own Claude Code sign-in.
- **What you say and what Huddle says aloud** go to Google (Gemini Live), with the names Huddle listens for (your session and chat names). That is so with your own key and with Huddle's own voice alike; either way it goes straight from your Mac to Google.
- **With Huddle's own voice** (no key of your own), Huddle's voice service also gets a random code for this install (`~/Huddle/install.json`) and how many seconds of voice each pass was used. No name, no mail, no sound, no text.
- **The first-run questions** ("what do you use AI for?") are saved on this Mac and sent nowhere unless you set an address for them yourself.

## Permissions

The first launch asks for these one at a time. If something "does nothing", check here first.

| For | Where | Turn on |
| --- | --- | --- |
| Microphone | System Settings → Privacy & Security → **Microphone** | **Huddle Listen** |
| Speech to text | System Settings → Privacy & Security → **Speech Recognition** | **Huddle Listen** |
| Hold ⌥ to talk | System Settings → Privacy & Security → **Input Monitoring** | **Huddle Keys**, then restart Huddle |
| Seeing browser chats | Pop-up "Electron wants to control Comet", or System Settings → Privacy & Security → **Automation** → Electron | **Comet** (or Google Chrome) |
| Sending to / reading browser chats | **Chrome:** View → Developer → Allow JavaScript from Apple Events. **Comet** hides this menu: quit Comet (⌘Q), set `"browser": {"allow_javascript_apple_events": true}` in `~/Library/Application Support/Comet/Default/Preferences` (back it up first), reopen | Once per browser |

`tccutil reset ListenEvent dev.huddle.keys` clears a stuck Input Monitoring entry.

## Working on Huddle

- `menubar/listen/HuddleListen.app` (speech) and `menubar/keys/HuddleKeys.app` (hold ⌥) are build outputs, not in git. macOS ties Microphone, Speech and Input Monitoring permission to the exact build, so **every rebuild loses those permissions**. Rebuild a helper only when its `main.swift` changed, then grant them again. In a second checkout, copy the built apps over instead of rebuilding.
- Only one Huddle should run at a time (each starts its own key watcher).
- Tests are plain Node files next to the code (`pipe/*-test.js`, `menubar/*-test.js`); the command for each is at the top of the file. Most use a made-up mic, speaker and `claude`. A few take the keyboard or call real services, and say so.

## License

MIT. See `LICENSE`. The bundled DM Sans font has its own license (SIL Open Font License) in `menubar/fonts/`.

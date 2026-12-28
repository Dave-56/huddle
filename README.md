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

Huddle is open source (MIT) and installs from this repo. There is no app to download yet.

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

The first launch walks you through set-up, including the macOS permissions (each one, and what to check if something does nothing: [INSTALL.md](INSTALL.md)). Codex and Grok sessions: see `pipe/README.md`.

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
- Packaging Huddle as a `.dmg` app (built and tested, not published yet): [RELEASING.md](RELEASING.md).

## License

MIT. See `LICENSE`. The bundled DM Sans font has its own license (SIL Open Font License) in `menubar/fonts/`.

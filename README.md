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

You need: a Mac, [Node.js](https://nodejs.org) 22 or newer, Xcode's command line tools (`xcode-select --install`), and [Claude Code](https://claude.com/claude-code) signed in.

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

## Add a Gemini key (for the real voice)

Huddle hears you and speaks through Google's Gemini Live. Without a key it still works, but it understands you more slowly and answers in the Mac's built-in voice.

1. Make a key at https://aistudio.google.com/apikey.
2. Run this and paste the key when asked:

```sh
cd menubar && npm run key
```

3. Quit Huddle and start it again.

The key is not shown as you paste it. It goes only into your Mac's Keychain (as `gemini-api-key`), never into a file. `npm run key -- --check` tells you whether a key is saved and whether Google accepts it; `npm run key -- --remove` deletes it.

## Using it

Hold ⌥, talk, let go. That is the one way in: Huddle has no text box.

| Say | What happens |
| --- | --- |
| "ask farza how the test went" | Sends to that session; you hear a short spoken answer |
| "more" | Reads the rest of the last answer aloud |
| "what is tempo about, what should I do?" | Huddle reads that session and answers you itself |
| "ask signals and agentphone to agree on X" | Group room: each answers, reads the others once, you hear one combined answer |
| "send agentphone's last answer to Branch" | Types it into the ChatGPT chat "Branch", labelled `from claude code (agentphone):` |
| "send Branch's reply to agentphone" | Sends ChatGPT's latest reply to that session |
| "start a Codex session in my-project and fix X" | Starts a new session in that project folder |
| "cancel" | Stops before sending |

- Unsure who you mean? Huddle asks out loud ("I see 2 agentphone sessions…") and never guesses.
- Talk over Huddle while it is speaking and it stops to listen (with a Gemini key; new, and little tested with speakers).
- Click the menu bar icon for the list: **Needs you**, **Working**, **Done**, and the rest. Click a row to read what you asked and what it said. When a session needs an answer, open its row, hold ⌥ and say it.
- Right-click the icon for "Read answers aloud" and "Quit Huddle".
- For exact text (a link, a long brief), say "paste this to the agentphone session": Huddle opens that session and you paste it there.

More detail on each part: `menubar/README.md`.

## From inside a session

Once the pipe is installed, in any Claude Code session:

- "ask farza how MIM reaches Muse": that session answers, and the reply comes back here.
- "ask signals and agentphone to agree on X": a group room, one combined answer.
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
- **With a Gemini key saved:** the sound of each thing you say goes to Google, with the list Huddle uses to pick a session (session names, what each was last asked and last said, open chats, project folder names). So do the lines Huddle reads aloud. No key, or `"live": "off"` in `~/Huddle/menubar.json`: nothing goes to Google, and speech is turned into text on this Mac.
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
- `TODO.md` has what is built, what is untested, and what is next.

## License

MIT. See `LICENSE`. The bundled DM Sans font has its own license (SIL Open Font License) in `menubar/fonts/`.

# Installing Huddle

Huddle lives in the Mac menu bar. Hold ⌥ Option, talk, let go: it sends what you said to the right AI coding session and reads the answer back.

Huddle is open source (MIT). It installs from its GitHub repo onto your Mac; there is no app to download yet.

**You need:** a Mac, [Node.js](https://nodejs.org) 22 or newer, Xcode's command line tools (`xcode-select --install`), and [Claude Code](https://claude.com/claude-code) installed and signed in.

## 1. Install

**Ask your agent.** Tell Claude Code, Codex or Grok: *"Install Huddle from github.com/Dave-56/huddle and get it working."* It runs one command and tells you the few clicks only you can do.

Or run the command yourself in Terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/Dave-56/huddle/main/install.sh | sh
```

- It asks nothing, takes a few minutes, and is safe to run again (that is also how you update).
- It puts Huddle in `~/Huddle/app`, connects Claude Code (and Codex and Grok if you have them), builds the menu-bar app and starts it.
- It ends with a check that says what works and what is left for you. Run the check again any time: `node ~/Huddle/app/pipe/doctor.js`.
- **Sessions that were already open need a restart to see Huddle.**

Every step by hand: the README's Install section.

## 2. First launch

- A welcome window opens and walks you through set-up in six short screens: the sessions Huddle found, your browser chats, and the permissions for talking. You can skip any screen; "Set up: …" at the bottom of Huddle's list brings it back.
- A small mark with five bars appears in the menu bar. There is no Dock icon: click the mark to see your sessions.

## 3. Permissions macOS will ask for

Each is asked once. If something "does nothing", check here first. Where macOS names the app, it says **Electron** (what Huddle runs on) for this kind of install.

| macOS asks | When | Why | If you missed it |
| --- | --- | --- | --- |
| **Input Monitoring** for **Huddle Keys** ("would like to receive keystrokes") | When you allow it on the welcome screens | To notice you holding ⌥ Option. It only watches the modifier keys and never records what you type | System Settings → Privacy & Security → Input Monitoring → turn on **Huddle Keys**, then quit and reopen Huddle |
| **Microphone** for **Huddle Listen** | When you allow it on the welcome screens, or the first time you talk | To hear you | Privacy & Security → Microphone |
| **Speech Recognition** for **Huddle Listen** | Same | Turns your words into text, on this Mac | Privacy & Security → Speech Recognition |
| **"Electron wants to control Google Chrome / Comet / Terminal"** | When you connect your chats on the welcome screens; when you open a session from the list | To list and message ChatGPT, Claude.ai and Grok chats open in your browser, and to open a session in Terminal | Privacy & Security → Automation → Electron |
| **Notifications** | First launch | Tells you when a session has answered | System Settings → Notifications |

Optional, only for browser chats: in Chrome, View → Developer → **Allow JavaScript from Apple Events**.

## 4. Voice

Huddle hears you and speaks through Google's Gemini Live. It works as soon as you open it: no key, no sign-up, 20 minutes of voice a month free. The audio of what you say goes straight from your Mac to Google.

When the month's voice is used up, Huddle stops and says so. Click the Huddle icon: the list then shows **Upgrade** (120 minutes a month) and **Use the key I copied**.

**Your own Gemini key (no limit from Huddle; you pay Google):** make a key at https://aistudio.google.com/apikey, copy it, click the Huddle icon → the Voice line → **Use the key I copied**. It goes only into your Mac's Keychain. No Terminal.

## Where things are

- The code is in `~/Huddle/app`; your messages are in `~/Huddle`. Both stay on your Mac.
- Quit: right-click the mark in the menu bar, then **Quit Huddle**. Start it again: `cd ~/Huddle/app/menubar && npm start`, or run the install command again.
- Update: run the install command again.
- Uninstall: quit Huddle, run `claude mcp remove --scope user huddle` (and `codex mcp remove huddle` / `grok mcp remove huddle` if you use them), remove the `copy-note.sh` entry from `hooks` in `~/.claude/settings.json`, delete `~/Huddle/app`, and delete `~/Huddle` if you don't want your message history.

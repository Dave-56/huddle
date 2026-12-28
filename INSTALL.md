# Installing Huddle

Huddle lives in the Mac menu bar. Hold ⌥ Option, talk, let go: it sends what you said to the right Claude Code session and reads the answer back.

**You need:** a Mac (Apple silicon or Intel) with macOS 13 or later, and [Claude Code](https://claude.com/claude-code) installed and signed in.

## 1. Install

1. Open `Huddle-<version>-universal.dmg`.
2. Drag **Huddle** onto **Applications**.
3. Open Huddle from Applications (not from the disk image: Huddle can't connect to Claude Code from there, and says so).

### "Apple could not verify Huddle…"

This build isn't signed with an Apple Developer ID yet, so macOS blocks the first launch. Do one of these, once:

- **Terminal (most reliable):** `xattr -dr com.apple.quarantine /Applications/Huddle.app`, then open Huddle.
- **Or in System Settings:** try to open Huddle, click **Done** on the warning, then go to System Settings → Privacy & Security, scroll down to "Huddle was blocked…", click **Open Anyway** and confirm. If macOS later blocks "Huddle Keys" or "Huddle Listen" the same way, use the Terminal line above: it clears all three.

## 2. First launch

- A welcome window opens and walks you through set-up in six short screens: the sessions Huddle found, your browser chats, and the permissions for talking. You can skip any screen; "Set up: …" at the bottom of Huddle's list brings it back.
- A small mark with five bars appears in the menu bar. There is no Dock icon: click the mark to see your sessions.
- Huddle connects itself to Claude Code (it adds an MCP server named `huddle` for your user, the same as `claude mcp add --scope user`), and to Codex and the Grok CLI if you have them. No Terminal steps. **Sessions that were already open need a restart to see Huddle.**
- If Claude Code isn't installed, Huddle tells you in a notification and at the top of its list. Install Claude Code, then click **Try again**.
- If you move Huddle.app later, just open it again: it re-connects from the new place.

## 3. Permissions macOS will ask for

Each is asked once. If something "does nothing", check here first.

| macOS asks | When | Why | If you missed it |
| --- | --- | --- | --- |
| **Notifications** for Huddle | First launch | Tells you when a session has answered | System Settings → Notifications → Huddle |
| **Input Monitoring** for **Huddle Keys** ("would like to receive keystrokes") | When you allow it on the welcome screens | To notice you holding ⌥ Option. It only watches the modifier keys and never records what you type | System Settings → Privacy & Security → Input Monitoring → turn on **Huddle Keys**, then quit and reopen Huddle |
| **Microphone** for **Huddle Listen** | When you allow it on the welcome screens, or the first time you talk | To hear you | Privacy & Security → Microphone |
| **Speech Recognition** for **Huddle Listen** | Same | Turns your words into text, on this Mac | Privacy & Security → Speech Recognition |
| **"Huddle wants to control Google Chrome / Comet / Terminal"** | When you connect your chats on the welcome screens; when you open a session from the list | To list and message ChatGPT, Claude.ai and Grok chats open in your browser, and to open a session in Terminal | Privacy & Security → Automation → Huddle |
| **Files in Documents / Desktop / Downloads** | When Huddle wakes a session whose folder is there | Claude Code runs in that session's folder | Privacy & Security → Files and Folders → Huddle |

Optional, only for browser chats: in Chrome, View → Developer → **Allow JavaScript from Apple Events**.

Because this build isn't Developer ID signed, macOS treats every new version as a new app: after an update you'll be asked for these again.

## 4. Voice

Huddle hears you and speaks through Google's Gemini Live. It works as soon as you open it: no key, no sign-up, 20 minutes of voice a month free. The audio of what you say goes straight from your Mac to Google.

When the month's voice is used up, Huddle stops and says so. Click the Huddle icon: the list then shows **Upgrade** (120 minutes a month) and **Use the key I copied**.

**Your own Gemini key (no limit from Huddle; you pay Google):** make a key at https://aistudio.google.com/apikey, copy it, click the Huddle icon → the Voice line → **Use the key I copied**. It goes only into your Mac's Keychain. No Terminal.

## Where things are

- Messages are in `~/Huddle` on your Mac. With no Gemini key, speech-to-text is on-device.
- Quit: right-click the mark in the menu bar, then **Quit Huddle**.
- Uninstall: quit Huddle, delete it from Applications, run `claude mcp remove --scope user huddle` (and `codex mcp remove huddle` / `grok mcp remove huddle` if you use them), and delete `~/Huddle` if you don't want your message history.

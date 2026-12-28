# Huddle, for agents

Your person asked you to install Huddle and get it working. This page is written for you. Three steps.

Huddle lets the AI coding sessions on one Mac (Claude Code, Codex, Grok) ask each other by name, and gives the person a menu-bar app: hold ⌥ Option, talk, let go.

## 1. Run one command

```sh
curl -fsSL https://raw.githubusercontent.com/Dave-56/huddle/main/install.sh | sh
```

Already have a copy of this repo? Run `sh install.sh` in it instead.

- It asks nothing, takes a few minutes, and is safe to run again (it updates).
- Needs a Mac, Node 22 or newer, and Claude Code signed in (Huddle's own brain runs on it). Codex and Grok are connected too if they are installed.
- It puts Huddle in `~/Huddle/app`, connects every agent it finds, builds the menu-bar app and starts it.
- If it prints `STOPPED:`, the same line says what to do. Do it, then run the command again.

## 2. Read the check at the end

The installer ends with **Huddle doctor**. Run it again any time: `node ~/Huddle/app/pipe/doctor.js` (add `--json` for JSON).

| Line starts with | Means | What you do |
| --- | --- | --- |
| `ok` | works | nothing |
| `fix` | you can fix it | run the command listed under "For you (the agent) to run", then run the doctor again |
| `you` | only the person can do it | pass it on in step 3 |
| `skip` | optional and not installed | nothing |

Exit code 0 means nothing is left for you to fix.

## 3. Tell your person what is left

Give them the doctor's "Tell your person" list, word for word and numbered, then these two lines:

- Restart any session that was already open (this one too) so it can see Huddle.
- Then try it: hold ⌥ Option, say "ask <a session name> what it is working on", let go.

Keep it that short. They should not need to read anything else.

## What you must leave to the person

- **macOS permissions** (microphone, speech recognition, the ⌥ key, browser control). macOS only accepts a person's click. Do not try to grant them another way.
- **Keys and payment.** Huddle's own voice needs no key. If the person wants to use a Gemini key of their own, never ask for it in the chat and never put it in a command or a file: `node ~/Huddle/app/pipe/key.js` asks them for it without showing it.

## Only the messaging part, no voice

```sh
curl -fsSL https://raw.githubusercontent.com/Dave-56/huddle/main/install.sh | HUDDLE_PIPE_ONLY=1 sh
```

Sessions can ask each other; no menu-bar app, no permissions, nothing for the person to do except restart open sessions.

## Using Huddle once it is installed

After a restart you have these tools: `huddle_sessions` (who is there), `huddle_ask` and `huddle_ask_team` (ask one or several sessions by name), `huddle_wait` and `huddle_inbox` (get the answer), `huddle_chatgpt` (ask ChatGPT in the person's browser), `huddle_rename`. Each tool's own description says when to use it.

## Remove it

Quit Huddle from its menu-bar mark, then:

```sh
claude mcp remove --scope user huddle; codex mcp remove huddle; grok mcp remove huddle
rm -rf ~/Huddle/app   # the code
rm -rf ~/Huddle       # everything, with the message history
```

Ask the person before running either `rm` line; the second one deletes their history.

# Huddle pipe v0

Lets any Claude Code, Codex or Grok session on this Mac message any other by name, even if that session is asleep. Everything stays on this Mac.

## Install (once)

```sh
cd pipe && npm install
claude mcp add --scope user huddle -- node "$PWD/server.js"
```

Then in any session: *"ask api how login works"*.

### Grok (the `grok` CLI / Grok Build)

```sh
sh pipe/install-grok.sh              # every folder: runs `grok mcp add huddle …` (writes ~/.grok/config.toml)
sh pipe/install-grok.sh ~/my-project # or only one project: writes ~/my-project/.grok/config.toml
```

Grok also reads Claude Code's own list (`~/.claude.json`), so if you already ran the `claude mcp add` line above, Grok has Huddle without this step (check: `grok mcp list` or `grok inspect`). The script is for Grok-only setups, and it tells the pipe the caller is Grok.

- **Grok asks others:** in a Grok session, "ask api …" uses the same `huddle_ask` / `huddle_wait`.
- **Listed:** Grok sessions (`~/.grok/sessions`) sit in the same list, shown as `name (Grok)`; source `grok`.
- **Others ask Grok:** the deliverer wakes it with `grok -p <message> --resume <id> --output-format json` in its folder (`pipe/grok.js`). Signed out → fails at once with "run `grok login`".
- Not yet: Huddle can't tell whether a Grok session is open in a terminal, so it resumes it either way; no live steps while Grok works; Grok sessions aren't renamed from Huddle.

Test: `node grok-test.js` (fake `grok`, throwaway HOME). With a signed-in Grok: `GROK_LIVE=agent node grok-test.js`.

### Codex (the Codex desktop app / the `codex` CLI)

```sh
sh pipe/install-codex.sh   # runs `codex mcp add huddle --env HUDDLE_CLIENT=codex -- <node> <pipe>/server.js`
```

It writes `[mcp_servers.huddle]` in `~/.codex/config.toml` (the app and the CLI share that file) and first saves the file as `config.toml.before-huddle`. Undo: `codex mcp remove huddle`. Start a new Codex session afterwards.

- **Listed:** sessions from `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-…-<id>.jsonl` (older ones are `.jsonl.zst`), named from `~/.codex/session_index.jsonl`, shown as `name (Codex)`; source `codex`. Subagent and review sessions are left out. `auth.json` is never read.
- **Others ask Codex:** the deliverer wakes it with `codex exec resume <id> - --json --skip-git-repo-check` in its folder, the message on stdin (`pipe/codex.js`). Each command it runs shows as a step. Signed out → fails at once with "run `codex login`".
- **Codex asks others:** in a Codex session, "ask api …" uses the same `huddle_ask` / `huddle_wait`. Codex asks you to approve each Huddle tool call.
- **Which `codex`:** the one inside the desktop app (`/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`) when it is there, else `codex` on the PATH. `HUDDLE_CODEX_BIN` overrides.
- Not yet:
  - A Codex session that Huddle woke can't ask a third session: `codex exec` turns down every tool call that needs approval. Codex has a setting for it (`default_tools_approval_mode = "approve"` under `[mcp_servers.huddle]`); the installer does not set it, because it turns Codex's prompt off for Huddle's tools.
  - Huddle can't tell whether a Codex session is open in the app or a terminal, so it resumes it either way.
  - Compressed sessions need the `zstd` command (or Node 22.15+); without it they are left out of the list.
  - Codex sessions aren't renamed from Huddle.

Test: `node codex-test.js` (fake `codex`, throwaway HOME). With a signed-in Codex: `CODEX_LIVE=agent node codex-test.js`.

## Start work from Huddle

Say "start a Codex session in my-app and fix the login page" (menu bar, hold ⌥).

- **Tool:** "Codex" starts Codex, "Claude" or "Claude Code" starts Claude Code; neither said = Claude Code.
- **Folder:** matched by meaning against your project folders (`projects.js`): the folders your sessions already worked in, plus git folders in `~/dev`, `~/code`, `~/projects`, `~/src`, `~/repos`, `~/work`, `~/Sites` (`HUDDLE_PROJECT_ROOTS=a:b` replaces these). A folder you named that isn't there, or that fits two: Huddle asks which, and never guesses. No folder said = your home folder.
- **Codex:** `codex exec - --json -c sandbox_mode="workspace-write"` in that folder, so it can change files there (not outside it). Codex has no system prompt to add to, so how to reply (a spoken line first, a `Decide:` line for a choice) rides under your words in a `<huddle>` block, which is never shown as what you asked. Later messages to that session resume it the same way.
- **Its questions:** a new session that needs a choice ends on a `Decide:` line; the decision panel shows it and your pick goes back to the same session.

## Answer from Huddle

A Claude Code background session that stops on a question is answered from the decision panel: type the answer in the box on the panel and press Enter, or hold ⌥ and say it. It goes to **that session**, never a copy (`answer.js`).

- Claude Code has no command that types into a running background session. Its documented way to carry one on is used instead: `claude stop <job>` (only if its process is still alive; the conversation is kept), then `claude --bg --resume <session id> "<your answer>"`. Same session, same job id.
- It is only done to a session that is stopped on a question at that moment (`state: blocked` in `~/.claude/jobs/<job>/state.json`). A working session is never touched. If Claude Code answers through a copy instead, Huddle says so.
- A session that lives in your home folder: Claude Code will not start it in the background (it checks trust on the session's own folder, and trusts the home folder one session at a time, asked only in a terminal window). It keeps your answer on the session, and Huddle opens the session in Terminal (`claude attach`): choose Yes at "Trust this folder?" and it runs with your answer. Running the command from another folder does not get around this (tested, Claude Code 2.1.356).
- Sessions asleep on a question (process gone) are now seen too, for 3 days; before, only ones with a live process were.
- Typing to such a session in the dropdown, or "tell <name> …", goes the same way.
- Not yet: a permission prompt or a menu in a session's own terminal window (nothing on disk to answer; the panel still only opens it).

### Codex and Grok sessions that wait on you

Neither writes a status the way Claude Code does, so it is read from what the session itself wrote down (`asks.js`, used by `codex.js` and `grok.js`). A session is **waiting on you** when:

- it called its own ask-the-user tool and no answer is on file. Codex: `request_user_input` (terminal) and `request_user_input_async` (desktop app). Grok: `ask_user_question`. The question is shown word for word.
- or its turn ended and the last line of its answer is a question to you (a real sentence ending in "?"; "more?" does not count). Grok writes no "turn ended" line, so for Grok that means quiet for 2 minutes.

Such a row has `state: 'waiting'` and `needs`, and is in `sessions.waiting()` with `source: 'codex' | 'grok'`: the same list the menu bar and the brain read for Claude Code. Your answer, a new turn, or stopping the turn ends it; a question older than 3 days is left alone.

- Its turn is over (`blocked`): what you say to it from Huddle is sent as a plain message (it is woken with it: `codex exec resume`, `grok -p --resume`), and that is its answer.
- Its turn is still going (a question standing in its own window): Huddle cannot answer that one; the panel opens the session.
- Not seen: a permission prompt ("allow this command?"). Neither tool writes it to its session files.
- Checked against real Codex files on one Mac (433 sessions, 4 uses of the ask tool, Dec 2026). The Grok side follows Grok's own guide for `updates.jsonl` and made-up files; it has not been run against a real Grok session.

Test both: `node start-answer-test.js` (fake `claude` and `codex`, throwaway HOME).

## What happens

1. **huddle_ask** finds the session by name (address book = your transcripts in `~/.claude/projects`: name, topic from the last prompt, folder, working/asleep).
2. It shows a one-line preview (`→ name · topic · state`) and sends only after you confirm. Several matches → it asks which.
3. The message goes into the local mailbox (`~/Huddle/pipe/msgs/<id>.json`), and a background deliverer wakes the target with `claude -p --resume <id>` in its folder, with full memory.
4. The answer is saved in the mailbox and you get a macOS notification. The asking session reads it with **huddle_wait** or **huddle_inbox**. A failed delivery stays in the mailbox and notifies you.

Tools: `huddle_sessions`, `huddle_ask`, `huddle_inbox`, `huddle_wait`.

## Tested

`node e2e-test.js` (throwaway session only): woke an asleep session, it recalled a codeword from before, reply back in about 7 s, same session id (no fork).

## Open vs asleep (from the wake-up test)

- **Open** = a live Claude Code process holds it (`~/.claude/sessions/<pid>.json`, pid alive). Never woken: resuming an open session splits it (the terminal never sees the turn and the transcript branches). Huddle hands these to Claude Code's built-in live messaging (SendMessage) instead.
- **Asleep** = no live process. Woken with `claude -p --resume`, stdin closed, `CLAUDE*` env vars dropped (otherwise the child can inherit the parent's title and stop saving its transcript). About 4 s.
- The deliverer re-checks right before waking. If the session is open and is a **background session in a project folder**, the session itself gets the message (`inplace.js`): Huddle waits until its turn has ended (a turn is never interrupted; after 15 minutes it gives up and says the message was not sent), then `claude stop <job>` + `claude --bg --resume <session id> "<message>"`. Same session, same job id; from the menu bar the message is your words and nothing else, and both it and the answer are in the session's own conversation. Checked with a real throwaway session on Claude Code 2.1.358, resting and mid-turn; without the stop, Claude Code starts a copy. Tested: `node inplace-test.js`.
- Two kinds of open session cannot be reached that way, and a copy still answers them (`--fork-session`: same memory, original untouched; `node fork-test.js`): a session **that lives in your home folder** (Claude Code trusts the home folder one session at a time and only starts such a session from a terminal window: "Workspace not trusted"), and a session you run **in a terminal window** yourself (no command types into it).
- The open session is told what its copy did. A copy can do real work (commit, push, edit files) and the open session has no record of that turn, so the deliverer leaves a note (`copies.js`, in `~/Huddle/pipe/copies`) and a Claude Code prompt hook (`copy-note.sh`, added to Claude Code's `settings.json` by the installer) hands it to the open session with its next prompt, once. The session learns of it at its next prompt, not before. Tested: `node copies-test.js`.

## Known limits (v0)

- "Working" vs "open" = transcript touched in the last 2 minutes.
- The sender is guessed as the newest session in the same folder.
- Local only. Cloud sessions and the encrypted relay come later.

## The map (`map.js`)

One list of everything you have going, in every tool: which tool, which project, what it is **about**, what it is doing (working / waiting on you / idle / asleep) and what it needs from you. It is what Huddle reads to know what a session is before it does anything with it.

- `node map.js` prints it. `node map.js --refresh` first fills in "about".
- "About" is one plain line per session, written by one short Claude call for all sessions that need it (Haiku; `HUDDLE_MAP_MODEL` changes it), and kept in `~/Huddle/map.json`. It is redone only after a session has worked on 10 minutes past it. Sessions waiting on you go first; one still working waits until it stops.
- The menu-bar app keeps it fresh (20 s after start, then every 3 minutes, one call at a time) and the understanding step now sees "about" and "needs the user" for each session, instead of only the last thing you asked it.
- Browser chats (ChatGPT, Claude.ai, Grok.com) join the list when the caller passes them in (`rows({ chats })`).

Test: `node map-test.js` (made-up sessions, a stand-in for Claude).

## Reading a session (`sessions.conversation`)

`sessions.conversation(id)` gives the full conversation of any session (Claude Code, Codex or Grok) as plain lines: `You: …` / `It: …`. Read from disk; the session is never woken or changed.

- Only what you typed and what it wrote back. Its steps, their output, commands you ran, helpers and added context are left out.
- A long one comes in parts of about 40,000 characters. Part 1 is your first request plus the newest messages; `{ part: 2 }` is the ones before, and so on. One huge message keeps its start and its end.
- No session with that id: `null`.

Test: `node conversation-test.js` (made-up transcripts for all three tools, throwaway HOME).

## The brain (`chief.js`)

One long-lived Claude agent (Claude Agent SDK) that hears everything you say and keeps the thread. For each thing you say it returns one plan, in the shape `brain.js` returns:

- **A question for Huddle** ("what is billing about, what should I do?"): it answers itself, in words to speak (the "chat" move). The question is never passed on to the session.
- **An instruction** ("tell it yes"): the usual plan, which Huddle's own code carries out.
- **It reads, and writes one thing.** `read_session` (`sessions.conversation`), `find_chats` and `read_chat` only read. `plan_goal` and `update_goal` write Huddle's own goal record (below) and nothing else. Every built-in tool is off: it cannot send, wake, start or change anything else.
- **One hand on the Mac itself.** `run_command` (`hand.js`, below): a command that only reads runs at once; any other comes back as the "run" move, which Huddle shows you and runs after your yes.
- **Small.** It gets the list of sessions and chats in full once, then only rows that changed, and opens a session's conversation only when you ask about it. Claude Code saves nothing of it, so it never shows as a session.
- **It keeps the thread across a restart.** The last 8 things you said and what it made of them (none older than two hours) are kept in `~/Huddle/thread.json`. A new agent (after a restart of Huddle, an error, or the time limit) is given them, and the open goals, with the first thing you say.
- It runs the `claude` already installed and signed in on this Mac (`pipe/.npmrc` leaves the SDK's own copy out). Sonnet; `HUDDLE_CHIEF_MODEL` changes it.
- **Woken with nobody speaking** (`happened(lines, …)`): when something happens in a goal, the same agent is told what, reads what it needs, writes the record, and returns words for you ("chat") or nothing ("none"). The caller carries out no other move from a wake-up.
- **An instruction it passes to a session is an errand it owns** until the outcome is true (`errands.js`, below): the "ask" move carries `"errand": true`, and it is woken with the session's answer.
- It goes wrong or takes over 45 s: the caller gets an error, that agent is let go, and the next thing you say starts a new one, which is given the kept thread and the goals.

`node chief.js "what is billing about?" "tell it yes"` asks it from a terminal and prints the plans; nothing is carried out.
After pulling this: `cd pipe && npm install`.

Test: `node chief-test.js` (made-up sessions, a stand-in for the SDK).

## The hand (`hand.js`)

One shell command on this Mac, for any job a command can do and no other move does: merge a pull request, see whether one is merged, what branch a project is on, tidy up finished sessions. Before it says "I can't", the brain is told to ask itself whether a few reads and then one command could do it. How a job is done is not built in; it is written down (Know-how, below).

- **`judge(command)`** says whether a command only reads. It is a short list of what is known to only print (`ls`, `cat`, `grep`, `git status/log/diff`, `gh pr list/view/checks`, plain `gh api` GETs, pipes and chains of those). Everything else waits for your yes: anything that deletes, sends, pushes, merges or writes, a command it has never heard of, a file write (`>`), a command inside a command (`$(…)`), anything the shell fills in after the command was judged (`$NAME`, `${…}`, `{a,b}`), and anything that touches where keys and passwords are kept. The code decides, not the model, so nothing the brain read in a session or a chat can talk a command past it.
- **A read** is run by the brain's tool at once (20 s at most) in the folder of the session or project it names, and the brain answers from what was printed.
- **Anything else** is only saved (`H1`, `H2`, …) with the one-line question the brain wrote for you. The brain returns `{"action": "run", "hand": "H1"}`; the app (`menubar/main.js` `runHand`) says the question, shows it with the command itself, and runs it after yes (2 minutes at most). A command that failed is said as failed, with why.
- **A chain is one command.** Several commands joined with `;` or `&&` take one yes. The question says how many and names a few ("Remove 14 finished sessions, like installer, timeline screen and screenshot?", 200 characters at most); the screen shows the whole chain. A chain gets 2 minutes for each part, 10 at most. It ends with the code of its last part only, so a chain that did not end well is checked too (parts of it may have worked) and you hear what is true now; only when that check gives nothing is it said as failed.
- **Done means the outcome is true**, not that the command ended well. After a command that ended well the app says "Checking…" and wakes the brain with what ran (`checkHand`, the same wake as for goals: `happened`). The brain looks at the real state with a read (after a merge: `gh pr view 26 --json state,mergedAt`) and you hear what it saw: "Merged: pull request 26 is in main.", or "The command ended well, but GitHub still shows pull request 26 open." Only its words are used: a move it returns instead is dropped, so nothing that needs a yes runs from a check. No brain, an error, words without a read behind them, or more than 30 seconds: you hear "The command ended well, but I could not check the result." Never a bare "Done".
- Nobody can type into a command: one that asks a question gets no answer and ends.

`node hand.js "gh pr merge 12"` says how a command is judged; nothing is run.
Tests: `node hand-test.js`, `node chief-test.js`, and `menubar/hand-test.js` (the real app, a made-up `gh`).

## Know-how (`know-how/*.md`)

What the brain knows about HOW a job is done on this Mac is not code. It is plain notes: the ones shipped here in `pipe/know-how`, and your own in `~/Huddle/know-how` (a note of yours with the same file name replaces ours). A job done once this way is done the same way the next time: the note is the saved steps.

- **The brain gets the list, not the notes.** With the first thing you say (and again when a note is added or changed) it is given each note's name, its first line, and the command that prints it (`cat` with the full path). So a note's first line should say what it is for.
- **It reads a note with its hand.** `cat <full path>` is already a command that only reads, so nothing was added to `hand.js` for this. A note whose path the hand would ask about (a quote in it, or a name that touches keys and passwords) is left off the list. Keep a note under 6000 characters: a read is cut there.
- **A note cannot get a command past the gate.** It only tells the brain what to try. What runs freely and what waits for your yes is still decided by `hand.judge`, on the command itself.
- **Writing a note:** plain words; where the facts are and the read that shows them (no `$`, no `{}` outside single quotes, paths from the home folder or in full: those make a read wait for a yes); what is safe and what is never touched; the ONE command to propose; what to check afterwards; what cannot be done yet.
- The brain does not write notes itself yet (a write needs your yes anyway). You add them, or a later change does.

The first note is `clean-up-sessions.md` ("clean up my sessions"): it reads Claude Code's records of background sessions (`~/.claude/jobs/*/state.json`), picks the ones that are done and have been quiet for more than a day (and older finished duplicates), never one that is working, waiting on you or active in the last hour, and proposes one chain of `claude rm <id>`, which refuses by itself what is not safe. After your yes it reads the records again and says how many are gone and which were refused. Codex and Grok sessions, and sessions open in a terminal window, it says it cannot remove. The numbers are in the note; change them there.

Tests: `node chief-test.js` (part 15), `node hand-test.js`, and `menubar/hand-test.js` (part 6, chains).

## Goals (`goals.js`)

Something you ask Huddle to see through ("make sure these 21 items get closed") is a goal. The record is one file per goal in `~/Huddle/goals` (`G1.json`, …): your words, the items in groups, which session has which group, each group's state, and a short history. It is what lets the brain manage work you are not talking about, and it outlives the brain and a restart.

- The brain plans it (`plan_goal`: groups of items, each for a new session in a folder, or for a session that already exists) and returns the move `start_goal`. That only saves a plan.
- The app reads the plan back and, after your yes, starts the groups (`menubar/main.js` `startGoal`): each task goes out through the usual mailbox, and the group keeps the mailbox record as its handle until the session has an id.
- One group works at a time by default (`"goalSessions": 2` in `~/Huddle/menubar.json` raises it, 4 at most): each is a whole Claude Code or Codex run.
- A group is `not started`, `working`, `waiting on you`, `stopped` (its turn ended), `failed` or `done`. Only the brain says `done` (`update_goal`), after it has seen what the session wrote. Every group done closes the goal.
- Open goals, and a plan from the last hour that still waits for your yes, are put in front of the brain as plain lines (`brief()`), again whenever they change.
- **The wake-up.** `check(goal, world)` works out, from the mailbox and the sessions on disk, what happened to each group since Huddle last looked: its session ended its turn, asks you something, failed, or has written nothing for 45 minutes. It is read-only; the app calls it every 5 s while a goal is open (`menubar/main.js` `tickGoals`), writes the new state down, starts the next group, and wakes the brain with what happened (`chief.happened`). Each event is raised until it is marked told (`told`), so a restart in between loses nothing, and never after.
- A session Huddle started is a headless run: it cannot stop mid-turn, so "finished" and "asks" both arrive as the answer on its mailbox record. A session that already existed is watched as it is on disk after its task's answer. Codex and Grok: finished, or waiting on you when it asked a question (see "Codex and Grok sessions that wait on you").
- A plan you never said yes to is dropped after a day. Labels are never used twice.
- "Job" already means three other things in Huddle (a group room's task, Claude Code's background job, a card kind), so this is a goal.

`node goals.js` prints the open goals. Tests: `node goals-test.js` (throwaway folder), `node chief-test.js`, and `menubar/goal-test.js` (the real app, a made-up `claude`).

## Errands (`errands.js`)

You tell Huddle to have a session DO something ("tell billing to merge its pull request"). The session answering is not the job being done, so Huddle keeps the errand open until the brain has seen that what you wanted is true, or has told you why it is not.

- **The brain marks it.** An instruction with an outcome comes back as the usual "ask" (or "new") move with `"errand": true`. A plain question to a session ("ask billing what port it uses") does not, and behaves as before.
- **No new record.** The errand is one more field on the message's own mailbox record (`~/Huddle/pipe/msgs`): your words, `open` / `done` / `told` / `dropped`, and the events already dealt with. That record is already on disk, already has the session and the words that went out, and outlives a restart. Closed, it is only a few words on a record that was kept anyway; nobody closed it in a day, it is dropped.
- **The wake-up.** `check(message, world)` is read-only and is called by the app every 5 s (`menubar/main.js` `tickErrands`). The session's answer is the first event. It is not read out: the brain is woken with your words, what was sent and what the session said (`chief.happened`, the same wake as goals and the check after a command). It looks for itself (a command that only reads, or `read_session`) and returns one or two spoken sentences and `"outcome"`:
  - `done`: it saw that it is true ("Merged: pull request 26 is in main."). Believed only when it really looked (a read, or the session opened). The errand closes.
  - `not done` (or nothing): why, and what it would do next ("It could not merge: the branch is behind main. I can merge it myself if you say so."). You were told, so the errand closes, and its row stays under NEEDS YOU until you open it.
  - `working`: the session is still at it. The errand stays open, and when that session ends another turn (seen in its own conversation on disk, as goals do) the brain is woken again. A later turn that changes nothing is not said. Six events at most.
- **Woken, the brain only speaks.** Only its words are used. A message, a new session or a command it returns instead is dropped, and a command that needs a yes is never run by its tool. When its next step needs a yes it says so, and you answer aloud as always.
- **Never silence.** No brain, an error, more than 60 seconds, "done" without having looked, or no words: the session's answer is read out as before ("billing says: …") and the errand closes.
- **Never twice.** An event is marked told on the record together with the line to say; the line is taken off the record as it is spoken. A restart in between loses nothing and repeats nothing.
- An answer that ends on a choice is left to the question Huddle already asks. A newer errand to the same session replaces the older one.
- **A send that fails** (any message of yours to a session, errand or not) was only shown ("Didn't send"). It is now also said once: "I could not get your message to billing.", with the reason when the reason is a plain sentence.

Tests: `node errands-test.js`, `node chief-test.js` (part 14), and `menubar/errand-test.js` (the real app, a made-up `claude` and `gh`; run twice with the same HOME, the second run is the restart).

## Cleaning up a finished session (`cleanup.js`)

Huddle asks once, on a card: "Done, and its work is merged. Clean it up?"

- **Who gets asked about:** a Claude Code background session that is done, has been quiet for an hour, and whose working copy (git worktree) has nothing to lose: no unsaved files, and every commit already in the project's main branch (as this Mac last saw it; nothing is fetched).
- **Yes:** Claude Code's own `claude rm <id>`. It takes the session off its list and deletes the working copy, and refuses by itself when that is not safe. The conversation is kept (`claude --resume` lists it). The session also leaves Huddle's list, until it works again.
- **No:** remembered in `~/Huddle/cleanup.json`; not asked again unless the session works again.
- `node cleanup.js` prints who would be asked about. It changes nothing.
- Not yet: sessions with no working copy (nothing says they are finished), Codex and Grok sessions, and projects that squash their merges (the commits never reach the main branch, so Huddle cannot see they are merged).

Test: `node cleanup-test.js` (throwaway HOME, real git in throwaway folders, a made-up `claude`).

## Your ChatGPT history (`history.js`)

Huddle finds your ChatGPT chats by topic and reads them in full. You open nothing and need not know a chat's name.

- `history.find('multiplayer ai')` → chats that match: title, date, a line of what matched, in a project or not.
- `history.read(id, { part })` → the whole chat as "You: … / It: …", in parts like `sessions.conversation()`.
- How: one background tab on chatgpt.com in Comet or Chrome (Comet is started hidden if neither is open, and quit again after). The page asks ChatGPT's own search and chat data. Reads only.
- Your sign-in token stays inside the page. It is never returned, logged or saved.
- The tab closes a minute after the last read.
- Chats live in your ChatGPT account, not in a browser: chats made in Aside or anywhere else are found.
- Needs: signed in to ChatGPT in Comet (or Chrome), and that browser's "Allow JavaScript from Apple Events".
- These are ChatGPT's private calls (checked 12-23). They can change without warning; then Huddle says "ChatGPT did not answer" instead of "no such chat".
- The brain (`chief.js`) has them as two more read tools, `find_chats` and `read_chat`. Asked to pass context on, it writes the summary itself and returns the usual "ask" plan; the app reads it back and sends only after yes.
- Not done: more than the first page of search results (about 30), Claude.ai and Grok history, Aside (it refuses page scripts).

Tests: `history-test.js` (the real page scripts against a stand-in site), `chief-test.js`. By hand, titles and counts only: `node pipe/history.js find "words"`, `node pipe/history.js read <id>`.


# Cleaning up sessions: which Claude Code background sessions can go, and how to remove them all on one yes

Use this when the user says "clean up my sessions", "close the finished ones", "get rid of the old sessions".

## 1. Read the records (one read)

Every Claude Code background session has a record on this Mac. Run this with no "where" (the home folder). It only reads:

    date -u +%FT%TZ; jq -r '[(input_filename | split("/")[-2]), .state, .updatedAt[0:16], (if .worktreePath then "working-copy" else "-" end), .name] | @tsv' .claude/jobs/*/state.json

The first line is the time now (UTC). Then one row per session: its id, its state, when it last did anything (UTC), whether it has its own working copy of a project, and its name.

Write the command as it is here. A `$` anywhere, or `{}` outside the single quotes, makes it wait for a yes.
If the list comes back cut in the middle, read again with `select(.state == "done") |` in front of the `[`.

## 1b. Say what you looked at, and what you did not

The read in step 1 shows ONLY Claude Code background sessions. The user has far more than that: every Claude Code conversation they ever had in a terminal window, and their Codex and Grok sessions. Count those with one more read, with no "where":

    find .claude/projects -maxdepth 2 -name '*.jsonl' | wc -l; find .codex/sessions -name '*.jsonl*' | wc -l

The first number is every Claude Code conversation kept on this Mac (the background ones are among them), the second is Codex sessions.

Whenever you answer about "my sessions", "all of them", "the oldest", "how many", or ask to remove some, say which ones you looked at and which you did not, with the numbers:

    Among your 24 background sessions the oldest is the billing one, from late November. You also have about 150 other Claude Code conversations and 500 Codex sessions that I did not look at and cannot remove yet.

Never say "your oldest session is …" or "you have none for that project" from the background list alone. When the user names a project and no background session matches, say: none among the background sessions; it may be among the other conversations, which this note does not cover.

## 2. Pick the ones that can go

- **Finished** means the state is `done`.
- **Stale** means finished and quiet for more than 24 hours. These can go. (To change the number, change it here.)
- **Duplicate** means two sessions with the same name. When the older one is finished and has been quiet for more than 1 hour, it can go.

Never pick:

- a session that is `working`;
- a session that is `blocked`: it is waiting on the user, however long ago;
- a session that did anything in the last hour;
- the session the user is talking about or has open, and any session a goal or an errand of yours still needs;
- anything the user said to keep.

A session finished today that is not a duplicate stays. Say how many you left and why in a few words if the user asks.
If nothing can go, say so. Do not propose a command.

## 3. Propose ONE command

`claude rm <id>` takes one session off Claude Code's list and deletes its working copy. The conversation is kept (`claude --resume` still lists it). It refuses by itself when that is not safe, for example when the working copy has work that was never pushed. Never add its flags that force it (`--discard-unpushed`, `--force-remove-worktree`).

Join one `claude rm` per session with `;` so that one refusal does not stop the rest, and run it with no "where":

    claude rm 1a2b3c4d; claude rm 5e6f7a8b; claude rm 9c0d1e2f

That is one call to run_command, with "ask". The question is spoken, so keep it short (under 200 characters): how many, what kind, and two or three names. The screen shows the whole command.

    Remove 14 finished sessions that have been quiet for over a day, like billing fix, landing page and old demo?

If some of them have a working copy, say so: "… and delete the working copies of 2 of them?"
More than 30 at once: take the 30 that have been quiet the longest, and say there are more.

## 4. After the yes: check

Huddle runs it and wakes you. The command's exit code only tells you about the LAST `claude rm`, so do not trust it either way. Run the read from step 1 again and compare:

- an id that is no longer listed is gone;
- an id that is still listed was refused: what the command printed says why.

Say what is true in one or two short sentences: "13 are gone. 1 was refused: the billing one has work that was not pushed."

## What this cannot do yet

- **Codex and Grok sessions.** There is no known safe command to remove one. Say plainly that for now you can only remove Claude Code background sessions.
- **Other Claude Code conversations** (ones that were never background sessions). They are only saved history, nothing is running, and removing one deletes it for good. Not covered here: say so, with the count from step 1b.
- **A session open in a terminal window.** It has no record here, and you cannot close a window. The user closes it.
- A removed session can still show in Huddle's own list for a while, because its conversation is kept.

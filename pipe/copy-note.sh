#!/bin/sh
# Claude Code UserPromptSubmit hook (registered by menubar/setup.js). When a copy of this session answered a Huddle
# message while the session was open, pipe/copies.js left a note; this prints it, so it reaches the session with the
# prompt being sent, and deletes it. No note (almost always): prints nothing. Plain sh on purpose: it runs on every prompt.
[ -n "$HUDDLE_UNATTENDED" ] && exit 0 # a session Huddle itself woke: the note is for the open one
id=$(sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9-]*\)".*/\1/p' | head -n 1)
[ -n "$id" ] || exit 0
f="$HOME/Huddle/pipe/copies/$id.txt"
[ -f "$f" ] || exit 0
mv "$f" "$f.$$" 2>/dev/null || exit 0 # taken first, so a note written right now starts a new file
cat "$f.$$"
rm -f "$f.$$"
exit 0

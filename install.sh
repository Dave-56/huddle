#!/bin/sh
# Installs Huddle on this Mac and gets it working, in one command with no questions. Safe to run again (it updates).
#
#   curl -fsSL https://raw.githubusercontent.com/Dave-56/huddle/main/install.sh | sh
#   sh install.sh                       (from a copy of the repo you already have)
#
# What it does:
#   1. gets the code           into ~/Huddle/app (HUDDLE_DIR=… for another folder), or uses the copy this script is in
#   2. connects your agents    Claude Code, and Codex and Grok if they are installed (the same entries the app writes)
#   3. builds the menu-bar app and starts it (the voice part). Skipped with HUDDLE_PIPE_ONLY=1, or when Xcode's tools are missing
#   4. checks the result       pipe/doctor.js: what works, and what only the person can do
# It never asks for a password, a key or a macOS permission: those are listed at the end for the person.
# HUDDLE_NO_START=1 builds the app without starting it.
set -e
REPO="${HUDDLE_REPO:-https://github.com/Dave-56/huddle.git}"
say() { printf '%s\n' "$*"; }
# Packages exactly as the lock file says, and only when they are missing or the lock file is newer: the copy stays clean, so updates keep working.
deps() { (cd "$1" && { [ -f node_modules/.package-lock.json ] && [ ! package-lock.json -nt node_modules/.package-lock.json ] || npm ci --no-audit --no-fund --loglevel=error; }); }
build() { sh "$1" >/dev/null 2>&1 || stop "Building a helper app failed. Run  sh $1  to see why."; say "Built $(basename "$(dirname "$1")")"; }
step() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*"; exit 1; }

[ "$(uname)" = Darwin ] || stop "Huddle only runs on a Mac."
command -v node >/dev/null 2>&1 || stop "Node.js is not installed. Install Node 22 or newer (https://nodejs.org, or: brew install node), then run this again."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || stop "Node $NODE_MAJOR is too old. Huddle needs Node 22 or newer."

step "1/4 Getting Huddle"
HERE="$(cd "$(dirname "$0")" 2>/dev/null && pwd || pwd)"
if [ -f "$HERE/pipe/server.js" ] && [ -d "$HERE/menubar" ]; then
  DIR="$HERE"; say "Using the copy in $DIR"
else
  DIR="${HUDDLE_DIR:-$HOME/Huddle/app}" # ~/Huddle is also where the messages are kept (Mac file names ignore case: ~/huddle is the same folder)
  command -v git >/dev/null 2>&1 || stop "git is not installed. Run: xcode-select --install (a window opens; the person clicks Install), then run this again."
  if [ -d "$DIR/.git" ]; then
    say "Updating $DIR"; git -C "$DIR" pull --ff-only --quiet || say "Could not update (local changes?). Carrying on with what is there."
  elif [ -e "$DIR" ]; then stop "$DIR exists and is not a Huddle copy. Set HUDDLE_DIR to another folder and run this again."
  else say "Downloading to $DIR"; mkdir -p "$(dirname "$DIR")"; git clone --depth 1 --quiet "$REPO" "$DIR"
  fi
fi
deps "$DIR/pipe"

step "2/4 Connecting your agents"
# menubar/setup.js is what Huddle.app runs on first launch. Here it registers this Node + this copy's server.js,
# through each tool's own command (claude / codex / grok mcp add). Codex's config is saved as config.toml.before-huddle first.
(cd "$DIR" && node -e '
  require("./menubar/setup").setup(process.execPath).then((r) => {
    const word = { ok: "already connected", registered: "connected", missing: "not installed (skipped)", failed: "FAILED" };
    for (const [k, name] of [["claude", "Claude Code"], ["codex", "Codex"], ["grok", "Grok"]]) console.log(`${name}: ${word[r[k].state] || r[k].state}${r[k].state === "failed" && r[k].say ? " – " + r[k].say : ""}`);
    if (![r.claude, r.codex, r.grok].some((t) => t.state === "ok" || t.state === "registered")) { console.log("\nSTOPPED: " + (r.say || "No agent could be connected.")); process.exit(1); }
  }).catch((e) => { console.log("STOPPED: " + e.message); process.exit(1); });
')

DOCTOR=""
step "3/4 The menu-bar app (hold ⌥ to talk)"
if [ -n "$HUDDLE_PIPE_ONLY" ]; then
  say "Skipped (HUDDLE_PIPE_ONLY). Sessions can message each other; there is no voice."; DOCTOR="--pipe"
elif ! xcode-select -p >/dev/null 2>&1 || ! command -v swiftc >/dev/null 2>&1; then
  say "Skipped: Xcode's command line tools are missing, and the app needs them to build."
  say "PERSON: run  xcode-select --install  (a window opens; click Install), then run this installer again."
  DOCTOR="--pipe"
else
  deps "$DIR/menubar"
  # Built once and then left alone: macOS ties the microphone and ⌥ key permissions to the built helper, so a rebuild loses them.
  [ -d "$DIR/menubar/listen/HuddleListen.app" ] || build "$DIR/menubar/listen/build.sh"
  [ -d "$DIR/menubar/keys/HuddleKeys.app" ] || build "$DIR/menubar/keys/build.sh"
  # One Huddle at a time: a second copy would start a second key watcher.
  if ps -axo command= | grep -E '/Huddle\.app/Contents/MacOS/Huddle( |$)|/menubar/node_modules/electron/dist/Electron\.app/Contents/MacOS/Electron( |$)' >/dev/null; then
    say "Huddle is already running. Left as it is (quit and reopen it to pick up an update)."
  elif [ -n "$HUDDLE_NO_START" ]; then say "Built. Not started (HUDDLE_NO_START)."
  else
    (cd "$DIR/menubar" && nohup ./node_modules/.bin/electron . >/dev/null 2>&1 &)
    sleep 4; say "Started. Look for the five-bar mark in the menu bar."
  fi
fi

step "4/4 Check"
CODE=0
node "$DIR/pipe/doctor.js" $DOCTOR || CODE=$?
say ""
say "Sessions that were already open need a restart to see Huddle (this one too)."
say "Check again any time: node $DIR/pipe/doctor.js"
exit $CODE

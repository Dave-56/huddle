#!/bin/sh
# Registers the Huddle pipe with Codex (the `codex` CLI and the Codex desktop app share one config), so Codex sessions can
# ask your other sessions by name.
# usage: sh pipe/install-codex.sh   → runs `codex mcp add huddle …`, which writes [mcp_servers.huddle] in ~/.codex/config.toml
# The config is copied to ~/.codex/config.toml.before-huddle first (kept from the first run, never overwritten).
# Undo: codex mcp remove huddle
set -e
PIPE="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node isn't installed (needed to run the Huddle pipe)."; exit 1; }
[ -d "$PIPE/node_modules" ] || (cd "$PIPE" && npm install)
# The desktop app carries its own CLI; an npm `codex` on the PATH can be older or broken, so the app's is tried first.
APP="/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"
CODEX="${HUDDLE_CODEX_BIN:-}"
[ -n "$CODEX" ] || { [ -x "$APP" ] && CODEX="$APP"; } || CODEX="$(command -v codex || true)"
[ -n "$CODEX" ] && "$CODEX" --version >/dev/null 2>&1 || { echo "The codex command isn't installed (or doesn't run). Install Codex first."; exit 1; }
CONF="${CODEX_HOME:-$HOME/.codex}/config.toml"
if [ -f "$CONF" ] && [ ! -f "$CONF.before-huddle" ]; then cp -p "$CONF" "$CONF.before-huddle"; echo "Saved your Codex config as $CONF.before-huddle"; fi
# The full path to node: the desktop app doesn't start from your shell, so it may not find `node` by name.
# HUDDLE_CLIENT tells the pipe the caller is Codex. `codex mcp add` replaces an older huddle entry, so this is safe to run again.
"$CODEX" mcp add huddle --env HUDDLE_CLIENT=codex -- "$NODE" "$PIPE/server.js"
echo 'Check with: codex mcp get huddle   (then, in a NEW Codex session: "ask <session name> …")'

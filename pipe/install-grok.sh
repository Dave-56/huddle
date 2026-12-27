#!/bin/sh
# Registers the Huddle pipe with the Grok CLI (Grok Build), so Grok sessions can ask your other sessions by name.
# usage: sh pipe/install-grok.sh            → for every folder (~/.grok/config.toml, through `grok mcp add`)
#        sh pipe/install-grok.sh <folder>   → only for that project (<folder>/.grok/config.toml)
set -e
PIPE="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node isn't installed (needed to run the Huddle pipe)."; exit 1; }
[ -d "$PIPE/node_modules" ] || (cd "$PIPE" && npm install)
if [ -n "$1" ]; then
  mkdir -p "$1/.grok"
  F="$1/.grok/config.toml"
  if [ -f "$F" ] && grep -q '^\[mcp_servers\.huddle\]' "$F"; then echo "Huddle is already in $F"; exit 0; fi
  printf '\n[mcp_servers.huddle]\ncommand = "%s"\nargs = ["%s/server.js"]\nenv = { HUDDLE_CLIENT = "grok" }\n' "$NODE" "$PIPE" >> "$F"
  echo "Added Huddle to $F"
else
  GROK="$(command -v grok || echo "${GROK_HOME:-$HOME/.grok}/bin/grok")"
  [ -x "$GROK" ] || { echo "The grok command isn't installed. Install Grok Build first."; exit 1; }
  "$GROK" mcp add huddle --command "$NODE" --args "$PIPE/server.js" --env HUDDLE_CLIENT=grok
fi
echo 'Check with: grok mcp list   (then, in Grok: "ask <session name> …")'

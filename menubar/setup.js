// First-run setup: tells Claude Code (and Codex and Grok, if installed) where the Huddle MCP server is, so every session can use it.
// Replaces `claude mcp add --scope user huddle -- node pipe/server.js` from the source install.
// The command it registers is this app's own binary in Node mode (ELECTRON_RUN_AS_NODE=1) running the bundled
// pipe/server.js, so nobody needs `node` installed. Registration goes through each tool's own CLI (`claude mcp add`,
// `codex mcp add`, `grok mcp add`); their config files are only READ here, to see whether anything has to change.
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const paths = require('./paths');

const run = (bin, args) => new Promise((resolve) => execFile(bin, args, { timeout: 30000, cwd: os.homedir(), env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } },
  (e, out, err) => resolve({ ok: !e, out: String(out || '') + String(err || '') })));

// An app opened from Finder gets a bare PATH. Look in the usual places, then ask the user's login shell.
function find(name, extra = []) {
  const dirs = [...extra, path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH || '').split(':')];
  for (const d of dirs) { const p = d && path.join(d, name); try { if (p) { fs.accessSync(p, fs.constants.X_OK); return p; } } catch {} }
  try {
    const p = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', `command -v ${name}`], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop();
    if (p && p.startsWith('/') && fs.existsSync(p)) { process.env.PATH = `${path.dirname(p)}:${process.env.PATH}`; return p; } // so the rest of Huddle finds it too
  } catch {}
  return null;
}

// What gets registered. exe = the binary that runs server.js: this app (packaged) or Electron (from source).
function command(exe = process.execPath) { return { exe, server: paths.server, env: { ELECTRON_RUN_AS_NODE: '1' } }; }

// macOS runs an app opened straight from the disk image or Downloads from a random read-only path that changes every
// launch. Registering that path would break at the next launch, so wait until the app has been moved.
const temporaryPath = (exe) => /\/AppTranslocation\//.test(exe) || exe.startsWith('/Volumes/');

const claudeFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
function claudeHas(c) {
  try {
    const s = JSON.parse(fs.readFileSync(claudeFile(), 'utf8')).mcpServers?.huddle;
    return !!s && s.command === c.exe && s.args?.length === 1 && s.args[0] === c.server && s.env?.ELECTRON_RUN_AS_NODE === '1';
  } catch { return false; }
}
async function claude(c) {
  const bin = find('claude');
  if (!bin) return { state: 'missing', say: 'Claude Code isn’t installed on this Mac. Install it from claude.com/claude-code, then try again.' };
  if (claudeHas(c)) return { state: 'ok', bin };
  await run(bin, ['mcp', 'remove', '--scope', 'user', 'huddle']); // an older entry (other path, or the source install); fails harmlessly if none
  const r = await run(bin, ['mcp', 'add', '--scope', 'user', 'huddle', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', c.exe, c.server]);
  if (!r.ok || !claudeHas(c)) return { state: 'failed', bin, say: `Huddle couldn’t add itself to Claude Code: ${r.out.trim().split('\n')[0] || 'claude mcp add failed'}.` };
  return { state: 'registered', bin, say: 'Huddle is connected to Claude Code. Sessions you start from now on can use it.' };
}

// Claude Code has no command for hooks, so this one entry is written into its settings.json (kept once as
// settings.json.before-huddle). The hook hands an open session the note about what a copy of it did (pipe/copies.js).
const hookFile = () => path.join(paths.pipe, 'copy-note.sh');
const settingsFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
function hook() {
  const file = settingsFile(), cmd = `sh ${JSON.stringify(hookFile())}`;
  try {
    let s = {};
    if (fs.existsSync(file)) s = JSON.parse(fs.readFileSync(file, 'utf8')); // not valid JSON: throws, and the file is left alone
    if (!s || typeof s !== 'object' || Array.isArray(s)) return { state: 'failed' };
    const groups = Array.isArray(s.hooks?.UserPromptSubmit) ? s.hooks.UserPromptSubmit : [];
    const ours = (h) => typeof h?.command === 'string' && h.command.includes('copy-note.sh');
    if (groups.filter((g) => g?.hooks?.some(ours)).length === 1 && groups.some((g) => g?.hooks?.some((h) => h.command === cmd))) return { state: 'ok' };
    const rest = groups.map((g) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h) => !ours(h)) } : g)).filter((g) => !Array.isArray(g?.hooks) || g.hooks.length); // an entry from another place Huddle was in
    s.hooks = { ...(s.hooks || {}), UserPromptSubmit: [...rest, { hooks: [{ type: 'command', command: cmd, timeout: 5 }] }] };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && !fs.existsSync(file + '.before-huddle')) fs.copyFileSync(file, file + '.before-huddle');
    fs.writeFileSync(file + '.huddle-tmp', JSON.stringify(s, null, 2) + '\n');
    fs.renameSync(file + '.huddle-tmp', file);
    return { state: 'registered' };
  } catch { return { state: 'failed' }; }
}

// Codex (the desktop app and the `codex` CLI share ~/.codex/config.toml). The app's own CLI is tried first: an npm `codex`
// on the PATH can be older or broken (same rule as pipe/codex.js and pipe/install-codex.sh).
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const CODEX_APP = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
function codexHas(c) {
  try { const t = fs.readFileSync(path.join(codexHome(), 'config.toml'), 'utf8'); return t.includes('[mcp_servers.huddle]') && t.includes(JSON.stringify(c.exe)) && t.includes(JSON.stringify(c.server)) && t.includes('ELECTRON_RUN_AS_NODE'); } catch { return false; }
}
async function codex(c) {
  const bin = process.env.HUDDLE_CODEX_BIN || (fs.existsSync(CODEX_APP) ? CODEX_APP : find('codex'));
  if (!bin) return { state: 'missing' }; // optional: say nothing
  if (codexHas(c)) return { state: 'ok', bin };
  const conf = path.join(codexHome(), 'config.toml'); // kept from the first time, never overwritten
  try { if (fs.existsSync(conf) && !fs.existsSync(conf + '.before-huddle')) fs.copyFileSync(conf, conf + '.before-huddle'); } catch {}
  const r = await run(bin, ['mcp', 'add', 'huddle', '--env', 'HUDDLE_CLIENT=codex', '--env', 'ELECTRON_RUN_AS_NODE=1', '--', c.exe, c.server]); // adds or replaces
  if (!r.ok || !codexHas(c)) return { state: 'failed', bin, say: `Huddle couldn’t add itself to Codex: ${r.out.trim().split('\n')[0] || 'codex mcp add failed'}.` };
  return { state: 'registered', bin };
}

const grokHome = () => process.env.GROK_HOME || path.join(os.homedir(), '.grok');
function grokHas(c) {
  try { const t = fs.readFileSync(path.join(grokHome(), 'config.toml'), 'utf8'); return t.includes('[mcp_servers.huddle]') && t.includes(JSON.stringify(c.exe)) && t.includes(JSON.stringify(c.server)); } catch { return false; }
}
async function grok(c) {
  const bin = find('grok', [path.join(grokHome(), 'bin')]);
  if (!bin) return { state: 'missing' }; // optional: say nothing
  if (grokHas(c)) return { state: 'ok', bin };
  const r = await run(bin, ['mcp', 'add', 'huddle', '--scope', 'user', '-e', 'HUDDLE_CLIENT=grok', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', c.exe, c.server]); // adds or updates
  if (!r.ok || !grokHas(c)) return { state: 'failed', bin, say: `Huddle couldn’t add itself to Grok: ${r.out.trim().split('\n')[0] || 'grok mcp add failed'}.` };
  return { state: 'registered', bin };
}

// → { claude: { state, say? }, codex: { state, say? }, grok: { state, say? }, say: the one line to show the user, or null when all is well }
// state: 'ok' (already right) | 'registered' (just written) | 'missing' | 'failed' | 'move' (app not in a permanent place yet)
async function setup(exe = process.execPath) {
  const c = command(exe);
  if (temporaryPath(exe)) {
    const say = 'Move Huddle to your Applications folder and open it from there, so your sessions can reach it.';
    return { claude: { state: 'move', say }, codex: { state: 'move' }, grok: { state: 'move' }, say, command: c };
  }
  const res = { claude: await claude(c), codex: await codex(c), grok: await grok(c), command: c };
  if (['ok', 'registered'].includes(res.claude.state)) res.claude.hook = hook().state;
  res.say = ['missing', 'failed'].includes(res.claude.state) ? res.claude.say : res.codex.state === 'failed' ? res.codex.say : res.grok.state === 'failed' ? res.grok.say : null;
  return res;
}

module.exports = { setup, command, find, temporaryPath, hook };

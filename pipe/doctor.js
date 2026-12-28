#!/usr/bin/env node
// Huddle doctor: is Huddle installed and working on this Mac, and what is left to do?   node pipe/doctor.js [--json] [--pipe]
// Written for an agent to run and read back to its person. It changes nothing and asks macOS for nothing.
// Each line is one of:
//   ok    works
//   fix   the agent can fix it: `run` is the command
//   you   only the person can do it (a macOS switch, a key): `tell` is what to say to them
//   skip  optional and not there (e.g. Codex isn't installed)
// Exit code 0 = nothing left for the agent to fix (there may still be `you` lines), 1 = at least one `fix`.
// --pipe: the menu-bar app is not wanted (sessions message each other; no voice), so its lines are left out.
// From inside Huddle.app:  ELECTRON_RUN_AS_NODE=1 /Applications/Huddle.app/Contents/MacOS/Huddle /Applications/Huddle.app/Contents/Resources/pipe/doctor.js
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PIPE = __dirname;
const SERVER = path.join(PIPE, 'server.js');
const PACKAGED = /\.app\/Contents\/Resources\/pipe$/.test(PIPE);
const ROOT = path.join(PIPE, '..');                       // source: the repo; packaged: Contents/Resources
const MENUBAR = path.join(ROOT, 'menubar');
const INSTALL = PACKAGED ? 'open -a Huddle' : `sh ${JSON.stringify(path.join(ROOT, 'install.sh'))}`;
const PS = process.env.HUDDLE_PS_BIN || 'ps';             // tests point these two at stand-ins
const SECURITY = process.env.HUDDLE_SECURITY_BIN || 'security';

const exists = (f) => { try { return !!f && fs.existsSync(f); } catch { return false; } };
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

// ---- what each tool has written down for "huddle" (their config files are only read) ----
function claudeEntry() {
  const t = read(path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'));
  if (t === null) return { installed: false };
  try { const s = JSON.parse(t).mcpServers?.huddle; return { installed: true, entry: s ? { command: s.command, args: s.args || [], env: s.env || {} } : null }; } catch { return { installed: true, entry: null }; }
}
// Codex and Grok keep a [mcp_servers.huddle] table in a TOML file: command = "…", args = ["…"].
function tomlEntry(dir) {
  if (!exists(dir)) return { installed: false };
  const t = read(path.join(dir, 'config.toml')) || '';
  const at = t.indexOf('[mcp_servers.huddle]');
  if (at < 0) return { installed: true, entry: null };
  const rest = t.slice(at + 20);
  const block = rest.slice(0, (rest.search(/\n\[(?!mcp_servers\.huddle\.)/) + 1 || rest.length + 1) - 1);
  const str = (s) => { try { return JSON.parse(s); } catch { return s.replace(/^['"]|['"]$/g, ''); } };
  const command = (block.match(/^\s*command\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/m) || [])[1];
  const args = ((block.match(/^\s*args\s*=\s*\[([^\]]*)\]/m) || [])[1] || '').match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) || [];
  return { installed: true, entry: command ? { command: str(command), args: args.map(str), env: /ELECTRON_RUN_AS_NODE/.test(block) ? { ELECTRON_RUN_AS_NODE: '1' } : {} } : null };
}
const TOOLS = [
  { name: 'Claude Code', get: claudeEntry },
  { name: 'Codex', get: () => tomlEntry(process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) },
  { name: 'Grok', get: () => tomlEntry(process.env.GROK_HOME || path.join(os.homedir(), '.grok')) },
];

// A real MCP handshake with the server exactly as the tool would start it. → { ok, tools } | { ok: false, error }
function handshake(entry) {
  return new Promise((resolve) => {
    let p; try { p = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env }, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return resolve({ ok: false, error: e.message }); }
    let out = '', err = '';
    const done = (r) => { clearTimeout(t); try { p.kill(); } catch {} resolve(r); };
    const t = setTimeout(() => done({ ok: false, error: 'no answer in 15 s' }), 15000);
    p.stderr.on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('error', (e) => done({ ok: false, error: e.message }));
    p.on('exit', (code) => done({ ok: false, error: (err.trim().split('\n').pop() || `it stopped (${code})`).slice(0, 200) }));
    p.stdout.on('data', (d) => {
      out += d;
      for (const line of out.split('\n').slice(0, -1)) {
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n' + JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
        if (m.id === 2) done({ ok: !!m.result, tools: (m.result?.tools || []).map((x) => x.name), error: m.error?.message });
      }
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'huddle-doctor', version: '1' } } }) + '\n');
  });
}

// Is the menu-bar app running? Looks at the process list for Huddle.app, or Electron started from a menubar/ folder (source).
function appRunning() {
  try {
    return execFileSync(PS, ['-axo', 'command='], { encoding: 'utf8', timeout: 8000 }).split('\n')
      .some((c) => /\/Huddle\.app\/Contents\/MacOS\/Huddle(\s|$)/.test(c) || /\/menubar\/node_modules\/electron\/dist\/Electron\.app\/Contents\/MacOS\/Electron(\s|$)/.test(c));
  } catch { return null; }
}

// Without -w, `security` only says whether the item is there: the key itself is never read.
function keySaved() {
  if (process.env.GEMINI_API_KEY) return true;
  try { execFileSync(SECURITY, ['find-generic-password', '-s', 'gemini-api-key'], { stdio: 'ignore', timeout: 8000 }); return true; } catch { return false; }
}

async function doctor({ pipeOnly = false } = {}) {
  const rows = [];
  const add = (state, name, text, more = {}) => rows.push({ state, name, text, ...more });

  if (process.platform !== 'darwin') { add('you', 'Mac', 'Huddle only runs on a Mac.', { tell: 'Huddle only runs on a Mac.' }); return rows; }

  // 1. which tools can reach Huddle
  let first = null;
  for (const tool of TOOLS) {
    const { installed, entry } = tool.get();
    if (!installed && tool.name === 'Claude Code' && !pipeOnly) { add('you', tool.name, 'not installed, and Huddle’s own brain runs on it', { tell: 'Install Claude Code (claude.com/claude-code) and sign in, then ask me to run the Huddle installer again.' }); continue; }
    if (!installed) { add('skip', tool.name, 'not installed'); continue; }
    if (!entry) { add('fix', tool.name, 'installed, but not connected to Huddle', { run: INSTALL }); continue; }
    const missing = [entry.command, ...entry.args.filter((a) => a.startsWith('/'))].find((f) => f.startsWith('/') && !exists(f));
    if (missing) { add('fix', tool.name, `connected to a Huddle that is no longer there (${missing})`, { run: INSTALL }); continue; }
    add('ok', tool.name, 'connected to Huddle');
    first = first || entry;
  }
  if (!rows.some((r) => r.state === 'ok' || r.state === 'fix')) add('fix', 'Agents', 'no Claude Code, Codex or Grok found on this Mac. Install one (claude.com/claude-code), then run the installer again', { run: INSTALL });

  // 2. the server answers, started the way the tool starts it (or by this Node, when nothing is connected yet)
  if (!exists(path.join(PIPE, 'node_modules', '@modelcontextprotocol', 'sdk'))) add('fix', 'Server', 'its packages are not installed', { run: INSTALL });
  else {
    const h = await handshake(first || { command: process.execPath, args: [SERVER], env: PACKAGED ? { ELECTRON_RUN_AS_NODE: '1' } : {} });
    if (h.ok && h.tools.includes('huddle_ask')) add('ok', 'Server', `answers, ${h.tools.length} tools`);
    else add('fix', 'Server', `does not answer: ${h.error || 'huddle_ask is missing'}`, { run: INSTALL });
  }

  // 3. sessions Huddle can see: the proof that asking by name will work
  try {
    const n = (await require('./sessions').list()).length;
    add('ok', 'Sessions', n ? `${n} found on this Mac` : 'none yet: start a session and it shows up');
  } catch (e) { add('fix', 'Sessions', `could not be listed: ${e.message.split('\n')[0]}`, { run: INSTALL }); }

  if (pipeOnly) return rows;

  // 4. the menu-bar app
  const built = PACKAGED || (exists(path.join(MENUBAR, 'node_modules', 'electron')) && exists(path.join(MENUBAR, 'listen', 'HuddleListen.app')) && exists(path.join(MENUBAR, 'keys', 'HuddleKeys.app')));
  const running = appRunning();
  if (!built) add('fix', 'App', 'the menu-bar app is not built yet', { run: INSTALL });
  else if (running === false) add('fix', 'App', 'installed, not running', { run: PACKAGED ? 'open -a Huddle' : `cd ${JSON.stringify(MENUBAR)} && (nohup ./node_modules/.bin/electron . >/dev/null 2>&1 &)` });
  else add('ok', 'App', running ? 'running in the menu bar' : 'installed');

  // 5. what only the person can do
  let settings = null; try { settings = JSON.parse(read(path.join(os.homedir(), 'Huddle', 'menubar.json'))); } catch {}
  if (built && !settings?.onboarded) { // the same test the app uses to open the welcome window
    add('you', 'Welcome', 'the welcome window is not finished', { tell: 'Finish Huddle’s welcome window (six short screens). It asks macOS for the microphone, speech recognition and the ⌥ Option key: click Allow on each.' });
  } else if (built && settings.optionKey === 'off') {
    add('you', 'Option key', 'hold ⌥ to talk is off', { tell: 'Turn on System Settings → Privacy & Security → Input Monitoring → Huddle Keys, then quit and reopen Huddle. Without it, holding ⌥ does nothing.' });
  } else if (built) add('ok', 'Welcome', 'finished');
  // Voice: a key of the person's own, or Huddle's own voice (pipe/cloud.js; HUDDLE_VOICE_URL="" switches it off). No key is needed.
  const own = exists(path.join(PIPE, 'cloud.js')) && process.env.HUDDLE_VOICE_URL !== '';
  if (keySaved()) add('ok', 'Voice', 'a Gemini key is saved');
  else if (own) add('ok', 'Voice', 'Huddle’s own voice (no key needed)');
  else add('you', 'Voice', 'no Gemini key, so Huddle cannot hear or speak', { tell: `Make a Gemini key at https://aistudio.google.com/apikey, then run this in Terminal and paste it (it is not shown, and goes only into the Keychain): ${PACKAGED ? 'ELECTRON_RUN_AS_NODE=1 /Applications/Huddle.app/Contents/MacOS/Huddle /Applications/Huddle.app/Contents/Resources/pipe/key.js' : `node ${JSON.stringify(path.join(PIPE, 'key.js'))}`}` });
  return rows;
}

function print(rows, pipeOnly = false) {
  const w = Math.max(...rows.map((r) => r.name.length));
  const out = ['Huddle doctor', ''];
  for (const r of rows) out.push(`${r.state.padEnd(4)}  ${r.name.padEnd(w)}  ${r.text}`);
  const fix = rows.filter((r) => r.state === 'fix'), you = rows.filter((r) => r.state === 'you');
  if (fix.length) { out.push('', 'For you (the agent) to run:'); for (const c of [...new Set(fix.map((r) => r.run))]) out.push(`  ${c}`); }
  if (you.length) { out.push('', 'Tell your person (only they can do these):'); you.forEach((r, i) => out.push(`  ${i + 1}. ${r.tell}`)); }
  out.push('', fix.length ? 'Not working yet.' : you.length ? 'Installed. It works fully once your person has done the steps above.' : `Huddle works. Try it: ${pipeOnly ? 'in a new session, say' : 'hold ⌥ Option, say'} "ask <a session name> what it is working on"${pipeOnly ? '.' : ', let go.'}`);
  return out.join('\n');
}

async function main(argv) {
  const pipeOnly = argv.includes('--pipe');
  const rows = await doctor({ pipeOnly });
  const ok = !rows.some((r) => r.state === 'fix');
  console.log(argv.includes('--json') ? JSON.stringify({ ok, done: ok && !rows.some((r) => r.state === 'you'), rows }, null, 2) : print(rows, pipeOnly));
  return ok ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exit(code); });
module.exports = { doctor, print, tomlEntry };

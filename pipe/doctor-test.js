// node pipe/doctor-test.js — the doctor against throwaway config folders. Nothing of yours is read or changed.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tomlEntry } = require('./doctor');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-doctor-'));
const bin = (name, body) => { const f = path.join(T, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
const NO_KEY = bin('security-none', 'exit 44'), KEY = bin('security-has', 'exit 0');
const PS_NONE = bin('ps-none', 'echo /sbin/launchd'), PS_APP = bin('ps-app', 'echo /Applications/Huddle.app/Contents/MacOS/Huddle');
let n = 0;
function run(files, args = [], env = {}) {
  const home = path.join(T, `home${n++}`);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), text); }
  const r = spawnSync(process.execPath, [path.join(__dirname, 'doctor.js'), '--json', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, 'claude'), CODEX_HOME: path.join(home, 'codex'), GROK_HOME: path.join(home, 'grok'), GEMINI_API_KEY: '', HUDDLE_SECURITY_BIN: NO_KEY, HUDDLE_PS_BIN: PS_NONE, ...env } });
  const j = JSON.parse(r.stdout);
  return { code: r.status, ...j, row: (name) => j.rows.find((x) => x.name === name) };
}
const SERVER = path.join(__dirname, 'server.js');
const claude = (command, server) => JSON.stringify({ mcpServers: { huddle: { type: 'stdio', command, args: [server], env: { ELECTRON_RUN_AS_NODE: '1' } } } });

// nothing installed: every tool is skipped, and the agent is told to run the installer
let r = run({}, ['--pipe']);
assert.equal(r.code, 1); assert.equal(r.ok, false);
assert.deepEqual(['Claude Code', 'Codex', 'Grok'].map((t) => r.row(t).state), ['skip', 'skip', 'skip']);
assert.equal(r.row('Agents').state, 'fix'); assert.match(r.row('Agents').run, /install\.sh/);

// Claude Code installed, Huddle not added
r = run({ 'claude/.claude.json': '{}' }, ['--pipe']);
assert.equal(r.row('Claude Code').state, 'fix'); assert.equal(r.code, 1);

// connected: the server is started the way Claude Code starts it and answers
r = run({ 'claude/.claude.json': claude(process.execPath, SERVER) }, ['--pipe']);
assert.equal(r.row('Claude Code').state, 'ok');
assert.equal(r.row('Server').state, 'ok', r.row('Server').text); assert.match(r.row('Server').text, /\d+ tools/);
assert.equal(r.code, 0); assert.equal(r.done, true);
assert.ok(!r.row('App') && !r.row('Voice'), '--pipe leaves the app lines out');

// connected to a copy that was moved or deleted
r = run({ 'claude/.claude.json': claude(process.execPath, '/nowhere/pipe/server.js') }, ['--pipe']);
assert.equal(r.row('Claude Code').state, 'fix'); assert.match(r.row('Claude Code').text, /no longer there/);

// Codex and Grok: the entry is read from their TOML
const toml = `model = "x"\n\n[mcp_servers.other]\ncommand = "nope"\n\n[mcp_servers.huddle]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(SERVER)}]\n\n[mcp_servers.huddle.env]\nELECTRON_RUN_AS_NODE = "1"\nHUDDLE_CLIENT = "codex"\n\n[other]\ncommand = "later"\n`;
r = run({ 'codex/config.toml': toml, 'grok/config.toml': 'x = 1\n' }, ['--pipe']);
assert.equal(r.row('Codex').state, 'ok'); assert.equal(r.row('Grok').state, 'fix'); assert.equal(r.row('Server').state, 'ok');
fs.mkdirSync(path.join(T, 'c'), { recursive: true }); fs.writeFileSync(path.join(T, 'c', 'config.toml'), toml);
assert.deepEqual(tomlEntry(path.join(T, 'c')).entry, { command: process.execPath, args: [SERVER], env: { ELECTRON_RUN_AS_NODE: '1' } });

// with the app: a missing key is the person's job, and does not make the agent's run fail by itself
r = run({ 'claude/.claude.json': claude(process.execPath, SERVER) }, [], { HUDDLE_PS_BIN: PS_APP });
assert.equal(r.row('Voice').state, 'ok'); assert.match(r.row('Voice').text, /own voice/); // Huddle's own voice: no key needed
assert.ok(r.row('App'));
r = run({ 'claude/.claude.json': claude(process.execPath, SERVER) }, [], { HUDDLE_PS_BIN: PS_APP, HUDDLE_VOICE_URL: '' }); // own voice switched off
assert.equal(r.row('Voice').state, 'you'); assert.match(r.row('Voice').tell, /aistudio\.google\.com/);
r = run({}, [], { HUDDLE_PS_BIN: PS_APP }); // the app needs Claude Code: Huddle's brain runs on it
assert.equal(r.row('Claude Code').state, 'you'); assert.equal(r.row('Agents').state, 'fix');
r = run({ 'claude/.claude.json': claude(process.execPath, SERVER) }, [], { HUDDLE_SECURITY_BIN: KEY, HUDDLE_PS_BIN: PS_APP });
assert.equal(r.row('Voice').state, 'ok');

// the plain report names who does what
const plain = spawnSync(process.execPath, [path.join(__dirname, 'doctor.js')], { encoding: 'utf8', env: { ...process.env, HOME: path.join(T, 'plain'), CLAUDE_CONFIG_DIR: path.join(T, 'plain'), CODEX_HOME: path.join(T, 'plain', 'x'), GROK_HOME: path.join(T, 'plain', 'y'), GEMINI_API_KEY: '', HUDDLE_SECURITY_BIN: NO_KEY, HUDDLE_PS_BIN: PS_NONE } }).stdout;
assert.match(plain, /For you \(the agent\) to run:/); assert.match(plain, /Tell your person/); assert.match(plain, /Not working yet\./);

fs.rmSync(T, { recursive: true, force: true });
console.log('doctor-test: ok');

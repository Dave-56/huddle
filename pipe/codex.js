// Codex sessions on this Mac (the `codex` CLI and the Codex desktop app): listed beside Claude Code sessions, and woken the same way.
// Read-only scan of ~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<session id>.jsonl (older ones are .jsonl.zst),
// names from ~/.codex/session_index.jsonl. Never reads ~/.codex/auth.json.
// Waking = `codex exec resume <id> - --json`: Codex's own headless resume, full memory, the message on stdin.
// Format and commands checked against codex-cli 0.178 (`codex exec resume --help`) and real session files, Dec 2026.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const asks = require('./asks');

const home = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const root = () => path.join(home(), 'sessions');
// The desktop app carries its own CLI, and it is the one that wrote the sessions; an npm `codex` on the PATH can be older or broken.
const APP_BIN = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
const bin = () => process.env.HUDDLE_CODEX_BIN || (fs.existsSync(APP_BIN) ? APP_BIN : 'codex');
const WORKING_MS = 10 * 60 * 1000; // a turn that started, has not ended, and wrote something in the last 10 min = working
const ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(\.zst)?$/;

// Old sessions are zstd-compressed. Node has zstd from 22.15; before that (and in Electron 33) the `zstd` command does it.
// Neither there = that session is left out of the list (Codex itself can still open it).
function readText(file) {
  if (!file.endsWith('.zst')) return fs.readFileSync(file, 'utf8');
  if (zlib.zstdDecompressSync) return zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
  const z = ['/opt/homebrew/bin/zstd', '/usr/local/bin/zstd'].find(p => fs.existsSync(p)) || 'zstd';
  return execFileSync(z, ['-dc', file], { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
}

const textOf = (content, type) => (Array.isArray(content) ? content : []).filter(c => c && c.type === type && typeof c.text === 'string').map(c => c.text).join('\n').trim();
// What Codex puts in as "user" text that you never typed: context blocks and the AGENTS.md copy.
const injected = (t) => /^\s*(<|# AGENTS\.md instructions)/.test(t);
// Your own words out of one piece of a prompt. The desktop app wraps them: a list of attached files, then "## My request:";
// a spoken one is <realtime_delegation><input>…</input>. Any other block in angle brackets is context, not you.
function typed(t) {
  t = String(t || '');
  const spoken = /^\s*<realtime_delegation>[\s\S]*?<input>([\s\S]*?)<\/input>/.exec(t);
  if (spoken) return spoken[1].trim();
  t = t.replace(/^\s*# Files mentioned by the user:[\s\S]*?\n## My request[^\n]*:[ \t]*\n?/, '').replace(/\s*<huddle>[\s\S]*?<\/huddle>\s*$/, ''); // <huddle> = how to reply, added by Huddle to work it starts
  return injected(t) ? '' : t.trim();
}
const WANTED = /"(session_meta|task_started|task_complete|turn_aborted|item_completed|message)"/;

// One rollout file → { meta, topic: your last prompt, answer: its last finished answer, askAt, at, running, stopped, ask }
// ask = a question it put to you with its own tool (request_user_input in the terminal, request_user_input_async in the
// desktop app) that has no answer on file: { text, at, held }. held = Codex took the question and went on working (the
// desktop app does this); not held = the turn stands still on it, in its own window. Your next message, a new turn or
// stopping the turn closes it.
function parse(text) {
  const out = { meta: null, topic: '', answer: '', askAt: 0, at: 0, running: false, stopped: false, ask: null };
  let seen = false, lastText = '', lastAt = 0, fallback = '', ask = null;
  for (const line of text.split('\n')) {
    if (line[0] !== '{' || !(WANTED.test(line) || line.includes('"request_user_input') || (ask && line.includes(ask.id)))) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const p = j.payload || {}, at = Date.parse(j.timestamp) || 0;
    if (j.type === 'session_meta') { if (!out.meta) out.meta = p; continue; }
    if (j.type === 'response_item' && p.type === 'function_call' && /^request_user_input/.test(p.name || '')) { ask = { id: String(p.call_id || ''), text: asks.question(p.arguments), at, held: false }; continue; }
    if (j.type === 'response_item' && p.type === 'function_call_output' && ask && p.call_id === ask.id) { if (/"accepted"\s*:\s*true/.test(typeof p.output === 'string' ? p.output : JSON.stringify(p.output || ''))) ask.held = true; else ask = null; continue; } // any other output is your answer
    if (j.type === 'event_msg') {
      if (p.type === 'task_started') { out.running = true; out.stopped = false; out.askAt = at; lastText = ''; ask = null; }
      else if (p.type === 'task_complete') { out.running = false; const a = String(p.last_agent_message || lastText || '').trim(); if (a) { out.answer = a; out.at = at; } }
      else if (p.type === 'turn_aborted') { out.running = false; out.stopped = true; ask = null; }
      else if (p.type === 'item_completed' && p.item?.type === 'UserMessage') { const t = (p.item.content || []).filter(c => c && c.type === 'text').map(c => typed(c.text)).filter(Boolean).join('\n'); seen = true; if (t) out.topic = t; }
      continue;
    }
    if (j.type !== 'response_item' || p.type !== 'message') continue;
    if (p.role === 'user') { const t = (p.content || []).filter(c => c && c.type === 'input_text').map(c => typed(c.text)).filter(Boolean).join('\n'); if (t) fallback = t; ask = null; } // you wrote back (the app sends a picked option as a message too)
    else if (p.role === 'assistant' && (!p.phase || p.phase === 'final_answer')) { const t = textOf(p.content, 'output_text'); if (t) { lastText = t; lastAt = at; } }
  }
  out.ask = ask && { text: ask.text, at: ask.at, held: ask.held };
  if (!seen) out.topic = fallback;                // versions that don't write UserMessage items
  if (!out.answer && lastText && !out.running) { out.answer = lastText; out.at = lastAt; } // versions that don't write task_complete
  return out;
}

// Names: session_index.jsonl is append-only, one { id, thread_name, updated_at } per rename; the last line for an id wins.
let index = { mtimeMs: -1, names: new Map() };
function names() {
  const f = path.join(home(), 'session_index.jsonl');
  let st; try { st = fs.statSync(f); } catch { return new Map(); }
  if (st.mtimeMs !== index.mtimeMs) {
    const m = new Map();
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) { if (line[0] !== '{') continue; try { const j = JSON.parse(line); if (j.id && j.thread_name) m.set(j.id, String(j.thread_name)); } catch {} }
    index = { mtimeMs: st.mtimeMs, names: m };
  }
  return index.names;
}

function files() {
  const out = [];
  (function walk(dir, depth) {
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory()) { if (depth < 3) walk(path.join(dir, e.name), depth + 1); }
      else { const m = ID.exec(e.name); if (m) out.push({ file: path.join(dir, e.name), id: m[1] }); }
    }
  })(root(), 0);
  return out;
}

const cache = new Map(); // file -> { mtimeMs, info }
// A helper's session isn't one of yours: a subagent (source is an object), a review pass, or one with no header at all (2025 format).
const yours = (m) => !!m && typeof m.source !== 'object' && !/subagent|guardian|review/i.test(String(m.thread_source || ''));
function entry({ file, id }, st) {
  let c = cache.get(file);
  if (!c || c.mtimeMs !== st.mtimeMs) {
    let info = null;
    try {
      const p = parse(readText(file));
      if (yours(p.meta)) info = { id: p.meta.id || id, cwd: p.meta.cwd || null, headless: p.meta.source === 'exec', topic: p.topic || null, answer: p.answer || null, askAt: p.askAt, at: p.at, running: p.running, stopped: p.stopped, ask: p.ask };
    } catch {}
    c = { mtimeMs: st.mtimeMs, info }; cache.set(file, c);
  }
  if (!c.info) return null;
  const { answer, askAt, at, running, stopped, ask, ...info } = c.info;
  const title = names().get(info.id) || null;
  const working = running && Date.now() - st.mtimeMs < WORKING_MS;
  const turn = running ? { askAt: askAt || st.mtimeMs, ...(working ? {} : { stopped: true }) } : answer ? { askAt: askAt || at, text: answer, at: at || st.mtimeMs, ...(stopped && { stopped: true }) } : null;
  // Waiting on you: an open question from its ask tool, or a finished answer that ends on a question (pipe/asks.js).
  // While its turn is still going, the question sits in its own window: a message from Huddle would start a second turn.
  const w = asks.waits({ ask: ask && { text: ask.text, at: ask.at, here: running }, ended: !running && !stopped && answer ? { text: answer, at: at || st.mtimeMs } : null });
  return { ...info, name: title || (info.topic || '').replace(/\s+/g, ' ').slice(0, 40) || null, title, source: 'codex', turn, answer,
    lastActive: st.mtimeMs, state: w ? 'waiting' : working ? 'working' : 'asleep', needs: w ? w.needs : null, blocked: !!w?.blocked, asked: !!w?.asked, since: w ? w.since : 0, summary: null, jobId: null, pid: null, open: false };
}

// [{ id, name, topic, cwd, lastActive, state, source: 'codex', … }] — same shape as sessions.list(), so every caller treats them alike.
function list({ days = 30 } = {}) {
  const out = [], cutoff = Date.now() - days * 86400000;
  for (const f of files()) {
    let st; try { st = fs.statSync(f.file); } catch { continue; }
    if (st.mtimeMs < cutoff) continue;
    const e = entry(f, st); if (!e) continue;
    const { answer, ...row } = e; out.push(row);
  }
  return out.sort((a, b) => b.lastActive - a.lastActive);
}
// By id, any age: the id is in the file's name, so only that one file is read.
function find(id) {
  if (!/^[0-9a-f-]{36}$/.test(String(id || ''))) return null;
  const f = files().find(x => x.id === id); if (!f) return null;
  try { return entry(f, fs.statSync(f.file)); } catch { return null; }
}
const lastAnswer = (id) => find(id)?.answer || null;

// The whole conversation of one session, oldest first: [{ who: 'you' | 'it', text }]. Only what you typed and what it
// answered: its steps, their output and Codex's own context blocks are left out. null = not a Codex session.
function turns(id) {
  if (!/^[0-9a-f-]{36}$/.test(String(id || ''))) return null;
  const f = files().find(x => x.id === id); if (!f) return null;
  let text; try { text = readText(f.file); } catch { return null; }
  const out = []; let seen = false;
  for (const line of text.split('\n')) {
    if (line[0] !== '{' || !WANTED.test(line)) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const p = j.payload || {}, at = Date.parse(j.timestamp) || 0;
    if (j.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage') { seen = true; const t = (p.item.content || []).filter(c => c && c.type === 'text').map(c => typed(c.text)).filter(Boolean).join('\n'); if (t) out.push({ who: 'you', text: t, at }); }
    if (j.type !== 'response_item' || p.type !== 'message') continue;
    if (p.role === 'user') { const t = (p.content || []).filter(c => c && c.type === 'input_text').map(c => typed(c.text)).filter(Boolean).join('\n'); if (t) out.push({ who: 'you', text: t, at, old: true }); }
    else if (p.role === 'assistant' && (!p.phase || p.phase === 'final_answer')) { const t = textOf(p.content, 'output_text'); if (t) out.push({ who: 'it', text: t, at }); }
  }
  // Your words are written twice (as a message and as a UserMessage item); versions without the item only have the message.
  return out.filter(t => !t.old || !seen).map(({ who, text, at }) => ({ who, text, at })); // at = when it was written (0 = not known)
}

// One step of a running turn, in plain words (the `--json` events: item.started / item.completed).
function step(item) {
  if (!item) return null;
  if (item.type === 'command_execution') return 'Running ' + String(item.command || 'a command').replace(/^\S*sh -lc\s+/, '').replace(/^(['"])([\s\S]*)\1$/, '$2').replace(/\s+/g, ' ').slice(0, 70);
  if (item.type === 'file_change') return 'Changing files';
  if (item.type === 'mcp_tool_call') return `Using ${item.tool || 'a tool'}`;
  if (item.type === 'web_search') return 'Searching the web';
  if (item.type === 'agent_message') return item.phase === 'final_answer' ? 'Writing the answer' : null;
  return null;
}

// Wake a Codex session with a message and get its answer: `codex exec resume <id> - --json` in its folder (the message goes
// in on stdin, so it is never read as a flag). No id = a brand-new Codex session, started in target.cwd.
// Asked from Huddle it runs unattended: `codex exec` turns down anything that would need your approval.
// work = it may change files in its folder (Codex's workspace-write sandbox; `codex exec` alone is read-only): on for a
// session Huddle starts to do a job, and for later messages to such a session. A session of your own keeps your settings.
const WORK_MS = 60 * 60000; // a job, not a question: an hour
function wake(target, text, { run = bin(), work = !target.id, timeout = work ? WORK_MS : 15 * 60000, onStep = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['exec', ...(target.id ? ['resume', target.id] : []), '-', '--json', '--skip-git-repo-check', ...(work ? ['-c', 'sandbox_mode="workspace-write"'] : [])];
    const env = { ...process.env, HUDDLE_UNATTENDED: '1', HUDDLE_DEPTH: String(Number(process.env.HUDDLE_DEPTH || 0) + 1) };
    const p = spawn(run, args, { cwd: target.cwd && fs.existsSync(target.cwd) ? target.cwd : os.homedir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '', err = '', answer = '', said = '', failed = '', sessionId = target.id || null, done = false;
    const fail = (e) => { if (done) return; done = true; clearTimeout(timer); reject(e); };
    const timer = setTimeout(() => { p.kill(); fail(new Error('Codex didn\'t finish in time.')); }, timeout);
    p.stdin.on('error', () => {}); p.stdin.end(text);
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.type === 'thread.started' && j.thread_id) sessionId = j.thread_id;
        else if (j.type === 'turn.failed' || j.type === 'error') failed = String(j.error?.message || j.message || failed);
        else if (j.type === 'item.started' || j.type === 'item.completed') {
          const it = j.item || {};
          if (j.type === 'item.completed' && it.type === 'agent_message' && typeof it.text === 'string') { if (it.phase === 'final_answer') answer = it.text; said = it.text; }
          if (j.type === 'item.started' || it.type === 'agent_message') { const s = step(it); if (s) onStep(s); }
        }
      }
    });
    p.stderr.on('data', d => (err += d));
    p.on('error', e => fail(e.code === 'ENOENT' ? new Error('The codex command isn\'t installed on this Mac.') : e));
    p.on('close', code => {
      if (done) return;
      const why = failed || (/^Error: .*$/m.exec(err) || [''])[0] || err.trim();
      if (/Not logged in|codex login/i.test(why)) return fail(new Error('Codex is signed out on this Mac. Run `codex login` in a terminal, then ask again.'));
      if (/no rollout found/i.test(why)) return fail(new Error('Codex no longer has that session (it may have been deleted or archived).'));
      const text = (answer || said).trim();
      if (!text || failed) return fail(new Error(`codex exited ${code}: ${(why || 'no answer').slice(0, 300)}`));
      done = true; clearTimeout(timer);
      resolve({ text, sessionId });
    });
  });
}

module.exports = { list, find, lastAnswer, turns, wake, parse, bin };

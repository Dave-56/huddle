// Address book: every Claude Code session on this Mac, by name, with topic and state (working, waiting on you, open, asleep).
// Read-only scan of ~/.claude/projects/*/*.jsonl transcripts. Grok sessions (grok.js) and Codex sessions (codex.js) join the same list with source 'grok' / 'codex'.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(os.homedir(), '.claude', 'projects');
const { activity } = require('./activity');
const grok = require('./grok');
const codex = require('./codex');
const ACTIVE_MS = 2 * 60 * 1000; // touched in the last 2 min = working (only for old Claude Code versions that don't write a status)
const WAIT_MS = 10 * 1000;       // a prompt you answer right away never counts as "needs you"
const cache = new Map();          // file -> { mtimeMs, info }

// The latest turn, line by line: { askAt, doing, text, at, stopped, error }. text + at = it finished, in its own words.
// doing = its newest step. stopped = you interrupted it, or it hit an error, before it finished.
function follow(turn, j) {
  const c = j.message.content, at = Date.parse(j.timestamp) || 0;
  if (j.type === 'user') {
    if (j.isMeta || j.isCompactSummary) return turn;
    const parts = Array.isArray(c) ? c : [{ type: 'text', text: String(c || '') }];
    const said = parts.filter(x => x.type === 'text').map(x => x.text).join(' ');
    if (said.startsWith('[Request interrupted')) return { ...turn, text: null, at, stopped: true };
    if (parts.some(x => x.type === 'tool_result') || /^<(command-|local-command|bash-)/.test(said)) return turn; // a step's output, or a command you ran yourself
    return { askAt: at };
  }
  if (j.type !== 'assistant' || !Array.isArray(c)) return turn;
  if (j.isApiErrorMessage) return { ...turn, at, stopped: true, error: true };
  const tool = c.filter(x => x.type === 'tool_use').pop(), text = c.filter(x => x.type === 'text').map(x => x.text).join('\n').trim();
  if (tool) return { askAt: turn?.askAt || at, doing: activity(tool.name, tool.input) };
  if (text && j.message.stop_reason === 'end_turn') return { askAt: turn?.askAt || at, text, at };
  return turn;
}

// What you typed, from one transcript line ('' for a step's output, a command you ran, or anything Claude Code added itself).
function typed(j) {
  if (j.type !== 'user' || j.isMeta || j.isCompactSummary || j.isSidechain || !j.message) return '';
  const c = j.message.content, parts = Array.isArray(c) ? c : [{ type: 'text', text: String(c || '') }];
  if (parts.some(x => x.type === 'tool_result')) return '';
  const t = parts.filter(x => x.type === 'text').map(x => x.text).join(' ').trim();
  return /^(<|\[Request interrupted)/.test(t) ? '' : t;
}

function readInfo(file) {
  // workdir = the folder it did most of its work in (a session started in your home folder still works somewhere);
  // first = the first thing you asked it. Both say what a session is about when its name alone doesn't.
  const info = { id: path.basename(file, '.jsonl'), name: null, title: null, topic: null, cwd: null, workdir: null, first: null, headless: null, turn: null };
  const dirs = new Map(), home = os.homedir();
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  for (const line of text.split('\n')) {
    if (!line || line[0] !== '{') continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type === 'agent-name' && j.agentName) info.name = j.agentName;
    else if (j.type === 'ai-title' && j.aiTitle) info.title = j.aiTitle;
    else if (j.type === 'last-prompt' && j.lastPrompt) info.topic = j.lastPrompt;
    if (!info.cwd && j.cwd) info.cwd = j.cwd;
    if (j.cwd && !j.isSidechain) { const d = String(j.cwd).replace(/\/\.claude\/worktrees\/.*$/, ''); if (d !== home) dirs.set(d, (dirs.get(d) || 0) + 1); } // a worktree counts as its project
    if (!info.first) { const t = typed(j); if (t) info.first = t.slice(0, 2000); }
    if (j.entrypoint) info.headless = j.entrypoint === 'sdk-cli' && info.headless !== false; // only ever run by a script (`claude -p`)
    if (!j.isSidechain && j.message) info.turn = follow(info.turn, j);
  }
  info.name = info.name || info.title;
  info.workdir = [...dirs].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return info;
}

// What a live session is doing, from the status Claude Code itself writes: busy | idle | waiting (+ waitingFor).
// A background session that ended its turn on a question is idle there, but its job file says blocked + what it needs.
const WAITS = { 'permission prompt': 'Wants your permission to go on', 'input needed': 'Has a question for you' }; // 'dialog open' = a menu you opened yourself
function readJob(id) {
  if (!/^[\w-]+$/.test(id || '')) return null;
  try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'jobs', id, 'state.json'), 'utf8')); } catch { return null; }
}
// A background session stopped on a question. asked = `needs` is its real question.
const asks = (job) => ({ needs: String(job.needs || job.detail || 'Has a question for you'), blocked: true, asked: !!(job.needs || job.detail) });
// Background sessions stopped on a question whose process has gone (Claude Code puts idle ones to sleep): they hold no pid,
// so running() never sees them, yet they still wait on you. Session id → { jobId, since, name, cwd, needs, … }.
// A question older than BLOCKED_DAYS is left alone: it stays in Claude Code's own list.
const BLOCKED_DAYS = 3;
function blockedJobs() {
  const dir = path.join(os.homedir(), '.claude', 'jobs'), out = new Map(), cutoff = Date.now() - BLOCKED_DAYS * 86400000;
  let ids = []; try { ids = fs.readdirSync(dir); } catch { return out; }
  for (const id of ids) {
    if (!/^[\w-]+$/.test(id)) continue;
    let st; try { st = fs.statSync(path.join(dir, id, 'state.json')); } catch { continue; }
    if (st.mtimeMs < cutoff) continue;
    const job = readJob(id);
    if (job?.state !== 'blocked' || !job.sessionId) continue;
    out.set(job.sessionId, { jobId: id, pid: null, since: Date.parse(job.updatedAt) || st.mtimeMs, name: job.name || null, cwd: job.cwd || null, headless: false, state: 'waiting', ...asks(job) });
  }
  return out;
}
// Every session waiting on you right now: open ones (a prompt in their window, or a background one stopped on a question)
// and background ones whose process has gone. Session id → the same shape running() gives.
// Codex and Grok sessions join it (their own rows say when they wait: pipe/asks.js), marked with `source`. They hold no
// job: one whose turn is over (blocked) is answered with a plain message, one stopped in its own window is not.
function waiting() {
  const out = new Map();
  for (const [id, s] of running()) if (s.state === 'waiting') out.set(id, s);
  for (const [id, s] of blockedJobs()) if (!out.has(id) && !running.last.has(id)) out.set(id, s);
  for (const s of others()) out.set(s.id, { pid: null, jobId: null, since: s.since, name: s.name, cwd: s.cwd, headless: !!s.headless, state: 'waiting', needs: s.needs, blocked: s.blocked, asked: s.asked, source: s.source });
  return out;
}
// waiting() is asked several times a second by the menu bar; the Codex and Grok folders are walked at most once a second.
function others() {
  const now = Date.now();
  if (now - others.at >= 1000 || now < others.at) { others.at = now; others.rows = [...grok.list({ days: BLOCKED_DAYS }), ...codex.list({ days: BLOCKED_DAYS })].filter(s => s.state === 'waiting'); }
  return others.rows;
}
others.at = 0; others.rows = [];
function liveState(j) {
  const job = readJob(j.jobId);
  if (j.status === 'busy') return { state: 'working' };
  if (j.status === 'waiting') {
    const w = WAITS[j.waitingFor];
    if (!w) return { state: 'open' };
    return Date.now() - (j.statusUpdatedAt || 0) < WAIT_MS ? { state: 'working' } : { state: 'waiting', needs: w };
  }
  if (j.status !== 'idle') return { state: null }; // not written: the caller guesses from the transcript's age
  if (job?.state === 'blocked') return { state: 'waiting', ...asks(job) };
  return { state: 'open', summary: job?.state === 'done' && job.detail ? String(job.detail) : null }; // Claude Code's own one-line summary of what a background session did
}

// Sessions open right now: ~/.claude/sessions/<pid>.json whose pid is alive. (Never read the .key files.)
function running() {
  const dir = path.join(os.homedir(), '.claude', 'sessions');
  const out = new Map();
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)); } catch { return out; }
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!j.sessionId || !j.pid) continue;
      try { process.kill(j.pid, 0); } catch { continue; } // pid gone = stale file
      out.set(j.sessionId, { pid: j.pid, jobId: /^[\w-]+$/.test(j.jobId || '') ? j.jobId : null, since: j.statusUpdatedAt || 0, name: j.name || null, cwd: j.cwd, headless: j.entrypoint === 'sdk-cli', ...liveState(j) }); // headless = `claude -p`, e.g. Huddle's own runs
    } catch {}
  }
  return (running.last = out);
}
running.last = new Map();

function list({ includeUnnamed = false, days = 30, all = false } = {}) {
  const out = [];
  const live = running(), asleep = blockedJobs();
  const cutoff = Date.now() - days * 86400000;
  for (const g of [...grok.list({ days }), ...codex.list({ days })]) if (g.name || includeUnnamed) out.push(g);
  let dirs = [];
  try { dirs = fs.readdirSync(ROOT); } catch {}
  for (const d of dirs) {
    if (d.includes('-T-huddle-')) continue; // Huddle's own throwaway buddy dirs
    let files = [];
    try { files = fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const file = path.join(ROOT, d, f);
      let st; try { st = fs.statSync(file); } catch { continue; }
      if (st.mtimeMs < cutoff) continue;
      let c = cache.get(file);
      if (!c || c.mtimeMs !== st.mtimeMs) { c = { mtimeMs: st.mtimeMs, info: readInfo(file) }; cache.set(file, c); }
      if (!c.info || !c.info.cwd) continue;
      const lv = live.get(c.info.id) || asleep.get(c.info.id); // a background session asleep on a question still waits on you
      const name = lv?.name || c.info.name;
      if (!name && !includeUnnamed) continue;
      // open = a live Claude Code process holds it (never wake these: it splits the session)
      const state = lv ? lv.state || (Date.now() - st.mtimeMs < ACTIVE_MS ? 'working' : 'open') : 'asleep';
      out.push({ ...c.info, source: 'claude', name, lastActive: st.mtimeMs, state, needs: lv?.needs || null, blocked: !!lv?.blocked, summary: lv?.summary || null, jobId: lv?.jobId || null, pid: lv?.pid || null, open: !!lv?.pid });
    }
  }
  out.sort((a, b) => b.lastActive - a.lastActive);
  if (all) return out;
  // One row per name: Huddle's own copies (it answers through a copy when a session is open) are hidden, and
  // same-name sessions (copies, or the same work before /clear) show once: the open one, else the newest.
  let copies = new Set(), tidied = new Map();
  try { copies = new Set(require('./mailbox').all().filter(m => m.viaCopy && m.resumedAs).map(m => m.resumedAs)); } catch {}
  try { tidied = require('./cleanup').cleaned(); } catch {} // sessions you cleaned up (pipe/cleanup.js) stay off the list until they work again
  const byName = new Map();
  for (const x of out) {
    if (copies.has(x.id) && !x.open) continue;
    if (tidied.has(x.id) && x.lastActive <= tidied.get(x.id) && !x.open) continue;
    const k = String(x.name || x.id).toLowerCase(), have = byName.get(k);
    if (!have || (x.open && !have.open)) byName.set(k, x);
  }
  return out.filter(x => byName.get(String(x.name || x.id).toLowerCase()) === x);
}

// Match a spoken/typed name to sessions. Exact > all words > some words; ties ranked by recency.
function resolve(query) {
  const q = query.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const scored = list().map(s => {
    const hay = `${s.name || ''} ${s.title || ''}`.toLowerCase();
    const exact = (s.name || '').toLowerCase() === query.toLowerCase();
    const hits = q.filter(w => hay.includes(w)).length;
    return { s, score: exact ? 1000 : (hits === q.length ? 100 + hits : hits) };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || b.s.lastActive - a.s.lastActive);
  if (!scored.length) return { match: null, candidates: [] };
  const top = scored[0].score;
  const tied = scored.filter(x => x.score === top).map(x => x.s);
  return { match: tied.length === 1 && top >= 100 ? tied[0] : null, candidates: scored.slice(0, 5).map(x => x.s) };
}

// Rename a session the way Claude Code's /rename does: append title records to its transcript.
// Only for sessions not open right now (an open one keeps its own name in memory; rename it there with /rename).
function rename(sessionId, name) {
  if (grok.find(sessionId) || codex.find(sessionId)) return false; // Grok and Codex name their own sessions
  for (const d of fs.readdirSync(ROOT)) {
    const f = path.join(ROOT, d, sessionId + '.jsonl');
    if (!fs.existsSync(f)) continue;
    fs.appendFileSync(f, JSON.stringify({ type: 'custom-title', customTitle: name, sessionId }) + '\n' + JSON.stringify({ type: 'agent-name', agentName: name, sessionId }) + '\n');
    cache.delete(f);
    return true;
  }
  return false;
}

// A session's latest answer (its last text reply), read from the transcript: no need to wake it.
function lastAnswer(sessionId) {
  const g = grok.lastAnswer(sessionId) || codex.lastAnswer(sessionId); if (g) return g;
  for (const d of fs.readdirSync(ROOT)) {
    const f = path.join(ROOT, d, sessionId + '.jsonl');
    if (!fs.existsSync(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"assistant"')) continue;
      let j; try { j = JSON.parse(lines[i]); } catch { continue; }
      if (j.type !== 'assistant' || j.isSidechain || !Array.isArray(j.message?.content)) continue;
      const t = j.message.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
      if (t) return t;
    }
  }
  return null;
}

// The whole conversation of a Claude Code session, oldest first: [{ who: 'you' | 'it', text }]. Only what you typed and
// what it wrote back: its steps, their output, commands you ran and anything Claude Code added itself are left out.
function turns(id) {
  if (!/^[\w-]+$/.test(String(id || ''))) return null;
  let dirs = []; try { dirs = fs.readdirSync(ROOT); } catch { return null; }
  const file = dirs.map(d => path.join(ROOT, d, id + '.jsonl')).find(f => fs.existsSync(f));
  if (!file) return null;
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line || line[0] !== '{') continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.isSidechain || !j.message) continue;
    const you = typed(j);
    if (you) { out.push({ who: 'you', text: you }); continue; }
    if (j.type !== 'assistant' || j.isApiErrorMessage || !Array.isArray(j.message.content)) continue;
    const t = j.message.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    if (!t) continue;
    const prev = out[out.length - 1];
    if (prev?.who === 'it') prev.text += '\n' + t; else out.push({ who: 'it', text: t }); // what it wrote between steps is one message
  }
  return out;
}

// The same conversation with times, for the row's view in the menu bar: the newest `last` messages, oldest first.
//   → { items: [{ who: 'you' | 'it', text, at, done?, via?, from? }], earlier } or null when no session has that id.
// One answer per turn: its last words. The short notes it wrote between steps are left out; anything long it wrote on the way
// (a report, then more steps, then "done") is kept above them. done = it ended its turn on those words.
// A message another session sent through Huddle arrives wrapped; the wrapper is taken off: via = true, from = that session.
const WRAP = /^Message from the (?:Claude Code|Grok|Codex) session "([^"]*)" \(folder [^)]*\), delivered by Huddle:\s*\n\n([\s\S]*?)(?:\n\nReply directly and concisely[\s\S]*)?$/;
const NOTE = 600; // shorter than this, written before a step = a note, not part of the answer
const lines = { file: null, mtimeMs: 0, all: null }; // the last one read: the open row is asked for again on every tick
function timeline(id, { last = 6 } = {}) {
  const cut = (all) => ({ items: all.slice(-last), earlier: Math.max(0, all.length - last) });
  const other = grok.turns(id) || codex.turns(id);
  if (other) return cut(other.map(t => ({ at: 0, ...t, done: t.who === 'it' })));
  if (!/^[\w-]+$/.test(String(id || ''))) return null;
  let dirs = []; try { dirs = fs.readdirSync(ROOT); } catch { return null; }
  const file = dirs.map(d => path.join(ROOT, d, id + '.jsonl')).find(f => fs.existsSync(f));
  if (!file) return null;
  let st; try { st = fs.statSync(file); } catch { return null; }
  if (lines.file === file && lines.mtimeMs === st.mtimeMs) return cut(lines.all);
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line || line[0] !== '{') continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.isSidechain || !j.message) continue;
    const at = Date.parse(j.timestamp) || 0, you = typed(j);
    if (you) { const w = WRAP.exec(you); out.push(w ? { who: 'you', text: w[2].trim(), at, via: true, from: w[1] === 'You (menu bar)' ? null : w[1] } : { who: 'you', text: you, at }); continue; }
    if (j.type !== 'assistant' || j.isApiErrorMessage || !Array.isArray(j.message.content)) continue;
    const t = j.message.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    if (!t) continue;
    const prev = out[out.length - 1], done = j.message.stop_reason === 'end_turn';
    if (prev?.who === 'it') Object.assign(prev, { text: prev.long ? prev.text + '\n\n' + t : t, long: prev.long || t.length >= NOTE, at, done }); else out.push({ who: 'it', text: t, long: t.length >= NOTE, at, done });
  }
  Object.assign(lines, { file, mtimeMs: st.mtimeMs, all: out });
  return cut(out);
}

// The full conversation of any session (Claude Code, Codex or Grok) by id, as plain lines to read: "You: …" / "It: …".
// A long one comes in parts: part 1 = your first request + the newest messages (about `max` characters), part 2 = the
// ones before those, and so on. → { text, messages, part, parts } or null when no session has that id.
function conversation(id, { max = 40000, part = 1 } = {}) {
  const all = grok.turns(id) || codex.turns(id) || turns(id);
  return all ? paged(all, { max, part }) : null;
}
// The same, for any list of [{ who: 'you' | 'it', text }] (a chat in the browser is read this way too: pipe/history.js).
function paged(all, { max = 40000, part = 1 } = {}) {
  const cap = Math.max(200, Math.floor(max / 4)); // one huge message never takes the whole part: its start and its end are kept
  const clip = (t) => t.length <= cap ? t : `${t.slice(0, cap / 2)}\n[… ${t.length - cap} characters left out …]\n${t.slice(-cap / 2)}`;
  const said = all.map(t => `${t.who === 'you' ? 'You' : 'It'}: ${clip(t.text)}`);
  const parts = []; let cur = [], size = 0;
  for (let i = said.length - 1; i >= 0; i--) {
    if (cur.length && size + said[i].length > max) { parts.push(cur); cur = []; size = 0; }
    cur.unshift(i); size += said[i].length;
  }
  if (cur.length) parts.push(cur);
  const n = Math.min(Math.max(1, Math.floor(Number(part)) || 1), Math.max(1, parts.length)), mine = parts[n - 1] || [];
  const head = [`${all.length} messages${parts.length > 1 ? `, part ${n} of ${parts.length} (part 1 is the newest)` : ''}.`];
  if (mine.length && mine[0] > 0) {
    if (n === 1) head.push(`First request, ${said[0]}`);
    head.push(`[${mine[0]} older messages are in part ${n + 1}${n + 1 < parts.length ? ' and after' : ''}]`);
  }
  return { text: [...head, ...mine.map(i => said[i])].join('\n\n'), messages: all.length, part: n, parts: Math.max(1, parts.length) };
}

module.exports = { list, resolve, running, waiting, rename, lastAnswer, conversation, paged, timeline };

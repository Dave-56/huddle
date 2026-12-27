// Grok sessions on this Mac (the `grok` CLI / Grok Build): listed beside Claude Code sessions, and woken the same way.
// Read-only scan of ~/.grok/sessions/<url-encoded folder>/<session id>/summary.json (+ updates.jsonl for what was said).
// Never reads ~/.grok/auth.json. Waking = `grok -p <text> --resume <id>`: Grok's own headless resume, full memory.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = () => process.env.GROK_HOME || path.join(os.homedir(), '.grok');
const root = () => path.join(home(), 'sessions');
const bin = () => { const b = path.join(home(), 'bin', 'grok'); return fs.existsSync(b) ? b : 'grok'; };
const ACTIVE_MS = 2 * 60 * 1000; // touched in the last 2 min = working (Grok writes no "open" marker Huddle can read)
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const when = (v) => (typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v)) || 0;
const decode = (d) => { try { return decodeURIComponent(d); } catch { return d; } };

// Text out of one ACP content value: a string, { text }, { content: … } or a list of those.
const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map(textOf).join('') : c && typeof c === 'object' ? (typeof c.text === 'string' ? c.text : textOf(c.content)) : '';
// updates.jsonl is the ACP update stream: user_message_chunk / agent_message_chunk lines (the reply arrives in pieces).
// → every piece of text in order: [{ who: 'you' | 'it', text }]
function pieces(dir) {
  let text; try { text = fs.readFileSync(path.join(dir, 'updates.jsonl'), 'utf8'); } catch { return []; }
  const out = []; let cur = null;
  for (const line of text.split('\n')) {
    if (line[0] !== '{') continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const u = j.update || j.params?.update || j;
    const kind = u.sessionUpdate || u.type || '';
    const who = /^user_message/.test(kind) ? 'you' : /^agent_message/.test(kind) ? 'it' : null;
    if (!who) { if (/tool_call/.test(kind)) cur = null; continue; } // a step between two pieces of text starts a new piece
    const t = textOf(u.content ?? u.text);
    if (cur === who) out[out.length - 1].text += t; else out.push({ who, text: t });
    cur = who;
  }
  return out;
}
// → { topic: your last prompt, answer: its last reply }
function said(dir) {
  const p = pieces(dir), last = (who) => (p.filter(x => x.who === who).pop()?.text || '').trim();
  return { topic: last('you'), answer: last('it') };
}
// The whole conversation of one session, oldest first: [{ who: 'you' | 'it', text }]. null = not a Grok session.
function turns(id) {
  if (!/^[\w-]+$/.test(String(id || ''))) return null;
  let dirs = []; try { dirs = fs.readdirSync(root()); } catch { return null; }
  for (const d of dirs) {
    const dir = path.join(root(), d, id);
    if (fs.existsSync(path.join(dir, 'summary.json'))) return pieces(dir).map(x => ({ who: x.who, text: x.text.trim() })).filter(x => x.text);
  }
  return null;
}

const cache = new Map(); // dir -> { mtimeMs, info }
// [{ id, name, topic, cwd, lastActive, state, source: 'grok', … }] — same shape as sessions.list(), so every caller treats them alike.
function list({ days = 30 } = {}) {
  const out = [], cutoff = Date.now() - days * 86400000;
  let dirs = []; try { dirs = fs.readdirSync(root()); } catch { return out; }
  for (const d of dirs) {
    let ids = []; try { ids = fs.readdirSync(path.join(root(), d)); } catch { continue; }
    for (const id of ids) {
      const dir = path.join(root(), d, id);
      let st; try { st = fs.statSync(path.join(dir, 'summary.json')); } catch { continue; }
      let up = st.mtimeMs; try { up = Math.max(up, fs.statSync(path.join(dir, 'updates.jsonl')).mtimeMs); } catch {}
      let c = cache.get(dir);
      if (!c || c.mtimeMs !== up) {
        const s = json(path.join(dir, 'summary.json')) || {}, t = said(dir);
        c = { mtimeMs: up, info: { id, name: s.title || s.generated_title || s.session_title || null, title: s.generated_title || s.title || null, topic: t.topic || null, cwd: s.cwd || s.source_workspace_dir || decode(d), answer: t.answer || null, parent: s.parent_session_id || null, at: when(s.last_active_at || s.updated_at) } };
        cache.set(dir, c);
      }
      const lastActive = Math.max(up, c.info.at);
      if (lastActive < cutoff || c.info.parent) continue; // a subagent's or restored copy's session isn't one of yours
      const { answer, parent, at, ...info } = c.info;
      out.push({ ...info, name: info.name || (info.topic || '').replace(/\s+/g, ' ').slice(0, 40) || null, source: 'grok', headless: null, turn: answer ? { askAt: lastActive, text: answer, at: lastActive } : null,
        lastActive, state: Date.now() - up < ACTIVE_MS ? 'working' : 'asleep', needs: null, blocked: false, summary: null, jobId: null, pid: null, open: false });
    }
  }
  return out.sort((a, b) => b.lastActive - a.lastActive);
}
const find = (id) => (id && list({ days: 3650 }).find(s => s.id === id)) || null;
function lastAnswer(id) {
  const s = find(id); if (!s) return null;
  return s.turn?.text || null;
}

// Wake a Grok session with a message and get its answer: `grok -p … --resume <id> --output-format json` in its folder.
// No id = a brand-new Grok session. Asked from Huddle it runs unattended, so it may only use tools Grok allows without asking.
function wake(target, text, { run = bin(), timeout = 15 * 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-p', text, ...(target.id ? ['--resume', target.id] : []), '--output-format', 'json'];
    const env = { ...process.env, HUDDLE_UNATTENDED: '1', HUDDLE_DEPTH: String(Number(process.env.HUDDLE_DEPTH || 0) + 1) };
    const p = spawn(run, args, { cwd: target.cwd && fs.existsSync(target.cwd) ? target.cwd : os.homedir(), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('Grok didn\'t finish in time.')); }, timeout);
    // Signed out, Grok prints a sign-in link and waits for the browser: nobody is there, so stop and say so.
    const signin = () => { if (/Open this URL to sign in|Signing in with Grok/i.test(out + err)) { p.kill(); clearTimeout(timer); reject(new Error('Grok is signed out on this Mac. Run `grok login` in a terminal, then ask again.')); } };
    p.stdout.on('data', d => { out += d; signin(); });
    p.stderr.on('data', d => { err += d; signin(); });
    p.on('error', e => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error('The grok command isn\'t installed on this Mac.') : e); });
    p.on('close', code => {
      clearTimeout(timer);
      // The JSON object is the last thing printed; notices ("A new version is available") can come before it.
      let j = null; const i = out.lastIndexOf('\n{') >= 0 ? out.lastIndexOf('\n{') + 1 : out.indexOf('{');
      if (i >= 0) { try { j = JSON.parse(out.slice(i)); } catch {} }
      if (!j || typeof j.text !== 'string') return reject(new Error(`grok exited ${code}: ${(err || out).trim().slice(0, 300)}`));
      if (code !== 0 && !j.text) return reject(new Error(`grok exited ${code}: ${err.trim().slice(0, 300)}`));
      resolve({ text: j.text.trim(), sessionId: j.sessionId || target.id });
    });
  });
}

module.exports = { list, find, lastAnswer, turns, wake, said };

// Delivers one queued message: wakes the target session from disk with the message,
// stores the reply in the mailbox, and posts a macOS notification.
// usage: node deliver.js <messageId>   (spawned detached by the MCP server)
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mailbox = require('./mailbox');
const { activity } = require('./activity');
const { DECIDE_ASK, splitDecide } = require('./decide');

process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');

function notify(title, body) {
  if (process.env.HUDDLE_QUIET) return; // the menu-bar app posts its own (clickable, spoken) notification
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').slice(0, 200);
  execFile('osascript', ['-e', `display notification "${esc(body)}" with title "${esc(title)}"`], () => {});
}

// A brand-new session names itself: first line of its reply is "Title: …", which Huddle strips and saves.
// Huddle reads answers aloud. The reply opens with one spoken line; the card keeps the full answer.
// The user LISTENS instead of reading, so the spoken part must stand on its own.
const SAY_ASK = 'The user listens to your reply instead of reading it. Start with "Say:" and then a spoken answer of 40-80 words that stands on its own: the answer first, the numbers or names that matter, and what happens next. Write it the way you would say it out loud to a colleague: plain words, full sentences, no lists, tables, symbols, links, or notes about what you checked. Then a blank line, then the full answer for the record.';
const TITLE_ASK = 'This session was just started from Huddle (voice). Begin your reply with one line "Title: <3-5 word name for this session, plain words>", then a blank line, then your answer.';

function wake(target, text, fork, onStep = () => {}) {
  return new Promise((resolve, reject) => {
    // stream-json: one JSON event per line, so each tool call shows up live; the last line is the result.
    const args = ['-p', text, ...(target.id ? ['--resume', target.id] : ['--name', target.name, '--append-system-prompt', TITLE_ASK + ' ' + SAY_ASK + ' ' + DECIDE_ASK]), '--output-format', 'stream-json', '--verbose', ...(fork ? ['--fork-session'] : [])];
    // Drop inherited CLAUDE* vars: otherwise the woken session takes the parent's title and may stop saving its transcript.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
    // The woken session runs unattended (no one to confirm its own huddle_ask) and one level deeper (stops ask loops).
    env.HUDDLE_UNATTENDED = '1'; env.HUDDLE_DEPTH = String(Number(process.env.HUDDLE_DEPTH || 0) + 1);
    const p = spawn('claude', args, { cwd: target.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', err = '', result = null;
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.type === 'result') result = j;
        else if (j.type === 'assistant' && Array.isArray(j.message?.content)) {
          const tools = j.message.content.filter(c => c.type === 'tool_use');
          if (tools.length) onStep(activity(tools[tools.length - 1].name, tools[tools.length - 1].input));
          else if (j.message.content.some(c => c.type === 'text')) onStep('Writing the answer');
        }
      }
    });
    p.stderr.on('data', d => (err += d));
    p.on('error', reject);
    p.on('close', code => {
      const j = result;
      if (!j) return reject(new Error(`claude exited ${code}: ${(err || buf).slice(0, 300)}`));
      if (j.is_error) return reject(new Error(String(j.result || 'error').slice(0, 300)));
      resolve({ text: String(j.result || '').trim(), sessionId: j.session_id });
    });
  });
}

// "Say: …" first line → what Huddle speaks. No Say line: the "result:" line, else the first two sentences. Never tables or lists.
function splitSay(text) {
  const m = /^\s*\**Say:?\**:?\s*([\s\S]+?)\s*(\n\s*\n|$)/i.exec(text); // the spoken part runs to the first blank line
  if (m) return { say: m[1].trim(), text: text.slice(m[0].length).trim() || m[1].trim() };
  const res = /^\s*result:\s*(.+)$/im.exec(text);
  if (res) return { say: res[1].trim(), text };
  const prose = text.split('\n').filter(l => l.trim() && !/^\s*([|│┌├└]|[-*•]\s|\d+[.)]\s|#|sources?:)/i.test(l)).join(' ');
  // no Say part: the first few plain sentences, up to ~80 words
  const out = []; for (const s of prose.match(/[^.!?]+[.!?]+/g) || [prose]) { if (out.join(' ').split(/\s+/).length > 60) break; out.push(s.trim()); }
  return { say: out.join(' '), text };
}

function splitTitle(text) {
  const m = /^\s*\**Title:?\**:?\s*(.+?)\s*(\n|$)/i.exec(text);
  if (!m) return { title: null, text };
  const title = m[1].replace(/[*"`]/g, '').replace(/[.!?]+$/, '').trim().slice(0, 60);
  return { title: title || null, text: text.slice(m[0].length).trim() };
}

(async () => {
  const id = process.argv[2];
  const m = mailbox.get(id);
  if (!m || !['queued', 'held'].includes(m.status)) return;
  // Never resume an open session in place (it splits it). Ask a copy instead: same memory, original untouched.
  const grok = require('./grok'), codex = require('./codex');
  const isGrok = m.to.source === 'grok' || (m.to.source !== 'codex' && !!grok.find(m.to.id)); // a Grok session: woken with Grok's own headless resume
  const isCodex = !isGrok && (m.to.source === 'codex' || !!codex.find(m.to.id)); // a Codex session: `codex exec resume`
  const sessions = require('./sessions'), inplace = require('./inplace');
  const open = !isGrok && !isCodex && !!m.to.id && sessions.running().has(m.to.id);
  // Open background session in a project folder: the session itself gets it (inplace.js). Otherwise (a terminal-window
  // session, or one that lives in your home folder) Claude Code gives no way in, so a copy answers and the session is told.
  const same = open && inplace.can(sessions.running().get(m.to.id));
  const fork = open && !same;
  mailbox.update(id, { status: 'waking', startedAt: new Date().toISOString() });
  // No id = start a brand-new session: the words go in as-is, like typing them into a fresh `claude`.
  // Codex has no system prompt to add to, so how to reply (spoken line first, a choice as a "Decide:" line) rides under your words.
  // The session itself shows the message as yours, so from the menu bar it is your words and nothing else.
  const prompt = same && m.from.name === 'You (menu bar)' ? m.text : !m.to.id ? (isCodex ? `${m.text}\n\n<huddle>\nThis session was started for the user by Huddle, a voice app; nobody is at the keyboard. Do the work in this folder. If you cannot go on without the user's answer, stop and ask. ${SAY_ASK} ${DECIDE_ASK}\n</huddle>` : m.text) : [
    `Message from the ${{ grok: 'Grok', codex: 'Codex' }[m.from.source] || 'Claude Code'} session "${m.from.name}" (folder ${m.from.cwd}), delivered by Huddle:`,
    '', m.text, '',
    'Reply directly and concisely, in plain English, with sources if you used any. Your reply is sent back to that session automatically; do not try to message it yourself.',
    ...(m.from.name === 'You (menu bar)' ? ['', m.team ? SAY_ASK : SAY_ASK + ' ' + DECIDE_ASK] : []),
  ].join('\n');
  try {
    let lastStep = '';
    const onStep = (step) => { if (step !== lastStep) { lastStep = step; mailbox.update(id, { activity: step }); } };
    if (isGrok || isCodex) mailbox.update(id, { activity: `${isGrok ? 'Grok' : 'Codex'} is answering` });
    const r = same ? await inplace.deliver(m.to.id, prompt, { state: (id) => sessions.running().get(id), onStep }) : isGrok ? await grok.wake(m.to, prompt) : isCodex ? await codex.wake(m.to, prompt, { onStep, work: !m.to.id || !!codex.find(m.to.id)?.headless }) : await wake(m.to, prompt, fork, onStep);
    let to = m.to.id ? m.to : { ...m.to, id: r.sessionId }; // a new session now has a real id (Reply / Open work on it)
    if (!m.to.id) { const t = splitTitle(r.text); r.text = t.text; if (t.title && require('./sessions').rename(r.sessionId, t.title)) to = { ...to, name: t.title }; }
    const d = splitDecide(r.text), s = splitSay(d.text); r.text = s.text;
    mailbox.update(id, { to, activity: null, status: 'answered', reply: r.text, say: s.say, ...(d.decide && !m.team && { decide: d.decide }), answeredAt: new Date().toISOString(), resumedAs: r.sessionId, viaCopy: fork, sameSession: same });
    if (fork) require('./copies').leave(m, r.text); // the open session learns what its copy was asked and did
    notify(`${to.name} answered`, r.text.replace(/\s+/g, ' '));
  } catch (e) {
    mailbox.update(id, { status: 'failed', error: String(e.message || e) });
    notify(`Couldn't reach ${m.to.name}`, 'Message kept in Huddle. ' + String(e.message || e));
  }
})();

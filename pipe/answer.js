// Your answer to a Claude Code background session that stopped on a question, sent from outside its window.
// Claude Code has no command that types into a running background session, so this is its own documented way to carry
// one on: stop it (the conversation is kept), then continue the SAME session in the background with your answer as the
// next message: `claude stop <job>` + `claude --bg --resume <session id> "<answer>"`. Same session, same job id.
// Checked on Claude Code 2.1.355 with a throwaway session (asked "Red or blue?", got "blue", replied "CHOSEN blue").
// Only ever done to a session that is stopped on a question right now: a working one is never touched.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');
const stateOf = (jobId) => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'jobs', jobId, 'state.json'), 'utf8')); } catch { return null; } };
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function claude(args, cwd) {
  // Drop inherited CLAUDE* vars, as the deliverer does: the session must not take this process's own title or job.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
  return new Promise((resolve, reject) => execFile('claude', args, { cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(), env, timeout: 60000 },
    (e, out, err) => e && e.code === 'ENOENT' ? reject(new Error('The claude command isn\'t installed on this Mac.')) : resolve({ code: e ? e.code || 1 : 0, out: String(out) + String(err) })));
}

// A session that lives in your home folder cannot be started from here at all. Claude Code checks trust on the SESSION'S
// OWN folder (wherever this command is run from), trusts the home folder "one session at a time", and only asks for that
// in a real terminal window: `claude attach <job>` shows "Trust this folder?" and a person has to choose Yes.
// So for those, Claude Code keeps your answer ("saved, delivered when the session next starts") and the caller opens that
// window. Checked on Claude Code 2.1.356 with a throwaway session; running from a trusted folder or --add-dir ~ changes nothing.
// s = { id: session id, jobId, pid } → { jobId } once the session is running again with your answer, or
// { jobId, queued: true } when Claude Code kept your answer but will only start the session in a terminal window (home folder).
// resting: also a session whose turn simply ended (`done`), not only one stopped on a question (inplace.js).
async function answerJob(s, text, { resting = false } = {}) {
  text = String(text || '').trim();
  if (!text) throw new Error('Nothing to send.');
  if (!/^[\w-]+$/.test(s.jobId || '') || !/^[\w-]+$/.test(s.id || '')) throw new Error('That is not a background session.');
  const st = stateOf(s.jobId);
  if (!st || !(st.state === 'blocked' || (resting && st.state === 'done'))) throw new Error(resting ? 'It started working again before your message could be handed over.' : 'It is no longer waiting on that question.');
  if (alive(s.pid)) {
    const r = await claude(['stop', s.jobId], st.cwd);
    if (r.code) throw new Error(`Couldn't pause it to hand over your answer: ${r.out.trim().slice(0, 160)}`);
    for (let i = 0; i < 40 && alive(s.pid); i++) await sleep(250);
    if (alive(s.pid)) throw new Error('It didn\'t pause in time. Your answer was not sent.');
  }
  const r = await claude(['--bg', '--resume', s.id, text], st.cwd);
  const m = /backgrounded · (\w+)/.exec(r.out);
  // Not started, but not lost: Claude Code keeps the message on the session and hands it over when the session next starts.
  if (!m && /message is saved and will be delivered/i.test(r.out)) return { jobId: s.jobId, queued: true };
  if (r.code || !m) throw new Error(`Couldn't send your answer: ${r.out.trim().slice(0, 200) || 'claude gave no reply'}`);
  // A different id = Claude Code started a copy (the session was running after all). Say so: the original still waits.
  if (m[1] !== s.jobId) throw new Error(`Claude Code answered through a copy (${m[1]}), not the session itself. Open it to check.`);
  return { jobId: m[1] };
}

module.exports = { answerJob };

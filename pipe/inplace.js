// A message for a Claude Code BACKGROUND session whose process is alive goes to the session itself, not a copy:
// wait until its turn has ended, then `claude stop <job>` + `claude --bg --resume <session id> "<message>"` (answer.js).
// Same session, same job id: the message and the answer are in its own conversation, where you can see them.
// Checked on Claude Code 2.1.358 with a throwaway session resting as `done`: without the stop, Claude Code starts a
// copy; with it, the same session wakes ("woke session … with its saved options") and answers from its own memory.
// NOT possible for a session that lives in your home folder: Claude Code trusts the home folder one session at a time
// and only starts such a session from a terminal window. Those are still answered by a copy (deliver.js + copies.js).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { answerJob } = require('./answer');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJob = (id) => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'jobs', id, 'state.json'), 'utf8')); } catch { return null; } };
const transcript = (id) => { const root = path.join(os.homedir(), '.claude', 'projects'); try { for (const d of fs.readdirSync(root)) { const f = path.join(root, d, id + '.jsonl'); if (fs.existsSync(f)) return f; } } catch {} return null; };

// live = the session's entry from sessions.running(). True when Claude Code will carry this session on from outside.
function can(live) {
  if (!live?.jobId || live.headless) return false;
  const job = readJob(live.jobId);
  return !!job && !!job.cwd && path.resolve(job.cwd) !== path.resolve(os.homedir());
}

// The session's answer to a message sent at `since` (ms): its last finished reply written after that, or null.
function answerSince(id, since) {
  const f = transcript(id); if (!f) return null;
  let lines; try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { return null; }
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"assistant"')) continue;
    let j; try { j = JSON.parse(lines[i]); } catch { continue; }
    if (j.type !== 'assistant' || j.isSidechain || !Array.isArray(j.message?.content)) continue;
    if (Date.parse(j.timestamp) <= since) return null;
    const t = j.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    if (t && j.message.stop_reason === 'end_turn') return t;
    return null; // its newest line is a step: still working
  }
  return null;
}

// → { text, sessionId } once the session itself has answered. Throws with a sentence a person can be told.
// state(id) = sessions.running().get(id); passed in so a test can stand in for it.
async function deliver(id, text, { state, onStep = () => {}, restMs = 15 * 60000, answerMs = 60 * 60000, tick = 1500 } = {}) {
  let live = state(id), waited = false;
  for (const end = Date.now() + restMs; live?.state === 'working'; live = state(id)) { // never interrupt a turn: hand it over when the turn ends
    if (Date.now() > end) throw new Error('It is still working, so your message was not sent. Send it again when it has finished.');
    if (!waited) { waited = true; onStep('Waiting for it to finish what it is doing'); }
    await sleep(tick);
  }
  if (!live?.jobId) throw new Error('It was closed before your message could be handed over. Send it again.');
  if (live.state === 'waiting' && !live.blocked) throw new Error('It is waiting on a prompt in its own window. Open the session and answer there.');
  onStep('Handing your message to the session itself');
  const since = Date.now();
  const r = await answerJob({ id, jobId: live.jobId, pid: live.pid }, text, { resting: true });
  if (r.queued) throw new Error('Claude Code kept your message on the session but will only start it from a terminal window. Open the session.');
  onStep('Working on it in its own window');
  for (const end = Date.now() + answerMs; Date.now() < end; await sleep(tick)) {
    if (state(id)?.state === 'working') continue;
    const a = answerSince(id, since);
    if (a) return { text: a, sessionId: id };
    const job = readJob(live.jobId);
    if (!state(id) && job && !['working', 'running'].includes(job.state) && Date.now() - since > 20000) break; // it stopped without a reply
  }
  throw new Error('It has your message but has not answered yet. Open the session to see where it is.');
}

module.exports = { can, deliver, answerSince };

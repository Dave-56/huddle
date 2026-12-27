// Tidying up after a session that is finished: Huddle asks you once, and on yes hands it to Claude Code's own command.
//
//   finished()  Claude Code background sessions that are done, have been quiet for an hour, and whose working copy
//               (git worktree) has nothing left to lose: no unsaved changes, and every commit is already in the
//               project's main branch. Read-only: nothing is fetched, changed or started.
//   remove(c)   `claude rm <id>`: Claude Code takes the session off its list and deletes its working copy, and refuses
//               by itself when that is not safe. The conversation is kept (`claude --resume` still lists it).
//   keep(c)     you said no: it is not asked about again, unless the session does more work.
//
// What you answered is kept in ~/Huddle/cleanup.json. A session you cleaned up also leaves Huddle's own list.
// Not here yet: sessions with no working copy (nothing says they are finished), and Codex or Grok sessions.
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');
const FILE = () => path.join(process.env.HUDDLE_HOME || path.join(os.homedir(), 'Huddle'), 'cleanup.json');
const JOBS = () => path.join(os.homedir(), '.claude', 'jobs');
const QUIET_MS = 60 * 60000; // done for an hour: you have most likely moved on
const CHECK_MS = 60000;      // git is asked at most once a minute

function load() { try { return JSON.parse(fs.readFileSync(FILE(), 'utf8')); } catch { return {}; } }
function save(all) { const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(all, null, 1)); fs.renameSync(f + '.tmp', f); }
function mark(c, did) { const all = load(); all[c.id] = { did, at: Date.now(), name: c.name }; save(all); cache = null; }

// git in that folder → what it printed, or null when it failed.
const git = (dir, ...args) => { try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim(); } catch { return null; } };
// Nothing in this working copy can be lost: no changed or new files, and its commits are all in the main branch
// (as this Mac last saw it; nothing is fetched).
function safe(dir) {
  if (git(dir, 'status', '--porcelain') !== '') return false;
  const main = git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  return !!main && git(dir, 'merge-base', '--is-ancestor', 'HEAD', main) !== null;
}

let cache = null; // { at, list }
// → [{ id: session id, jobId, name, dir: its working copy, branch, since: when it finished }], longest finished first.
function finished({ now = Date.now(), quiet = QUIET_MS, fresh = false } = {}) {
  if (cache && !fresh && now - cache.at < CHECK_MS) return cache.list;
  const answered = load(), list = [];
  let ids = []; try { ids = fs.readdirSync(JOBS()); } catch {}
  for (const jobId of ids) {
    if (!/^[\w-]+$/.test(jobId)) continue;
    let j; try { j = JSON.parse(fs.readFileSync(path.join(JOBS(), jobId, 'state.json'), 'utf8')); } catch { continue; }
    const since = Date.parse(j.updatedAt) || 0;
    if (j.state !== 'done' || !j.sessionId || !j.worktreePath || now - since < quiet) continue;
    if (answered[j.sessionId] && answered[j.sessionId].at >= since) continue; // already answered, and it has not worked since
    if (!fs.existsSync(j.worktreePath) || !safe(j.worktreePath)) continue;
    list.push({ id: j.sessionId, jobId, name: j.name || 'A session', dir: j.worktreePath, branch: j.worktreeBranch || null, since });
  }
  list.sort((a, b) => a.since - b.since);
  cache = { at: now, list };
  return list;
}

// → resolves once Claude Code has removed it. Rejects with Claude Code's own reason when it will not.
function remove(c) {
  return new Promise((resolve, reject) => {
    if (!/^[\w-]+$/.test(c.jobId || '')) return reject(new Error('That is not a background session.'));
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
    execFile('claude', ['rm', c.jobId], { cwd: os.homedir(), env, timeout: 60000 }, (e, out, err) => {
      cache = null;
      if (e && e.code === 'ENOENT') return reject(new Error('The claude command isn\'t installed on this Mac.'));
      if (e) return reject(new Error((String(err) + String(out)).replace(/\s+/g, ' ').trim().slice(0, 240) || 'Claude Code would not remove it.'));
      mark(c, 'cleaned'); resolve();
    });
  });
}
const keep = (c) => mark(c, 'kept');
// Sessions you cleaned up: session id → when. Huddle's own list leaves them out until they work again.
function cleaned() { const m = new Map(); for (const [id, a] of Object.entries(load())) if (a.did === 'cleaned') m.set(id, a.at); return m; }

module.exports = { finished, remove, keep, cleaned, FILE };

if (require.main === module) { const l = finished({ fresh: true }); console.log(l.length ? l.map(c => `${c.name} | ${c.dir} | finished ${new Date(c.since).toISOString().slice(0, 16)}`).join('\n') : 'Nothing to clean up.'); }

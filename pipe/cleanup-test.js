// node pipe/cleanup-test.js : cleaning up a finished session. Throwaway HOME, real git in throwaway folders, a made-up `claude`.
// Nothing real is read or removed.
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-cleanup-')));
process.env.HOME = tmp; process.env.HUDDLE_HOME = path.join(tmp, 'Huddle');
const bin = path.join(tmp, '.local', 'bin'), calls = path.join(tmp, 'calls.txt'); fs.mkdirSync(bin, { recursive: true });
// The made-up claude: writes down what it was asked; "rm refuse1" is turned down the way Claude Code turns one down.
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$@" >> ${JSON.stringify(calls)}\nif [ "$2" = "refuse1" ]; then echo "Not removed: 1 unpushed commit" >&2; exit 1; fi\necho removed\n`, { mode: 0o755 });
const cleanup = require('./cleanup'), sessions = require('./sessions');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// A project with a main branch on "origin", and working copies of it.
const origin = path.join(tmp, 'origin.git'), repo = path.join(tmp, 'proj');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]); execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'ignore' });
fs.writeFileSync(path.join(repo, 'a.txt'), 'a'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'first'); git(repo, 'push', '-q', 'origin', 'HEAD:main'); git(repo, 'remote', 'set-head', 'origin', 'main');
const copy = (name) => { const d = path.join(repo, '.claude', 'worktrees', name); git(repo, 'worktree', 'add', '-q', '-b', 'wt-' + name, d); return d; };
const commit = (d, f) => { fs.writeFileSync(path.join(d, f), f); git(d, 'add', '.'); git(d, 'commit', '-qm', f); };
const H = 3600000, T = Date.now();
const job = (jobId, o) => { const d = path.join(tmp, '.claude', 'jobs', jobId); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify({ state: 'done', sessionId: 's-' + jobId, name: jobId + ' session', updatedAt: new Date(T - 5 * H).toISOString(), ...o })); };

const merged = copy('merged'); commit(merged, 'm.txt'); git(merged, 'push', '-q', 'origin', 'HEAD:main'); git(repo, 'fetch', '-q');
const unmerged = copy('unmerged'); commit(unmerged, 'u.txt');
const dirty = copy('dirty'); fs.writeFileSync(path.join(dirty, 'new.txt'), 'x');
const recent = copy('recent'), working = copy('working'), blocked = copy('blocked'), older = copy('older');
job('merged1', { worktreePath: merged, worktreeBranch: 'wt-merged' });
job('older1', { worktreePath: older, updatedAt: new Date(T - 50 * H).toISOString() });
job('unmerged1', { worktreePath: unmerged });
job('dirty1', { worktreePath: dirty });
job('recent1', { worktreePath: recent, updatedAt: new Date(T - 600000).toISOString() });
job('working1', { worktreePath: working, state: 'working' });
job('blocked1', { worktreePath: blocked, state: 'blocked' });
job('home1', { cwd: tmp }); // no working copy: nothing says it is finished
job('gone1', { worktreePath: path.join(tmp, 'nope') });

(async () => {
  let f = cleanup.finished({ fresh: true });
  ok('offered: done, quiet for an hour, nothing unsaved, every commit in the main branch. Longest finished first', f.map(c => c.jobId).join() === 'older1,merged1', f.map(c => c.jobId));
  ok('it says which session, its working copy and branch', f[1].id === 's-merged1' && f[1].name === 'merged1 session' && f[1].dir === merged && f[1].branch === 'wt-merged');
  ok('never offered: unmerged commits, unsaved files, just finished, still working, waiting on you, no working copy', !f.some(c => /unmerged|dirty|recent|working|blocked|home|gone/.test(c.jobId)));
  ok('looking changes nothing and calls no claude', !fs.existsSync(calls) && fs.existsSync(merged) && !fs.existsSync(cleanup.FILE()));

  cleanup.keep(f[0]);
  f = cleanup.finished();
  ok('"keep it" is remembered: not asked again', f.map(c => c.jobId).join() === 'merged1', f.map(c => c.jobId));
  job('older1', { worktreePath: older, updatedAt: new Date(Date.now() + 1000).toISOString() });
  ok('…until that session works again and finishes again', cleanup.finished({ fresh: true, now: Date.now() + 2 * H }).some(c => c.jobId === 'older1'));

  // In Huddle's own list
  const tr = (id) => { const d = path.join(tmp, '.claude', 'projects', '-x'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, id + '.jsonl'), [{ type: 'agent-name', agentName: id }, { type: 'user', cwd: '/x', message: { role: 'user', content: 'hello there' } }].map(l => JSON.stringify(l)).join('\n') + '\n'); };
  tr('s-merged1'); tr('s-other');
  ok('before: the session is on Huddle\'s list', sessions.list().some(s => s.id === 's-merged1'));
  await cleanup.remove(f[0]);
  ok('yes: Claude Code\'s own command is run on that session, once', fs.readFileSync(calls, 'utf8') === 'rm merged1\n', fs.readFileSync(calls, 'utf8'));
  ok('after: it is off Huddle\'s list, the others stay, and it is not offered again', !sessions.list().some(s => s.id === 's-merged1') && sessions.list().some(s => s.id === 's-other') && !cleanup.finished({ fresh: true }).some(c => c.jobId === 'merged1'));
  ok('its conversation is still there to read', !!sessions.conversation('s-merged1'));
  const later = new Date(Date.now() + 5000); fs.utimesSync(path.join(tmp, '.claude', 'projects', '-x', 's-merged1.jsonl'), later, later);
  ok('it works again later: back on the list', sessions.list().some(s => s.id === 's-merged1'));

  let err = null; try { await cleanup.remove({ id: 's-refuse1', jobId: 'refuse1', name: 'x' }); } catch (e) { err = e; }
  ok('Claude Code says no: its own reason comes back, and nothing is marked cleaned', err?.message === 'Not removed: 1 unpushed commit' && !cleanup.cleaned().has('s-refuse1'), err && err.message);
  err = null; try { await cleanup.remove({ id: 'x', jobId: '../../etc', name: 'x' }); } catch (e) { err = e; }
  ok('an id that is not an id is never run', !!err && !/etc/.test(fs.readFileSync(calls, 'utf8')));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} checks passed`);
})().catch(e => { console.error('\nFAILED:', e.message); process.exit(1); });

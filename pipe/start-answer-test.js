// node pipe/start-answer-test.js — "start work from Huddle" and "answer from Huddle", against fake `claude` and `codex`
// commands in a throwaway HOME. Nothing real is read, started, stopped or written.
//   start:  project folders are found; the understanding step returns tool + folder; a new Codex session starts in that
//           folder, may change files there, and is told how to reply (its "Decide:" line becomes a question for you).
//   answer: a background session stopped on a question is seen even when its process has gone; your answer stops it
//           (only if it is still running) and continues the SAME session; a working one is never touched.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-start-')));
process.env.HOME = tmp; process.env.CODEX_HOME = path.join(tmp, '.codex'); process.env.GROK_HOME = path.join(tmp, '.grok');
process.env.HUDDLE_CODEX_BIN = path.join(tmp, 'bin', 'codex'); process.env.HUDDLE_QUIET = '1';
process.env.HUDDLE_PROJECT_ROOTS = path.join(tmp, 'dev');
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const mailbox = require('./mailbox');
const sessions = require('./sessions');
const projects = require('./projects');
const codex = require('./codex');
const brain = require('./brain');
const { answerJob } = require('./answer');

let n = 0;
const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const bin = path.join(tmp, '.local', 'bin'); fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(path.dirname(process.env.HUDDLE_CODEX_BIN), { recursive: true });
const calls = path.join(tmp, 'claude-calls.jsonl');
const claudeCalls = () => { try { return fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
// The fake claude: logs every call; `stop <job>` ends the pid in <job>.pid; `--bg --resume` prints what Claude Code prints
// (the job id from bg-id.txt, so a test can make it "start a copy"); `-p` answers the understanding step from brain.json.
fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
const fs = require('fs'), path = require('path'), a = process.argv.slice(2), H = ${JSON.stringify(tmp)};
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args: a, cwd: process.cwd(), env: Object.keys(process.env).filter(k => k.startsWith('CLAUDE')) }) + '\\n');
if (a[0] === 'stop') { try { process.kill(Number(fs.readFileSync(path.join(H, a[1] + '.pid'), 'utf8')), 'SIGKILL'); } catch {} console.log('stopped ' + a[1]); }
else if (a[0] === '--bg' && process.cwd() === H) { console.error('Workspace not trusted. The home directory is trusted one session at a time — start this from an interactive terminal there, or from a project directory. Your message is saved and will be delivered when session aaaa1111 next starts.'); process.exit(1); }
else if (a[0] === '--bg') { if (fs.existsSync(path.join(H, 'bg-fail'))) { console.error('error: no conversation found'); process.exit(1); } console.log('note: woke session\\nbackgrounded · ' + fs.readFileSync(path.join(H, 'bg-id.txt'), 'utf8').trim() + ' · a name'); }
else if (a[0] === '-p') console.log(JSON.stringify({ type: 'result', is_error: false, result: fs.readFileSync(path.join(H, 'brain.json'), 'utf8'), session_id: 'x' }));
`, { mode: 0o755 });
// The fake codex: records how it was called, answers with a spoken line and a choice.
fs.writeFileSync(process.env.HUDDLE_CODEX_BIN, `#!${process.execPath}
const fs = require('fs'), path = require('path'), a = process.argv.slice(2);
fs.writeFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), JSON.stringify({ args: a, stdin: fs.readFileSync(0, 'utf8'), cwd: process.cwd() }));
const out = (o) => console.log(JSON.stringify(o));
out({ type: 'thread.started', thread_id: a[1] === 'resume' ? a[2] : '01a2785b-6c26-7d31-8df0-cccccccccccc' });
out({ type: 'item.started', item: { type: 'file_change' } });
out({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: 'Say: The timer is fixed, and I need one choice from you.\\n\\nFixed the timer in game.js.\\n\\nDecide: Ship the timer fix? | Yes, ship it | Not yet' } });
`, { mode: 0o755 });
fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });

// Sessions live in a project folder Claude Code trusts, unless a test says otherwise (your home folder is never trusted for background starts).
const WORK = path.join(tmp, 'work'); fs.mkdirSync(WORK);
fs.writeFileSync(path.join(tmp, '.claude.json'), JSON.stringify({ projects: { [WORK]: { hasTrustDialogAccepted: true } } }));
const job = (id, session, state, o = {}) => {
  const dir = path.join(tmp, '.claude', 'jobs', id); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ state, sessionId: session, name: o.name || 'timer fix', cwd: o.cwd || WORK, updatedAt: new Date(Date.now() - (o.age || 0)).toISOString(), ...(state === 'blocked' && { needs: o.needs || 'Red or blue?', suggestedReply: o.suggested }) }));
  if (o.age) { const t = new Date(Date.now() - o.age); fs.utimesSync(path.join(dir, 'state.json'), t, t); }
};
const transcript = (session, cwd, name) => {
  const dir = path.join(tmp, '.claude', 'projects', '-x'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, session + '.jsonl'), [{ type: 'agent-name', agentName: name, sessionId: session }, { type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: 'fix the round timer please' } }].map(x => JSON.stringify(x)).join('\n') + '\n');
};
const live = (pid, session, jobId) => { const d = path.join(tmp, '.claude', 'sessions'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, pid + '.json'), JSON.stringify({ pid, sessionId: session, jobId, name: 'live one', cwd: tmp, status: 'idle', statusUpdatedAt: Date.now() - 60000, entrypoint: 'cli' })); };

(async () => {
  // ---- start: project folders ----
  const dev = path.join(tmp, 'dev'); for (const p of ['bible-trivia', 'huddle', 'notes']) fs.mkdirSync(path.join(dev, p, p === 'notes' ? '' : '.git'), { recursive: true });
  const elsewhere = path.join(tmp, 'Desktop', 'ideas', 'soundscape'); fs.mkdirSync(elsewhere, { recursive: true });
  const all = projects.list([{ workdir: elsewhere, lastActive: 50 }, { cwd: path.join(dev, 'huddle', '.claude', 'worktrees', 'x'), lastActive: 90 }, { cwd: tmp, lastActive: 99 }]);
  ok('folders: git folders in ~/dev + folders sessions worked in; a worktree is its project; home and plain folders are not', all.map(p => p.name).join() === 'huddle,soundscape,bible-trivia', all);
  ok('a spoken name finds its folder; an unknown one finds none', projects.find('Bible Trivia', all).match?.dir === path.join(dev, 'bible-trivia') && !projects.find('nemi', all).match);
  fs.mkdirSync(path.join(dev, 'bible-trivia-old', '.git'), { recursive: true });
  const two = projects.find('bible', projects.list()); ok('two folders fit: no guess, both offered', !two.match && two.candidates.length === 2, two);
  fs.rmSync(path.join(dev, 'bible-trivia-old'), { recursive: true });

  // ---- start: the understanding step names the tool and the folder ----
  fs.writeFileSync(path.join(tmp, 'brain.json'), JSON.stringify({ action: 'new', message: 'Fix the round timer.', tool: 'codex', folder: 3, confident: true }));
  const p = await brain.understand('start a codex session in bible trivia and fix the round timer', [], {}, all);
  ok('"start a Codex session in bible trivia and fix…" → new, Codex, that folder, the task alone', p.action === 'new' && p.tool === 'codex' && p.folder?.name === 'bible-trivia' && p.message === 'Fix the round timer.', p);
  const asked = claudeCalls().pop().args[1];
  ok('the understanding step is shown the folders', /P1\. huddle\nP2\. soundscape\nP3\. bible-trivia/.test(asked));
  fs.writeFileSync(path.join(tmp, 'brain.json'), JSON.stringify({ action: 'new', message: 'Research x.', tool: null, folder: null, confident: true }));
  const q = await brain.understand('new session: research x', [], {}, all);
  ok('no tool or folder said → none assumed', q.tool === null && q.folder === null);

  // ---- start: a new Codex session, in that folder, through the deliverer ----
  const m = mailbox.create({ from: { id: null, name: 'You (menu bar)', cwd: tmp }, to: { id: null, name: 'Fix the round timer', cwd: p.folder.dir, source: 'codex' }, text: p.message });
  const r = spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { env: process.env, encoding: 'utf8' });
  const call = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), 'utf8')), done = mailbox.get(m.id);
  ok('codex is started new (no resume), in the project folder', call.args[0] === 'exec' && !call.args.includes('resume') && call.cwd === p.folder.dir, { call, err: r.stderr });
  ok('and may change files in that folder', call.args.join(' ').includes('-c sandbox_mode="workspace-write"'), call.args);
  ok('your words come first; how to reply rides under them', call.stdin.startsWith('Fix the round timer.\n\n<huddle>') && /Decide:/.test(call.stdin) && /Say:/.test(call.stdin));
  ok('answered: spoken line, full answer, the new session\'s id', done.status === 'answered' && done.say.startsWith('The timer is fixed') && done.reply === 'Fixed the timer in game.js.' && done.to.id === '01a2785b-6c26-7d31-8df0-cccccccccccc' && done.to.source === 'codex', done);
  ok('its question is a decision for you', done.decide?.title === 'Ship the timer fix?' && done.decide.choices.length === 2, done.decide);
  ok('the reply instructions never show as what you asked', codex.parse(JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: call.stdin }] } } })).topic === 'Fix the round timer.');
  await codex.wake({ id: '01a2785b-6c26-7d31-8df0-aaaaaaaaaaaa', cwd: tmp }, 'hello');
  ok('a session of your own is woken as before (your own Codex settings)', !JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), 'utf8')).args.includes('-c'));

  // ---- answer: who is waiting ----
  const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', S3 = '33333333-3333-4333-8333-333333333333', S4 = '44444444-4444-4444-8444-444444444444';
  job('aaaa1111', S1, 'blocked', { needs: 'Which one do you want to go after?', suggested: 'store devs' }); transcript(S1, tmp, 'icp research');
  job('bbbb2222', S2, 'blocked', { age: 5 * 86400000 }); transcript(S2, tmp, 'old question');
  job('cccc3333', S3, 'done'); transcript(S3, tmp, 'finished one');
  let w = sessions.waiting();
  ok('a background session asleep on a question is waiting on you', w.size === 1 && w.get(S1)?.jobId === 'aaaa1111' && w.get(S1).needs === 'Which one do you want to go after?' && w.get(S1).pid === null, [...w]);
  const row = sessions.list().find(s => s.id === S1);
  ok('and its row says so, with its question', row?.state === 'waiting' && row.blocked && row.jobId === 'aaaa1111' && row.open === false, row);
  ok('a days-old question and a finished session are left alone', sessions.list().find(s => s.id === S2)?.state === 'asleep' && sessions.list().find(s => s.id === S3)?.state === 'asleep');

  // ---- answer: hand it to the session ----
  fs.writeFileSync(path.join(tmp, 'bg-id.txt'), 'aaaa1111'); fs.rmSync(calls, { force: true });
  await answerJob({ id: S1, jobId: 'aaaa1111', pid: null }, '  store devs, dig into tracking ');
  let c = claudeCalls();
  ok('asleep: no stop, the same session is continued with your words', c.length === 1 && c[0].args.join('|') === `--bg|--resume|${S1}|store devs, dig into tracking`, c);
  ok('claude is run without this app\'s own CLAUDE variables', c[0].env.length === 0, c[0].env);

  const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' }); fs.writeFileSync(path.join(tmp, 'dddd4444.pid'), String(sleeper.pid));
  job('dddd4444', S4, 'blocked'); live(sleeper.pid, S4, 'dddd4444'); transcript(S4, tmp, 'live one');
  w = sessions.waiting();
  ok('one still running is waiting too, once', w.get(S4)?.pid === sleeper.pid && w.get(S4).blocked && w.size === 2, [...w]);
  fs.writeFileSync(path.join(tmp, 'bg-id.txt'), 'dddd4444'); fs.rmSync(calls);
  await answerJob({ id: S4, jobId: 'dddd4444', pid: sleeper.pid }, 'blue');
  c = claudeCalls();
  ok('still running: stopped first, then continued', c.map(x => x.args[0]).join() === 'stop,--bg' && c[0].args[1] === 'dddd4444' && c[1].args[3] === 'blue', c);

  const fails = async (name, s, text, re) => { let e = null; fs.rmSync(calls, { force: true }); try { await answerJob(s, text); } catch (x) { e = x; } ok(name, e && re.test(e.message), e?.message); return claudeCalls(); };
  job('eeee5555', S3, 'working');
  ok('…and nothing was run', (await fails('a working session is never touched', { id: S3, jobId: 'eeee5555', pid: null }, 'blue', /no longer waiting/)).length === 0);
  await fails('an empty answer is not sent', { id: S1, jobId: 'aaaa1111', pid: null }, '  ', /Nothing to send/);
  fs.writeFileSync(path.join(tmp, 'bg-id.txt'), 'ffff9999');
  await fails('Claude Code started a copy instead: said plainly', { id: S1, jobId: 'aaaa1111', pid: null }, 'blue', /through a copy \(ffff9999\)/);
  fs.writeFileSync(path.join(tmp, 'bg-fail'), '');
  await fails('claude refuses: the reason is passed on', { id: S1, jobId: 'aaaa1111', pid: null }, 'blue', /Couldn't send your answer: error: no conversation found/);

  // ---- answer: a session that lives in your home folder (Claude Code refuses background starts from there) ----
  fs.rmSync(path.join(tmp, 'bg-fail')); fs.writeFileSync(path.join(tmp, 'bg-id.txt'), 'aaaa1111'); fs.rmSync(calls, { force: true });
  job('aaaa1111', S1, 'blocked', { cwd: tmp });
  const proj = path.join(tmp, 'dev', 'huddle');
  fs.writeFileSync(path.join(tmp, '.claude.json'), JSON.stringify({ projects: { [proj]: { hasTrustDialogAccepted: true } } }));
  const h = await answerJob({ id: S1, jobId: 'aaaa1111', pid: null }, 'blue');
  ok('home-folder session: Claude Code keeps the answer, reported as saved (not sent, not failed), and no other folder is tried', h.queued === true && h.jobId === 'aaaa1111' && claudeCalls().length === 1 && claudeCalls()[0].cwd === tmp, claudeCalls());
  job('gggg7777', S2, 'blocked', { cwd: proj });
  fs.writeFileSync(path.join(tmp, 'bg-id.txt'), 'gggg7777'); fs.rmSync(calls); await answerJob({ id: S2, jobId: 'gggg7777', pid: null }, 'blue');
  ok('a session in a project folder is started from its own folder', claudeCalls()[0].cwd === proj);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} checks passed`);
})().catch(e => { console.error('\nFAILED:', e.message); process.exit(1); });

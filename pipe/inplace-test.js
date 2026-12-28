// A message to an open background session goes to the session itself (inplace.js), through the real deliverer, against a
// fake `claude` in a throwaway HOME. A session that lives in the home folder still gets a copy, and is left a note.
// usage: node inplace-test.js   (nothing real is read, started, stopped or written)
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-inplace-')));
process.env.HOME = tmp; process.env.HUDDLE_QUIET = '1';
const mailbox = require('./mailbox'), inplace = require('./inplace'), copies = require('./copies');
let failed = 0;
const ok = (name, pass, more) => { if (!pass) failed++; console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass || more === undefined ? '' : '  ' + JSON.stringify(more)}`); };

const C = path.join(tmp, '.claude'), proj = path.join(tmp, 'dev', 'app'), calls = path.join(tmp, 'calls.jsonl');
for (const d of ['sessions', 'jobs', 'projects/p']) fs.mkdirSync(path.join(C, d), { recursive: true });
fs.mkdirSync(proj, { recursive: true }); fs.mkdirSync(path.join(tmp, '.local', 'bin'), { recursive: true });
const line = (id, type, text, extra = {}) => fs.appendFileSync(path.join(C, 'projects/p', id + '.jsonl'), JSON.stringify({ type, timestamp: new Date().toISOString(), cwd: proj, sessionId: id, message: type === 'user' ? { role: 'user', content: text } : { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] }, ...extra }) + '\n');
// The fake claude: `stop <job>` ends the pid in jobs/<job>/pid; `--bg --resume <id> <text>` writes your words and an
// answer into that session's conversation; `-p … --fork-session` answers as a copy.
fs.writeFileSync(path.join(tmp, '.local', 'bin', 'claude'), `#!${process.execPath}
const fs = require('fs'), path = require('path'), a = process.argv.slice(2), C = ${JSON.stringify(C)};
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(a) + '\\n');
if (a[0] === 'stop') { try { process.kill(Number(fs.readFileSync(path.join(C, 'jobs', a[1], 'pid'), 'utf8'))); } catch {} console.log('stopped ' + a[1]); }
else if (a[0] === '--bg') { const id = a[2], job = id.slice(0, 8), t = () => new Date().toISOString(), f = path.join(C, 'projects/p', id + '.jsonl');
  fs.appendFileSync(f, JSON.stringify({ type: 'user', timestamp: t(), message: { role: 'user', content: a[3] } }) + '\\n');
  setTimeout(() => { fs.appendFileSync(f, JSON.stringify({ type: 'assistant', timestamp: t(), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Say: Committed it myself.\\n\\nresult: committed' }] } }) + '\\n'); console.log('backgrounded · ' + job); }, 30); }
else if (a[0] === '-p') console.log(JSON.stringify({ type: 'result', result: 'Say: The copy did it.\\n\\nthe copy did it', session_id: 'copy-0000' }));
`, { mode: 0o755 });
const callsMade = () => { try { return fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };

// An open background session: a live process, a status file, a job file, a conversation.
function session(id, cwd, status = 'idle', state = 'done') {
  const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }), job = id.slice(0, 8);
  fs.writeFileSync(path.join(C, 'sessions', p.pid + '.json'), JSON.stringify({ sessionId: id, pid: p.pid, jobId: job, cwd, status, entrypoint: 'cli', name: 'installer', statusUpdatedAt: Date.now() }));
  fs.mkdirSync(path.join(C, 'jobs', job), { recursive: true });
  fs.writeFileSync(path.join(C, 'jobs', job, 'state.json'), JSON.stringify({ state, sessionId: id, cwd, updatedAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(C, 'jobs', job, 'pid'), String(p.pid));
  line(id, 'user', 'hello'); line(id, 'assistant', 'an older answer');
  return p;
}
// Not spawnSync: this process must keep running, or a stopped session's process is never reaped and still looks alive.
const send = (id, text, from = 'You (menu bar)') => new Promise((resolve) => {
  const m = mailbox.create({ from: { name: from, cwd: tmp }, to: { id, name: 'installer', cwd: proj }, text });
  spawn(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { env: { ...process.env, PATH: `${path.join(tmp, '.local', 'bin')}:${process.env.PATH}` }, stdio: 'ignore' }).on('close', () => resolve(mailbox.get(m.id)));
});

(async () => {
  // 1. project folder, turn ended: the session itself
  const A = 'aaaaaaaa-1111-2222-3333-444444444444', pa = session(A, proj);
  let m = await send(A, 'Yes, go ahead and commit it.');
  let c = callsMade();
  ok('the session itself is handed the message', m.status === 'answered' && m.sameSession === true && m.viaCopy === false, m);
  ok('it is stopped, then carried on under the same id, with your words and nothing else', JSON.stringify(c) === JSON.stringify([['stop', 'aaaaaaaa'], ['--bg', '--resume', A, 'Yes, go ahead and commit it.']]), c);
  ok('no copy is started', !c.some((a) => a.includes('--fork-session')));
  ok('its own answer comes back, spoken line first', m.say === 'Committed it myself.' && m.reply === 'result: committed', [m.say, m.reply]);
  ok('no note is left: it knows what it did', !fs.existsSync(path.join(copies.dir(), A + '.txt')));

  // 2. from another session: it is told who is asking
  fs.rmSync(calls); const pa2 = session(A, proj);
  m = await send(A, 'What is the port?', 'signals');
  ok('a message from another session says who it is from', m.status === 'answered' && /^Message from the Claude Code session "signals"/.test(callsMade()[1][3]), callsMade());

  // 3. lives in the home folder: Claude Code gives no way in, so a copy answers and the session is left a note
  fs.rmSync(calls); const B = 'bbbbbbbb-1111-2222-3333-444444444444', pb = session(B, tmp);
  m = await send(B, 'Commit it.'); c = callsMade();
  ok('a home-folder session is not stopped', !c.some((a) => a[0] === 'stop' || a[0] === '--bg'), c);
  ok('a copy answers it', m.status === 'answered' && m.viaCopy === true && m.sameSession === false && c[0].includes('--fork-session'), m);
  ok('and the session is left a note', fs.readFileSync(path.join(copies.dir(), B + '.txt'), 'utf8').includes('Asked: Commit it.'));

  // 4. the waiting itself
  const D = 'dddddddd-1111-2222-3333-444444444444'; let n = 0; const steps = [];
  const busyThenIdle = () => (++n < 4 ? { jobId: 'dddddddd', state: 'working' } : null);
  await inplace.deliver(D, 'x', { state: busyThenIdle, onStep: (s) => steps.push(s), tick: 5 }).then(() => ok('never reached', false), (e) => ok('a turn is never interrupted: it waits, and says so', steps[0] === 'Waiting for it to finish what it is doing' && /closed before/.test(e.message), [steps, e.message]));
  await inplace.deliver(D, 'x', { state: () => ({ jobId: 'dddddddd', state: 'working' }), restMs: 30, tick: 5 }).then(() => ok('never reached', false), (e) => ok('still working after the wait: not sent, and it says so', /still working, so your message was not sent/.test(e.message), e.message));
  await inplace.deliver(D, 'x', { state: () => ({ jobId: 'dddddddd', state: 'waiting' }), tick: 5 }).then(() => ok('never reached', false), (e) => ok('a prompt in its own window is left alone', /waiting on a prompt in its own window/.test(e.message), e.message));
  ok('a terminal-window session (no job) is not carried on', inplace.can({ jobId: null }) === false && inplace.can({ jobId: 'aaaaaaaa', headless: true }) === false);
  line(D, 'assistant', 'old'); const since = Date.now(); await new Promise((r) => setTimeout(r, 15));
  ok('an answer from before the message is not taken for the answer', inplace.answerSince(D, since) === null);
  line(D, 'assistant', 'new'); ok('the answer written after it is', inplace.answerSince(D, since) === 'new');

  for (const p of [pa, pa2, pb]) try { p.kill(); } catch {}
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exit(failed ? 1 : 0);
})();

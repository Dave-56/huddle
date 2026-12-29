// node pipe/codex-test.js — Codex support against a fake `codex` command and fake session files (no Codex account).
// Uses a throwaway HOME and CODEX_HOME: nothing real is read or written. The files are written the way codex-cli 0.178
// (and the desktop app) writes them: sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<id>.jsonl + session_index.jsonl.
// Live check (needs a signed-in Codex; makes its own throwaway session, never touches yours): CODEX_LIVE=agent.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const LIVE = process.env.CODEX_LIVE || '';
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-codex-'))); // real path: what a process sees as its folder
if (!LIVE) { process.env.HOME = tmp; process.env.CODEX_HOME = path.join(tmp, '.codex'); process.env.GROK_HOME = path.join(tmp, '.grok'); process.env.HUDDLE_CODEX_BIN = path.join(tmp, 'bin', 'codex'); }
process.env.HUDDLE_QUIET = '1';
const assert = require('node:assert');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const mailbox = require('./mailbox');
const codex = require('./codex');
const sessions = require('./sessions');

const MIN = 60000;
const ev = (at, type, payload) => JSON.stringify({ timestamp: new Date(at).toISOString(), type, payload });
const user = (at, text) => [ev(at, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text }] }), ev(at, 'event_msg', { type: 'item_completed', item: { type: 'UserMessage', id: 'u', content: [{ type: 'text', text, text_elements: [] }] } })];
const bot = (at, text, phase = 'final_answer') => ev(at, 'response_item', { type: 'message', role: 'assistant', phase, content: [{ type: 'output_text', text }] });
// One finished turn: what Codex adds itself (AGENTS.md copy, environment block), your prompt, a progress note, the answer.
const turn = (at, ask, answer) => [
  ev(at, 'event_msg', { type: 'task_started', turn_id: 't' }),
  ev(at, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions\n\n<INSTRUCTIONS>\nbe brief\n</INSTRUCTIONS>' }] }),
  ev(at, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n  <cwd>/x</cwd>\n</environment_context>' }] }),
  ...user(at, ask), bot(at + 1000, 'Looking at the files.', 'commentary'), bot(at + 2000, answer),
  ev(at + 2000, 'event_msg', { type: 'task_complete', turn_id: 't', last_agent_message: answer }),
];
// A session on disk. o: { name (→ session_index.jsonl), meta (session_meta fields), lines, age (minutes since last write), zst, day }
function seed(id, cwd, o = {}) {
  const age = o.age ?? 10, at = Date.now() - age * MIN;
  const dir = path.join(process.env.CODEX_HOME, 'sessions', ...(o.day || '2026/12/20').split('/')); fs.mkdirSync(dir, { recursive: true });
  const meta = o.meta === null ? [] : [ev(at - 5000, 'session_meta', { id, session_id: id, cwd, originator: 'Codex Desktop', cli_version: '0.178.0', source: 'vscode', thread_source: 'user', base_instructions: { text: 'x'.repeat(2000) }, ...o.meta })];
  const text = [...meta, ...(o.lines || turn(at - 3000, 'hello', 'Hi.'))].join('\n') + '\n';
  let file = path.join(dir, `rollout-2026-12-20T10-00-00-${id}.jsonl`);
  if (o.zst) { file += '.zst'; fs.writeFileSync(file, o.zst(text)); } else fs.writeFileSync(file, text);
  fs.utimesSync(file, new Date(at), new Date(at));
  if (o.name) fs.appendFileSync(path.join(process.env.CODEX_HOME, 'session_index.jsonl'), JSON.stringify({ id, thread_name: o.name, updated_at: new Date(at).toISOString() }) + '\n');
  return file;
}
// A stand-in for the codex command: `exec [resume <id>] - --json --skip-git-repo-check`, the message on stdin, events as JSON lines.
function fakeCodex(body) {
  fs.mkdirSync(path.dirname(process.env.HUDDLE_CODEX_BIN), { recursive: true });
  fs.writeFileSync(process.env.HUDDLE_CODEX_BIN, `#!${process.execPath}\n${body}`, { mode: 0o755 });
}
const ANSWERS = `const fs = require('fs'), path = require('path'); const a = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8'), id = a[1] === 'resume' ? a[2] : 'new-thread';
fs.writeFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), JSON.stringify({ args: a, stdin, cwd: process.cwd(), unattended: process.env.HUDDLE_UNATTENDED, depth: process.env.HUDDLE_DEPTH }));
let said = ''; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.includes(id)) said = fs.readFileSync(p, 'utf8'); } })(path.join(process.env.CODEX_HOME, 'sessions'));
const out = (o) => console.log(JSON.stringify(o));
console.error('WARNING: This thread is configured to ask a human for approval.');
out({ type: 'thread.started', thread_id: id });
out({ type: 'item.completed', item: { id: 'item_0', type: 'error', message: 'a deprecated setting', severity: 'warning' } });
out({ type: 'turn.started' });
out({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Checking my notes.', phase: 'commentary' } });
out({ type: 'item.started', item: { id: 'item_2', type: 'command_execution', command: "/bin/zsh -lc 'grep -r codeword .'", status: 'in_progress' } });
out({ type: 'item.completed', item: { id: 'item_2', type: 'command_execution', command: "/bin/zsh -lc 'grep -r codeword .'", exit_code: 0, status: 'completed' } });
out({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: /KIWI-42/.test(said) ? 'The codeword is KIWI-42.' : 'No codeword.', phase: 'final_answer' } });
out({ type: 'turn.completed', usage: {} });`;

const A = '01a2785b-6c26-7d31-8df0-aaaaaaaaaaaa', B = '01a2785b-6c26-7d31-8df0-bbbbbbbbbbbb';
async function stub() {
  const a = path.join(tmp, 'proj a'), b = path.join(tmp, 'proj-b'); fs.mkdirSync(a); fs.mkdirSync(b);
  const now = Date.now();
  seed(A, a, { name: 'Billing webhooks', lines: [...turn(now - 40 * MIN, 'Remember this codeword: KIWI-42', 'Got it.'),
    ...turn(now - 12 * MIN, '# Files mentioned by the user:\n\n## shot.png: /tmp/shot.png\n\n## My request:\nWhat does the screenshot show?', 'A failed webhook delivery.')] });
  seed(B, b, { name: 'Invoice export' });
  // not yours: a subagent, a review pass, a file with no header (2025 format). Yours but never typed into by hand: `codex exec`.
  seed('01a2785b-6c26-7d31-8df0-000000000001', a, { name: 'Spawned helper', meta: { source: { subagent: { thread_spawn: {} } }, thread_source: 'subagent' } });
  seed('01a2785b-6c26-7d31-8df0-000000000002', a, { name: 'Review pass', meta: { thread_source: 'guardian_review' } });
  seed('01a2785b-6c26-7d31-8df0-000000000003', a, { name: 'Headerless', meta: null });
  seed('01a2785b-6c26-7d31-8df0-000000000004', a, { name: 'Script run', meta: { source: 'exec', originator: 'codex_exec' } });
  // mid-turn: started 1 min ago, no task_complete yet / the same, but silent for an hour (it was stopped)
  seed('01a2785b-6c26-7d31-8df0-000000000005', a, { name: 'Flaky login test', age: 1, lines: [...turn(now - 30 * MIN, 'first', 'Done first.'), ev(now - MIN, 'event_msg', { type: 'task_started' }), ...user(now - MIN, 'run it 50 times')] });
  seed('01a2785b-6c26-7d31-8df0-000000000006', a, { name: 'Abandoned', age: 60, lines: [ev(now - 60 * MIN, 'event_msg', { type: 'task_started' }), ...user(now - 60 * MIN, 'long job')] });
  // no name in the index (a `codex exec` session has none): named after what you asked. Older than 30 days: found by id only.
  seed('01a2785b-6c26-7d31-8df0-000000000007', a, { lines: turn(now - 20 * MIN, 'Draft the release notes for version 2 of the billing service', 'Drafted.') });
  seed('01a2785b-6c26-7d31-8df0-000000000008', a, { name: 'Old one', age: 40 * 1440, day: '2026/11/01' });
  // spoken in the desktop app: your words sit inside <realtime_delegation><input>
  seed('01a2785b-6c26-7d31-8df0-000000000009', a, { name: 'Voice chat', lines: turn(now - 15 * MIN, '<realtime_delegation>\n  <input>Did it ship today?</input>\n</realtime_delegation>', 'Yes, it shipped.') });
  // waiting on you (pipe/asks.js). Codex's own ask tool: taken and held by the desktop app, answered there, left behind by a
  // new turn, and standing still in the terminal. An answer that ends on a question, one that doesn't, and one too old.
  const tool = (at, name, args, id) => ev(at, 'response_item', { type: 'function_call', name, arguments: JSON.stringify(args), call_id: id });
  const result = (at, id, output) => ev(at, 'response_item', { type: 'function_call_output', call_id: id, output });
  const asked = (at, id) => [ev(at, 'event_msg', { type: 'task_started', turn_id: 't' }), ...user(at, 'export the invoices'),
    tool(at + 1000, 'request_user_input_async', { questions: [{ title: 'Which database should the export read from?', options: ['Staging', 'Production'] }] }, id), result(at + 1100, id, '{"accepted":true}'), bot(at + 2000, 'Reading the schema.', 'commentary')];
  const ends = (at, text) => [bot(at, text), ev(at, 'event_msg', { type: 'task_complete', turn_id: 't', last_agent_message: text })];
  const W = (n) => `01a2785b-6c26-7d31-8df0-0000000001${n}`;
  seed(W('01'), a, { name: 'Staging data pull', lines: [...asked(now - 20 * MIN, 'c1'), ...ends(now - 15 * MIN, 'I drafted the export against staging for now.')] });
  seed(W('02'), a, { name: 'Answered in the app', lines: [...asked(now - 20 * MIN, 'c2'), ev(now - 19 * MIN, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<send_user_message_question_reply>\n[{"question":"Which database should the export read from?","answer":"Staging"}]\n</send_user_message_question_reply>' }] }), ...ends(now - 15 * MIN, 'Exported from staging.')] });
  seed(W('03'), a, { name: 'Moved on', lines: [...asked(now - 30 * MIN, 'c3'), ...ends(now - 25 * MIN, 'Paused the export.'), ...turn(now - 12 * MIN, 'forget the export, fix the tests', 'Tests fixed.')] });
  seed(W('04'), a, { name: 'Plan in the terminal', age: 2, lines: [ev(now - 3 * MIN, 'event_msg', { type: 'task_started' }), ...user(now - 3 * MIN, 'plan the rewrite'),
    tool(now - 2 * MIN, 'request_user_input', { questions: [{ id: 'scope', header: 'Scope', question: 'Rewrite the whole module or only the parser?', options: [{ label: 'Whole module' }, { label: 'Parser only' }] }] }, 'c4')] });
  seed(W('05'), a, { name: 'Picked in the terminal', age: 1, lines: [ev(now - 3 * MIN, 'event_msg', { type: 'task_started' }), ...user(now - 3 * MIN, 'plan the rewrite'),
    tool(now - 2 * MIN, 'request_user_input', { questions: [{ id: 'scope', question: 'Rewrite the whole module or only the parser?' }] }, 'c5'), result(now - MIN, 'c5', '{"answers":{"scope":{"answers":["Parser only"]}}}')] });
  seed(W('06'), a, { name: 'Merge question', lines: turn(now - 14 * MIN, 'get the fix ready', 'The fix is ready and the tests pass.\n\n**Should I merge it into main now, or wait for your review?**') });
  seed(W('07'), a, { name: 'Trailing word', lines: turn(now - 14 * MIN, 'sum it up', 'Summed up in three lines. more?') });
  seed(W('08'), a, { name: 'Stale question', age: 5 * 1440, lines: turn(now - 5 * 1440 * MIN, 'get the fix ready', 'Should I merge it into main now?') });
  seed(W('09'), a, { name: 'Script question', meta: { source: 'exec', originator: 'codex_exec' }, lines: turn(now - 14 * MIN, 'tidy the repo', 'Which branch should I tidy first?') });
  fakeCodex(ANSWERS);

  // 1. Listing: in Huddle's one session list, named, source "codex", with topic + last answer + folder.
  const list = sessions.list(), names = list.map(x => x.name);
  const s = list.find(x => x.name === 'Billing webhooks');
  assert.ok(s, 'Codex session is in sessions.list()');
  assert.equal(s.id, A); assert.equal(s.source, 'codex'); assert.equal(s.cwd, a); assert.equal(s.state, 'asleep'); assert.equal(s.open, false); assert.equal(s.headless, false);
  assert.equal(s.topic, 'What does the screenshot show?', 'your last prompt, without what Codex wraps around it');
  assert.equal(s.turn.text, 'A failed webhook delivery.'); assert.ok(Math.abs(s.turn.at - (now - 12 * MIN + 2000)) < 5, 'when it finished');
  assert.equal(sessions.lastAnswer(A), 'A failed webhook delivery.', 'its final answer, not the progress note');
  assert.equal(sessions.resolve('billing webhooks').match?.id, A, 'found by name');
  assert.equal(sessions.rename(A, 'x'), false, 'Codex sessions are not renamed from outside');
  for (const hidden of ['Spawned helper', 'Review pass', 'Headerless', 'Old one']) assert.ok(!names.includes(hidden), `${hidden} is not listed`);
  assert.equal(list.find(x => x.name === 'Script run').headless, true, 'a `codex exec` session is marked as run by a script');
  const mid = list.find(x => x.name === 'Flaky login test');
  assert.equal(mid.state, 'working'); assert.equal(mid.topic, 'run it 50 times'); assert.equal(mid.turn.text, undefined, 'mid-turn: no answer yet'); assert.equal(codex.lastAnswer(mid.id), 'Done first.', 'the answer before is still there to forward');
  const gone = list.find(x => x.name === 'Abandoned'); assert.equal(gone.state, 'asleep'); assert.equal(gone.turn.stopped, true);
  assert.ok(names.includes('Draft the release notes for version 2 of'), 'no name in the index → the start of what you asked');
  assert.equal(list.find(x => x.name === 'Voice chat').topic, 'Did it ship today?');
  assert.equal(codex.find('01a2785b-6c26-7d31-8df0-000000000008')?.name, 'Old one', 'an old session is still found by id');
  assert.equal(codex.find('../../etc/passwd'), null); assert.equal(codex.find(null), null);
  console.log('ok listed: Codex sessions in the list with name, topic, last answer, source codex; helpers and old ones left out');

  // 1a. Waiting on you: the same state, words and list a Claude Code session gets.
  const row = (name) => list.find(x => x.name === name), waits = sessions.waiting(), wait = (n) => waits.get(W(n));
  assert.equal(row('Staging data pull').state, 'waiting'); assert.equal(row('Staging data pull').needs, 'Which database should the export read from?', 'the question it asked with its own tool, word for word');
  assert.deepEqual({ ...wait('01'), since: 0 }, { pid: null, jobId: null, since: 0, name: 'Staging data pull', cwd: a, headless: false, state: 'waiting', needs: 'Which database should the export read from?', blocked: true, asked: true, source: 'codex' }, 'in sessions.waiting(), its turn over: a message answers it');
  assert.ok(Math.abs(wait('01').since - (now - 20 * MIN + 1000)) < 5, 'waiting since it asked');
  assert.equal(row('Answered in the app').state, 'asleep', 'you answered in the app'); assert.equal(row('Answered in the app').needs, null);
  assert.equal(row('Moved on').state, 'asleep', 'a new turn leaves the old question behind');
  assert.equal(row('Plan in the terminal').state, 'waiting'); assert.equal(wait('04').needs, 'Rewrite the whole module or only the parser?');
  assert.equal(wait('04').blocked, false, 'its turn stands still in its own window: Huddle cannot answer that one');
  assert.equal(row('Picked in the terminal').state, 'working', 'you picked there: it is working again');
  assert.equal(wait('06').needs, 'Should I merge it into main now, or wait for your review?', 'an answer that ends on a question'); assert.equal(wait('06').blocked, true);
  assert.equal(row('Trailing word').state, 'asleep', '"more?" is not a question to you');
  assert.ok(!waits.has(W('08')), 'a question older than 3 days is left alone');
  assert.equal(wait('09').headless, true, 'a script-run session waits too, marked so the menu bar leaves it out');
  assert.deepEqual([...waits.keys()].sort(), [W('01'), W('04'), W('06'), W('09')], 'and nobody else waits');
  const brainSees = require('./map').text(require('./map').rows({ about: {}, list }));
  assert.match(brainSees, /\[Codex\] "Staging data pull".*\| waiting on you.*NEEDS YOU: Which database should the export read from\?/, 'the brain is told who needs you and what it asks');
  console.log('ok waiting: a Codex session that asked a question (its ask tool, or the end of its answer) is waiting on you, with the question');

  // 1b. Old sessions are compressed (.jsonl.zst): read with Node's zstd, else the zstd command; neither = left out, no crash.
  const zcmd = ['/opt/homebrew/bin/zstd', '/usr/local/bin/zstd'].find(p => fs.existsSync(p));
  const pack = zlib.zstdCompressSync ? (t) => zlib.zstdCompressSync(Buffer.from(t)) : zcmd ? (t) => spawnSync(zcmd, ['-c'], { input: t }).stdout : null;
  if (pack) {
    seed('01a2785b-6c26-7d31-8df0-00000000000a', a, { name: 'Compressed one', zst: pack, lines: turn(now - 25 * MIN, 'pack me', 'Packed.') });
    const z = sessions.list().find(x => x.name === 'Compressed one');
    assert.ok(z, 'a .jsonl.zst session is listed'); assert.equal(z.turn.text, 'Packed.');
    console.log('ok compressed: a .jsonl.zst session is read');
  } else console.log('skip compressed: no zstd on this machine');
  seed('01a2785b-6c26-7d31-8df0-00000000000b', a, { name: 'Broken file', zst: () => Buffer.from('not zstd') });
  assert.ok(!sessions.list().some(x => x.name === 'Broken file'), 'an unreadable file is skipped');

  // 2. Outbound: the pipe, started by Codex (it says who it is when it connects) in proj-b, asks the session in "proj a".
  const client = new Client({ name: 'codex-mcp-client', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, 'server.js')], cwd: b, env: process.env }));
  const tools = (await client.listTools()).tools.map(t => t.name);
  assert.ok(tools.includes('huddle_ask') && tools.includes('huddle_wait'));
  const seen = (await client.callTool({ name: 'huddle_sessions', arguments: {} })).content[0].text;
  assert.match(seen, /Billing webhooks \(Codex\)/); assert.doesNotMatch(seen, /Invoice export/, 'the asking Codex session is not offered to itself');
  const ren = (await client.callTool({ name: 'huddle_rename', arguments: { session: 'Billing webhooks', new_name: 'x' } })).content[0].text;
  assert.match(ren, /is a Codex session; Codex names its own sessions/);
  const prev = (await client.callTool({ name: 'huddle_ask', arguments: { to: 'billing webhooks', message: 'x' } })).content[0].text;
  assert.match(prev, /Preview/); assert.match(prev, /asleep: will wake it/);
  const sent = (await client.callTool({ name: 'huddle_ask', arguments: { to: 'billing webhooks', message: 'What codeword did I give you?', confirmed: true } })).content[0].text;
  const id = /Message id (\S+?)\./.exec(sent)?.[1]; assert.ok(id, sent);
  // 3. Inbound: deliver.js (started by the server) wakes the Codex session with `codex exec resume <id> -` and stores its answer.
  const got = (await client.callTool({ name: 'huddle_wait', arguments: { id, timeout_s: 30 } })).content[0].text;
  await client.close();
  assert.match(got, /Billing webhooks answered:\s+The codeword is KIWI-42\./, got);
  const m = mailbox.get(id), call = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), 'utf8'));
  assert.equal(m.from.source, 'codex'); assert.equal(m.from.name, 'Invoice export', 'the sender is the Codex session in that folder');
  assert.equal(m.to.source, 'codex'); assert.equal(m.resumedAs, A, 'same session, no copy'); assert.equal(m.viaCopy, false);
  assert.deepEqual(call.args, ['exec', 'resume', A, '-', '--json', '--skip-git-repo-check']);
  assert.match(call.stdin, /^Message from the Codex session "Invoice export"/, 'the message goes in on stdin');
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(a), 'woken in its own folder'); assert.equal(call.unattended, '1'); assert.equal(call.depth, '1');
  console.log('ok outbound + inbound: a Codex session asked another through the pipe; it was resumed by id and its answer came back');

  // 4. A record with no source (the menu bar, a group room) still goes to Codex: the id is looked up. Steps show while it works.
  let r = mailbox.create({ from: { id: null, name: 'You (menu bar)', cwd: tmp }, to: { id: A, name: s.name, cwd: a }, text: '-codeword? (starts with a dash)' });
  spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), r.id], { env: process.env });
  assert.equal(mailbox.get(r.id).status, 'answered', mailbox.get(r.id).error); assert.match(mailbox.get(r.id).reply, /KIWI-42/);
  assert.match(JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), 'utf8')).stdin, /-codeword\? \(starts with a dash\)/);
  const steps = []; const w = await codex.wake({ id: A, cwd: a }, 'x', { onStep: (t) => steps.push(t) });
  assert.deepEqual(steps, ['Running grep -r codeword .', 'Writing the answer']); assert.deepEqual(w, { text: 'The codeword is KIWI-42.', sessionId: A });
  assert.deepEqual(await codex.wake({ id: null, cwd: a }, 'x'), { text: 'No codeword.', sessionId: 'new-thread' }, 'no id = a new session; its id comes from thread.started');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'last-call.json'), 'utf8')).args, ['exec', '-', '--json', '--skip-git-repo-check', '-c', 'sandbox_mode="workspace-write"'], 'a new session is started to do work: it may change files in its folder');
  console.log('ok deliver finds a Codex session by id alone; steps are reported; a new session gets its id');

  // 4b. A group room with two Codex members: both are woken for both rounds (round 2 resumes the same session), then
  // one combined answer. The combining is a throwaway `claude`; a stand-in here (team.js looks in ~/.local/bin first).
  fs.mkdirSync(path.join(tmp, '.local', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.local', 'bin', 'claude'), `#!${process.execPath}\nconst p = process.argv[3]; console.log(JSON.stringify({ result: 'Combined: ' + (p.match(/The codeword is KIWI-42|No codeword/g) || []).join(' / ') }));`, { mode: 0o755 });
  const team = require('./team');
  const picked = team.findAll(['billing webhooks', 'invoice export']).picked; assert.deepEqual(picked.map(x => x.source), ['codex', 'codex'], 'both found by name');
  const room = team.start({ from: { id: null, name: 'You (menu bar)', cwd: tmp }, members: picked, question: 'What is the codeword?' });
  let done; for (let i = 0; i < 150 && !['answered', 'failed'].includes((done = mailbox.get(room.id)).status); i++) await new Promise(res => setTimeout(res, 200));
  assert.equal(done.status, 'answered', done.error || done.status);
  assert.deepEqual(done.rounds.map(rd => rd.map(x => `${x.name}: ${x.text}`)), Array(2).fill(['Billing webhooks: The codeword is KIWI-42.', 'Invoice export: No codeword.']));
  assert.match(done.reply, /^Combined: The codeword is KIWI-42 \/ No codeword/);
  assert.equal(mailbox.all().filter(x => x.team === room.id && x.status === 'answered' && [A, B].includes(x.resumedAs)).length, 4, 'four wakes, each of the same session');
  console.log('ok group room: two Codex sessions answered both rounds and one combined answer came back');

  // 5. Signed out: Codex prints one line and stops. Huddle says what to do.
  fakeCodex('console.error("Error: Not logged in. Run `codex login` or set CODEX_API_KEY."); process.exit(1);');
  r = mailbox.create({ from: { id: null, name: 'test', cwd: tmp }, to: { id: A, name: s.name, cwd: a, source: 'codex' }, text: 'codeword?' });
  spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), r.id], { env: process.env });
  assert.equal(mailbox.get(r.id).status, 'failed'); assert.match(mailbox.get(r.id).error, /signed out.*codex login/);
  console.log('ok signed out: fails at once with "run codex login"');
  // 6. The session is gone (Codex exits 0 and says so on stderr), a failed turn, a crash, no command: the reason is kept.
  fakeCodex(`console.error('Error: thread/resume: thread/resume failed: no rollout found for thread id x (code -32600)');`);
  await assert.rejects(codex.wake({ id: A, cwd: a }, 'x'), /no longer has that session/);
  fakeCodex(`console.log(JSON.stringify({ type: 'thread.started', thread_id: 'x' })); console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'usage limit reached' } })); process.exit(1);`);
  await assert.rejects(codex.wake({ id: A, cwd: a }, 'x'), /codex exited 1: usage limit reached/);
  fakeCodex(`console.error('boom'); process.exit(2);`);
  await assert.rejects(codex.wake({ id: A, cwd: a }, 'x'), /codex exited 2: boom/);
  await assert.rejects(codex.wake({ id: A, cwd: a }, 'x', { run: path.join(tmp, 'no-such-codex') }), /codex command isn't installed/);
  fakeCodex(`setTimeout(() => {}, 60000);`);
  await assert.rejects(codex.wake({ id: A, cwd: a }, 'x', { timeout: 300 }), /didn't finish in time/);
  console.log('ok codex errors are reported');

  // 7. install-codex.sh: backs the config up once, then runs `codex mcp add huddle --env HUDDLE_CLIENT=codex -- <node> <pipe>/server.js`.
  const conf = path.join(process.env.CODEX_HOME, 'config.toml'); fs.writeFileSync(conf, 'model = "x"\n');
  fakeCodex(`const fs = require('fs'); const a = process.argv.slice(2); if (a[0] === '--version') { console.log('codex-cli 0.0.0'); process.exit(0); }
fs.writeFileSync(process.env.CODEX_HOME + '/install-call.json', JSON.stringify(a)); fs.appendFileSync(process.env.CODEX_HOME + '/config.toml', '[mcp_servers.huddle]\\n'); console.log("Added global MCP server 'huddle'.");`);
  for (let i = 0; i < 2; i++) { const run = spawnSync('sh', [path.join(__dirname, 'install-codex.sh')], { env: process.env, encoding: 'utf8' }); assert.equal(run.status, 0, run.stdout + run.stderr); }
  const add = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'install-call.json'), 'utf8'));
  assert.deepEqual(add.slice(0, 6), ['mcp', 'add', 'huddle', '--env', 'HUDDLE_CLIENT=codex', '--']); assert.match(add[6], /node$/); assert.equal(add[7], path.join(__dirname, 'server.js'));
  assert.equal(fs.readFileSync(conf + '.before-huddle', 'utf8'), 'model = "x"\n', 'the backup is the config from before the FIRST run');
  console.log('ok install: config backed up once, Huddle added through `codex mcp add`');
  console.log('all passed');
}

// CODEX_LIVE=agent: a real throwaway Codex session (needs a signed-in Codex); asked through deliver.js, it recalls the codeword.
// The session is left on disk under the name of its first prompt ("Huddle test. Remember…"); remove it with `codex delete --force <id>`.
async function liveAgent() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-codex-live-'));
  console.log('codex:', codex.bin());
  const made = await codex.wake({ id: null, cwd: dir }, 'Huddle test. Remember this codeword for later: KIWI-42. Reply only "ok".');
  const row = sessions.list({ includeUnnamed: true }).find(x => x.id === made.sessionId && x.source === 'codex');
  console.log('1. throwaway Codex session', made.sessionId, '| listed:', !!row, '| last answer on disk:', JSON.stringify(sessions.lastAnswer(made.sessionId)));
  const m = mailbox.create({ from: { id: null, name: 'codex live test', cwd: dir }, to: { id: made.sessionId, name: 'throwaway', cwd: dir }, text: 'What codeword did I give you earlier? Answer with just the codeword.' });
  spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { stdio: 'inherit', env: process.env });
  const done = mailbox.get(m.id); fs.rmSync(path.join(mailbox.DIR, `${m.id}.json`), { force: true });
  console.log('2. status', done.status, '| reply:', done.reply || done.error, '| resumed as', done.resumedAs === made.sessionId ? 'same session id' : `NEW id ${done.resumedAs}`);
  console.log(/KIWI-42/.test(done.reply || '') && !!row ? 'PASS' : 'FAIL', '| remove the throwaway with: codex delete --force', made.sessionId);
}
(LIVE === 'agent' ? liveAgent() : stub()).catch(e => { console.error('FAIL', e); process.exit(1); });

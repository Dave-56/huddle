// node pipe/grok-test.js — Grok support against a fake `grok` command and fake session files (no Grok account, no browser).
// Uses a throwaway HOME and GROK_HOME: nothing real is read or written.
// Live checks (need a signed-in Grok / an open grok.com tab) are at the bottom: GROK_LIVE=agent or GROK_LIVE=web.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const LIVE = process.env.GROK_LIVE || '';
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-grok-'))); // real path: what a process sees as its folder
if (!LIVE) { process.env.HOME = tmp; process.env.GROK_HOME = path.join(tmp, '.grok'); }
process.env.HUDDLE_QUIET = '1';
const assert = require('node:assert');
const { spawnSync, execFileSync } = require('node:child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const mailbox = require('./mailbox');
const grok = require('./grok');
const sessions = require('./sessions');
const ew = require('./elsewhere');

// A session on disk the way Grok keeps it: sessions/<url-encoded folder>/<id>/summary.json + updates.jsonl.
function seed(id, cwd, title, turns) {
  const dir = path.join(process.env.GROK_HOME, 'sessions', encodeURIComponent(cwd), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ title, model: 'grok-build', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), message_count: turns.length, parent_session_id: null }));
  fs.writeFileSync(path.join(dir, 'updates.jsonl'), turns.map(([who, text]) => JSON.stringify({ sessionUpdate: who === 'me' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text } })).join('\n') + '\n');
  const old = new Date(Date.now() - 10 * 60000); for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), old, old); // asleep, not "working"
  return dir;
}
// A stand-in for the grok command: answers `-p <text> --resume <id> --output-format json` from the session's own file.
function fakeGrok(body) {
  const bin = path.join(process.env.GROK_HOME, 'bin'); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'grok'), `#!${process.execPath}\n${body}`, { mode: 0o755 });
}
const ANSWERS = `const fs = require('fs'), path = require('path'); const a = process.argv.slice(2); const at = (f) => a[a.indexOf(f) + 1];
fs.writeFileSync(path.join(process.env.GROK_HOME, 'last-call.json'), JSON.stringify({ args: a, cwd: process.cwd(), unattended: process.env.HUDDLE_UNATTENDED, depth: process.env.HUDDLE_DEPTH }));
const id = at('--resume'), root = path.join(process.env.GROK_HOME, 'sessions'); let said = '';
for (const d of fs.readdirSync(root)) { try { said = fs.readFileSync(path.join(root, d, id, 'updates.jsonl'), 'utf8'); } catch {} }
console.log('A new version of Grok Build is available');
console.log(JSON.stringify({ text: /KIWI-42/.test(said) ? 'The codeword is KIWI-42.' : 'No codeword.', stopReason: 'EndTurn', sessionId: id }));`;

async function stub() {
  const a = path.join(tmp, 'proj a'), b = path.join(tmp, 'proj-b'); fs.mkdirSync(a); fs.mkdirSync(b);
  seed('11111111-aaaa-4aaa-8aaa-111111111111', a, 'Pricing page copy', [['me', 'Remember this codeword: '], ['me', 'KIWI-42'], ['grok', 'Got '], ['grok', 'it.']]);
  seed('22222222-bbbb-4bbb-8bbb-222222222222', b, 'Billing webhooks', [['me', 'hello'], ['grok', 'Hi.']]);
  // waiting on you (pipe/asks.js): lines the way Grok's guide says it writes them ({ timestamp, method, params: { update } }).
  const up = (update, t = Math.floor(Date.now() / 1000) - 600) => JSON.stringify({ timestamp: t, timestamp_us: t * 1e6, method: 'session/update', params: { sessionId: 'x', update } });
  const me = (text) => up({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } }), it = (text) => up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  const asksYou = (id, extra = {}) => up({ sessionUpdate: 'tool_call', toolCallId: id, title: 'Ask', kind: 'other', status: 'in_progress', toolName: 'ask_user_question', rawInput: { questions: [{ question: 'Red or blue for the banner?', options: [{ label: 'Red' }, { label: 'Blue' }] }] }, ...extra });
  const raw = (n, title, lines, { fresh = false } = {}) => { const id = `33333333-cccc-4ccc-8ccc-0000000000${n}`, dir = seed(id, a, title, []); fs.writeFileSync(path.join(dir, 'updates.jsonl'), lines.join('\n') + '\n');
    const at = new Date(Date.now() - (fresh ? 0 : 10 * 60000)); for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), at, at); return id; };
  const W = {
    asks: raw('01', 'Banner color', [me('make the banner'), it('One thing first.'), asksYou('t1')]),
    picked: raw('02', 'Banner picked', [me('make the banner'), asksYou('t2'), up({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'completed', rawOutput: { answers: ['Blue'] } }), it('Blue it is.')]),
    timedOut: raw('03', 'Banner timed out', [me('make the banner'), asksYou('t3'), up({ sessionUpdate: 'tool_call_update', toolCallId: 't3', status: 'failed' })]),
    late: raw('04', 'Banner late input', [me('make the banner'), up({ sessionUpdate: 'tool_call', toolCallId: 't4', title: 'AskQuestion', kind: 'other', status: 'pending' }), up({ sessionUpdate: 'tool_call_update', toolCallId: 't4', status: 'in_progress', rawInput: { question: 'Which font?' } })]),
    ends: raw('05', 'Deploy check', [me('build it'), it('Built and the tests pass.\n\n'), it('Should I deploy it to production now?')]),
    other: raw('06', 'Reading files', [me('look around'), up({ sessionUpdate: 'tool_call', toolCallId: 't6', title: 'Read', kind: 'read', status: 'in_progress', toolName: 'read_file', rawInput: { path: 'a.js' } })]),
    busy: raw('07', 'Still writing', [me('build it'), it('Should I deploy it to production now?')], { fresh: true }),
    mine: raw('08', 'My own question', [me('build it'), it('Built.'), me('did it pass?')]),
  };
  fakeGrok(ANSWERS);

  // 1. Listing: both show in Huddle's one session list, named, source "grok", with topic + last answer + folder.
  const list = sessions.list();
  const s = list.find(x => x.name === 'Pricing page copy');
  assert.ok(s, 'Grok session is in sessions.list()');
  assert.equal(s.source, 'grok'); assert.equal(s.cwd, a); assert.equal(s.state, 'asleep'); assert.equal(s.open, false);
  assert.equal(s.topic, 'Remember this codeword: KIWI-42', 'your prompt, pieces joined');
  assert.equal(sessions.lastAnswer(s.id), 'Got it.', 'its reply, pieces joined');
  assert.equal(sessions.resolve('pricing page').match?.id, s.id, 'found by name');
  assert.equal(sessions.rename(s.id, 'x'), false, 'Grok sessions are not renamed from outside');
  console.log('ok listed: Grok sessions in the list with name, topic, last answer, source grok');

  // 1a. Waiting on you: the same state, words and list a Claude Code session gets.
  const row = (id) => list.find(x => x.id === id), waits = sessions.waiting();
  assert.equal(row(W.asks).state, 'waiting'); assert.equal(row(W.asks).needs, 'Red or blue for the banner?', 'the question it asked with its own tool, word for word');
  assert.deepEqual({ ...waits.get(W.asks), since: 0 }, { pid: null, jobId: null, since: 0, name: 'Banner color', cwd: a, headless: false, state: 'waiting', needs: 'Red or blue for the banner?', blocked: false, asked: true, source: 'grok' }, 'in sessions.waiting(); the question sits in Grok\'s own window');
  assert.equal(row(W.picked).state, 'asleep', 'you picked: no longer waiting'); assert.equal(row(W.timedOut).state, 'asleep', 'Grok gave up on the question');
  assert.equal(waits.get(W.late).needs, 'Which font?', 'the question can arrive after the call is announced');
  assert.equal(waits.get(W.ends).needs, 'Should I deploy it to production now?', 'an answer that ends on a question'); assert.equal(waits.get(W.ends).blocked, true, 'its turn is over: a message answers it');
  assert.equal(row(W.other).state, 'asleep', 'any other tool call is not a question'); assert.equal(row(W.busy).state, 'working', 'still writing: not yet');
  assert.equal(row(W.mine).state, 'asleep', 'your own question is not its question');
  assert.deepEqual([...waits.keys()].sort(), [W.asks, W.late, W.ends].sort(), 'and nobody else waits');
  console.log('ok waiting: a Grok session that asked a question (its ask tool, or the end of its answer) is waiting on you, with the question');

  // 2. Outbound: the pipe, started by Grok (it says who it is when it connects) in proj-b, asks the session in "proj a".
  const client = new Client({ name: 'grok-build', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, 'server.js')], cwd: b, env: process.env }));
  const tools = (await client.listTools()).tools.map(t => t.name);
  assert.ok(tools.includes('huddle_ask') && tools.includes('huddle_wait'));
  const seen = (await client.callTool({ name: 'huddle_sessions', arguments: {} })).content[0].text;
  assert.match(seen, /Pricing page copy \(Grok\)/); assert.doesNotMatch(seen, /Billing webhooks/, 'the asking Grok session is not offered to itself');
  const prev = (await client.callTool({ name: 'huddle_ask', arguments: { to: 'pricing page copy', message: 'x' } })).content[0].text;
  assert.match(prev, /Preview/); assert.match(prev, /asleep: will wake it/);
  const sent = (await client.callTool({ name: 'huddle_ask', arguments: { to: 'pricing page copy', message: 'What codeword did I give you?', confirmed: true } })).content[0].text;
  const id = /Message id (\S+?)\./.exec(sent)?.[1]; assert.ok(id, sent);
  // 3. Inbound: deliver.js (started by the server) wakes the Grok session with `grok -p … --resume <id>` and stores its answer.
  const got = (await client.callTool({ name: 'huddle_wait', arguments: { id, timeout_s: 30 } })).content[0].text;
  await client.close();
  assert.match(got, /Pricing page copy answered:\s+The codeword is KIWI-42\./, got);
  const m = mailbox.get(id), call = JSON.parse(fs.readFileSync(path.join(process.env.GROK_HOME, 'last-call.json'), 'utf8'));
  assert.equal(m.from.source, 'grok'); assert.equal(m.from.name, 'Billing webhooks', 'the sender is the Grok session in that folder');
  assert.equal(m.to.source, 'grok'); assert.equal(m.resumedAs, s.id, 'same session, no copy'); assert.equal(m.viaCopy, false);
  assert.deepEqual(call.args.slice(2), ['--resume', s.id, '--output-format', 'json']); assert.equal(call.args[0], '-p');
  assert.match(call.args[1], /Message from the Grok session "Billing webhooks"/);
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(a), 'woken in its own folder'); assert.equal(call.unattended, '1'); assert.equal(call.depth, '1');
  console.log('ok outbound + inbound: a Grok session asked another through the pipe; it was resumed by id and its answer came back');

  // 4. A record with no source (the menu bar, a group room) still goes to Grok: the id is looked up.
  let r = mailbox.create({ from: { id: null, name: 'test', cwd: tmp }, to: { id: s.id, name: s.name, cwd: a }, text: 'codeword?' });
  spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), r.id], { env: process.env });
  assert.equal(mailbox.get(r.id).status, 'answered', mailbox.get(r.id).error); assert.match(mailbox.get(r.id).reply, /KIWI-42/);
  console.log('ok deliver finds a Grok session by id alone');

  // 5. Signed out: Grok prints a sign-in link and waits for a browser. Huddle stops it and says what to do.
  fakeGrok(`console.log('Signing in with Grok...\\n\\nOpen this URL to sign in:\\n  https://example.invalid/'); setTimeout(() => {}, 60000);`);
  r = mailbox.create({ from: { id: null, name: 'test', cwd: tmp }, to: { id: s.id, name: s.name, cwd: a, source: 'grok' }, text: 'codeword?' });
  const t0 = Date.now(); spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), r.id], { env: process.env });
  assert.equal(mailbox.get(r.id).status, 'failed'); assert.match(mailbox.get(r.id).error, /signed out.*grok login/); assert.ok(Date.now() - t0 < 20000, 'does not hang');
  console.log('ok signed out: fails at once with "run grok login"');
  // 6. A crash: the reason is kept.
  fakeGrok(`console.error('boom'); process.exit(1);`);
  await assert.rejects(grok.wake({ id: s.id, cwd: a }, 'x'), /grok exited 1: boom/);
  console.log('ok grok error is reported');

  // 7. grok.com chats: one table says which site a tab is (list / send / read are checked live: GROK_LIVE=web).
  assert.equal(ew.siteOf('https://grok.com/c/4383930a-e5d1-443f-b1ef-d25afa5bf12c?rid=1'), 'grok');
  assert.equal(ew.siteOf('https://chatgpt.com/c/6b1839b5'), 'chatgpt'); assert.equal(ew.siteOf('https://chatgpt.com/dots/abc'), 'dot');
  assert.equal(ew.siteOf('https://claude.ai/chat/abc'), 'claude'); assert.equal(ew.siteOf(null), 'chatgpt'); assert.equal(ew.BOT.grok, 'Grok');
  console.log('ok site table');
  console.log('all passed');
}

// GROK_LIVE=agent: a real throwaway Grok session (needs `grok login`); asked through deliver.js, it recalls the codeword.
async function liveAgent() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-grok-live-'));
  const made = await grok.wake({ id: null, cwd: dir }, 'Huddle test. Remember this codeword for later: KIWI-42. Reply only "ok".');
  console.log('1. throwaway Grok session', made.sessionId, '| listed:', !!sessions.list({ includeUnnamed: true }).find(x => x.id === made.sessionId && x.source === 'grok'));
  const m = mailbox.create({ from: { id: null, name: 'grok live test', cwd: dir }, to: { id: made.sessionId, name: 'throwaway', cwd: dir, source: 'grok' }, text: 'What codeword did I give you earlier? Answer with just the codeword.' });
  spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { stdio: 'inherit', env: process.env });
  const done = mailbox.get(m.id); fs.rmSync(path.join(mailbox.DIR, `${m.id}.json`), { force: true });
  console.log('2. status', done.status, '| reply:', done.reply || done.error, '| resumed as', done.resumedAs === made.sessionId ? 'same session id' : `NEW id ${done.resumedAs}`);
  console.log(/KIWI-42/.test(done.reply || '') ? 'PASS' : 'FAIL');
}
// GROK_LIVE=web: needs a grok.com chat open in Comet/Chrome. Sends ONE short test message into the first one and reads the reply.
async function liveWeb() {
  const chat = (await ew.list()).find(c => c.site === 'grok');
  if (!chat) return console.log('No grok.com chat is open (open one at https://grok.com/c/… and run again).');
  console.log('1. listed:', chat.name, '|', chat.browser);
  const reply = await ew.ask(chat, 'Huddle test: reply with the word ok', { timeout: 90000 });
  console.log('2. sent, reply:', JSON.stringify(reply), '| lastReply agrees:', (await ew.lastReply(chat)) === reply);
}
(LIVE === 'agent' ? liveAgent() : LIVE === 'web' ? liveWeb() : stub()).catch(e => { console.error('FAIL', e); process.exit(1); });

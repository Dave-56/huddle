// node menubar/onboard-test.js — onboarding's logic, offline. No Electron, no prompts, nothing sent to a real session or chat.
// Uses a throwaway HOME, a stand-in for Electron, and (for the "a URL is set" case) a web server on this machine only.
//   1. which first request is suggested, given sessions, chats and the pain picked
//   2. what the research payload holds, and that nothing is posted without a URL
//   3. the first request's run (onboarding.js) against stand-ins for the app's send path: working → done / failed
//   4. what lands in ~/Huddle/onboarding.json, and what is posted when a URL is set
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), assert = require('node:assert'), Module = require('node:module');
const HOME = process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'onboard-'));
delete process.env.HUDDLE_RESEARCH_URL;
const logic = require('./onboard-logic');
const now = Date.now(), MIN = 60000;
let n = 0;
const ok = (name, cond, detail) => { n++; assert.ok(cond, name + (detail ? ' ' + JSON.stringify(detail) : '')); console.log('ok', name); };
const is = (name, got, want) => { n++; assert.deepStrictEqual(got, want, name); console.log('ok', name); };
const s = (id, name, o = {}) => ({ id, name, title: name, source: 'claude', topic: '', state: 'asleep', open: false, headless: false, lastActive: now - 30 * MIN, turn: null, ...o });
const c = (id, name, site = 'chatgpt') => ({ id: 'chat:' + id, kind: 'chat', site, name, url: 'https://example.com/' + id, browser: 'Comet' });

// ---- 1. the suggested request ----
const checkout = s('s1', 'Checkout', { open: true, state: 'open' }), landing = s('s2', 'Landing page'), tagline = s('s3', 'Tagline ideas', { source: 'grok' });
const all = [checkout, landing, tagline], plan = c('c1', 'Launch Plan');
let g = logic.suggest({ pain: 'copy', sessions: all, chats: [plan] });
is('copy: chat → a session that is not open', [g.template, g.text, g.plan], ['copy', 'Send the latest reply from my Launch Plan chat to my Landing page session.', { kind: 'forward', fromId: 'chat:c1', toId: 's2', note: '' }]);
is('copy: the agents shown are the real chat and session', g.agents.map(a => `${a.tool} · ${a.name}`), ['ChatGPT · Launch Plan', 'Claude Code · Landing page']);
g = logic.suggest({ pain: 'copy', sessions: [checkout], chats: [plan] });
is('copy: only an open session → still offered, and marked open (a copy answers)', [g.template, g.agents[1].open], ['copy', true]);
g = logic.suggest({ pain: 'copy', sessions: all, chats: [] });
is('copy with no chat connected → falls back to track, and says why', [g.template, g.fallback, g.text, g.why], ['track', true, 'Tell me which of my agents need my attention.', 'No browser chat is connected yet, so here is one Huddle can do right now.']);
g = logic.suggest({ pain: 'copy', sessions: [], chats: [plan] });
is('copy with a chat but no session → track', [g.template, g.fallback], ['track', true]);
g = logic.suggest({ pain: 'context', sessions: all, chats: [plan] });
is('context: the chat’s latest reply → a closed session, with a note', [g.template, g.text, g.plan.toId, !!g.plan.note], ['context', 'Bring my Landing page session up to speed with the latest reply in my Launch Plan chat.', 's2', true]);
g = logic.suggest({ pain: 'context', sessions: [checkout], chats: [plan] });
is('context: every session open → not offered (an open one would not keep it)', [g.template, g.fallback, /open/.test(g.why)], ['track', true, true]);
g = logic.suggest({ pain: 'context', sessions: all, chats: [] });
is('context with no chat → track', g.template, 'track');
g = logic.suggest({ pain: 'find', sessions: all, chats: [] });
is('find: asks by a word that is in one session’s name only', [g.template, g.text, g.plan], ['find', 'Find my session with “Checkout” in its name.', { kind: 'find', query: 'Checkout' }]);
g = logic.suggest({ pain: 'find', sessions: [s('a', 'api'), s('b', 'api v2')], chats: [] });
is('find: no word of its own → asks by the full name', [g.text, g.plan.query], ['Find my session called api.', 'api']);
is('find with no sessions → track', logic.suggest({ pain: 'find', sessions: [], chats: [plan] }).template, 'track');
g = logic.suggest({ pain: 'coordinate', sessions: all, chats: [] });
is('coordinate: two sessions, another tool reviews the newest one', [g.template, g.text, g.plan.ids], ['coordinate', 'Ask my Tagline ideas and Checkout sessions to review Checkout’s latest work together.', ['s3', 's1']]);
g = logic.suggest({ pain: 'coordinate', sessions: [checkout], chats: [plan] });
is('coordinate with one session → track, and says why', [g.template, g.why], ['track', 'That one needs two sessions, and Huddle found 1. Here is one it can do right now.']);
g = logic.suggest({ pain: 'track', sessions: [], chats: [] });
is('track: always there, needs nothing', [g.template, g.fallback, g.agents, g.plan], ['track', false, [], { kind: 'track' }]);
for (const pain of ['other', null, undefined, 'nonsense']) is(`pain ${pain}: track, not a fallback, no reason needed`, (({ template, fallback, why }) => [template, fallback, why])(logic.suggest({ pain, sessions: all, chats: [plan] })), ['track', false, '']);
g = logic.suggest({ pain: 'coordinate', sessions: [s('h1', 'script run', { headless: true }), s('u1', null), landing], chats: [] });
is('scripts’ own runs and unnamed sessions are never picked', g.template, 'track');
for (const pain of ['copy', 'context', 'find', 'coordinate', 'track']) {
  const got = logic.suggest({ pain, sessions: all, chats: [plan] });
  ok(`${pain}: every name in the request is a real one`, got.agents.every(a => got.text.includes(a.name)) && got.template === pain, got.text);
}

// what the instant ones answer
is('track: says who needs you', logic.glanceText({ needs: ['Checkout'], working: ['Landing page', 'Tagline ideas'] }, 3), 'One needs you: Checkout. 2 are working: Landing page, Tagline ideas.');
is('track: nobody', logic.glanceText({ needs: [], working: [] }, 0), 'None need you right now. No sessions are open.');
is('track: idle ones', logic.glanceText({ needs: [], working: [] }, 2), 'None need you right now, and none are working. 2 sessions are open and idle.');
is('find: one match', logic.foundText({ match: { ...landing, lastActive: now - 12 * MIN }, candidates: [landing] }, 'Landing', now).text, 'It’s Claude Code · Landing page, last active 12m ago.');
is('find: no match is a plain no', logic.foundText({ match: null, candidates: [] }, 'zzz'), { ok: false, text: 'I don’t see a session with “zzz” in its name.' });

// screen 1
let f = logic.found([s('a', 'A', { turn: { text: '**Say:** Done.\n\nAll tests pass.', at: now } }), s('b', 'B', { source: 'grok', topic: 'ten taglines' }), s('c', 'C'), s('d', 'D'), s('e', 'E')]);
is('found: counts, rows and the rest', [f.lead, f.rows.length, f.more, f.rows[0].said, f.rows[1].said, f.rows[1].tool], ['Huddle found 5 sessions across Claude Code and Grok on your Mac.', 4, 1, 'Done. All tests pass.', 'You asked: ten taglines', 'Grok']);
is('found: one tool is named, not counted', logic.found([landing]).lead, 'Huddle found 1 Claude Code session on your Mac.');
const cx = (id, name, o = {}) => s(id, name, { source: 'codex', ...o });
f = logic.found([cx('k1', 'Billing webhooks', { topic: 'retry failed deliveries' }), cx('k2', 'Invoice export'), cx('k3', 'Flaky login test')]);
is('found: only Codex', [f.lead, f.tools, f.rows[0].src, f.rows[0].tool, f.rows[0].said], ['Huddle found 3 Codex sessions on your Mac.', 1, 'codex', 'Codex', 'You asked: retry failed deliveries']);
is('found: only Grok', logic.found([tagline, s('g2', 'Names', { source: 'grok' })]).lead, 'Huddle found 2 Grok sessions on your Mac.');
is('found: three tools, the one with the most sessions named first', logic.found([landing, tagline, cx('k1', 'Billing webhooks'), cx('k2', 'Invoice export')]).lead, 'Huddle found 4 sessions across Codex, Claude Code and Grok on your Mac.');
// many new Claude Code sessions, two older Codex ones: the rows are a mix, still newest first
const lots = [...Array.from({ length: 120 }, (_, i) => s('c' + i, 'Claude ' + i, { lastActive: now - i * MIN })), cx('k1', 'Billing webhooks', { lastActive: now - 5000 * MIN }), cx('k2', 'Invoice export', { lastActive: now - 6000 * MIN })];
f = logic.found(lots);
is('found: rows mix the tools', [f.lead, f.rows.map(r => `${r.tool} · ${r.name}`), f.more], ['Huddle found 122 sessions across Claude Code and Codex on your Mac.', ['Claude Code · Claude 0', 'Claude Code · Claude 1', 'Codex · Billing webhooks', 'Codex · Invoice export'], 118]);
f = logic.found([...lots.slice(0, 120), cx('k1', 'Billing webhooks', { lastActive: now - 5000 * MIN })]);
is('found: a tool with one session gets one row', f.rows.map(r => r.tool), ['Claude Code', 'Claude Code', 'Claude Code', 'Codex']);
is('found: fewer sessions than rows', logic.found([landing, cx('k1', 'Billing webhooks')]).rows.length, 2);
is('tools preselected: a Codex session counts', logic.detectTools([cx('k1', 'Billing webhooks')], () => false, '/Users/x'), ['Codex']);
// Codex sessions in the first request: sent to like any session, and picked as the other tool for a review
g = logic.suggest({ pain: 'copy', sessions: [checkout, cx('k1', 'Billing webhooks')], chats: [plan] });
is('copy: to a Codex session', [g.text, g.agents[1].src, g.agents[1].tool, g.plan.toId], ['Send the latest reply from my Launch Plan chat to my Billing webhooks session.', 'codex', 'Codex', 'k1']);
g = logic.suggest({ pain: 'coordinate', sessions: [checkout, landing, cx('k1', 'Billing webhooks')], chats: [] });
is('coordinate: a Codex session reviews', [g.agents.map(a => `${a.tool} · ${a.name}`), g.plan.ids], [['Codex · Billing webhooks', 'Claude Code · Checkout'], ['k1', 's1']]);
is('find: a Codex session is named with its tool', logic.foundText({ match: cx('k1', 'Billing webhooks', { lastActive: now - 5 * MIN }), candidates: [] }, 'billing', now).text, 'It’s Codex · Billing webhooks, last active 5m ago.');
is('found: none (no sample rows)', (({ total, rows, lead }) => [total, rows, lead])(logic.found([])), [0, [], 'Huddle didn’t find any sessions on this Mac yet.']);
is('tools preselected: only what is on this Mac', logic.detectTools([tagline], (p) => p === '/Applications/Cursor.app', '/Users/x'), ['Grok', 'Cursor']);
is('tools preselected: nothing found → none', logic.detectTools([], () => false, '/Users/x'), []);

// ---- 2. the research payload ----
const full = { v: 1, startedAt: 'x', uses: ['Building software', 'made up'], tools: ['Claude Code', 'Grok'], pain: 'other', painText: '  my own   words ', completed: true, firstRequest: { tried: true, succeeded: true, template: 'copy' }, secondsToFirstSuccess: 93.4,
  lastScreen: 6, request: 'Send the latest reply from my Launch Plan chat…', sessions: ['Checkout'], reply: 'secret' };
is('payload: exactly these fields', logic.payload(full), { v: 1, completed: true, uses: ['Building software'], tools: ['Claude Code', 'Grok'], pain: 'other', painText: 'my own words', firstRequestSucceeded: true, secondsToFirstSuccess: 93 });
ok('payload: no session name, chat name, request text or reply', !/Checkout|Launch Plan|secret|Send the latest/.test(JSON.stringify(logic.payload(full))));
is('payload: skipped screens have no key at all', logic.payload({ completed: false }), { v: 1, completed: false, firstRequestSucceeded: null, secondsToFirstSuccess: null });
is('payload: a picked pain carries no free text', logic.payload({ pain: 'copy', painText: 'stray', completed: true, firstRequest: { tried: true, succeeded: false } }), { v: 1, completed: true, pain: 'copy', firstRequestSucceeded: false, secondsToFirstSuccess: null });
is('no URL: the line says saved on this Mac', logic.shareLine(logic.researchUrl({}, {})), 'Your answers are saved on this Mac.');
is('URL from the environment: the line says shared', logic.shareLine(logic.researchUrl({ HUDDLE_RESEARCH_URL: 'https://example.com/r' }, {})), 'Your answers here are shared with the Huddle team. Your sessions and chats never are.');
is('URL from menubar.json', logic.researchUrl({}, { researchUrl: 'https://example.com/r' }), 'https://example.com/r');
is('not a web address = no URL', logic.researchUrl({ HUDDLE_RESEARCH_URL: 'yes' }, { researchUrl: 'file:///etc' }), '');

(async () => {
  let called = 0;
  is('no URL: nothing is sent, no request made', [await logic.post('', { a: 1 }, () => { called++; }), called], [{ sent: false }, 0]);

  // ---- 3 + 4. onboarding.js with Electron and the app's send path replaced by stand-ins ----
  const handlers = {}, closed = [];
  const fakeWin = () => { const w = { on: (ev, fn) => { if (ev === 'closed') closed.push(fn); }, once() {}, loadFile() {}, show() {}, focus() {}, isDestroyed: () => false, close() { closed.splice(0).forEach(fn => fn()); }, webContents: { setWindowOpenHandler() {} } }; return w; };
  const electron = { app: { getName: () => 'Huddle', focus() {} }, BrowserWindow: function () { return fakeWin(); }, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, shell: { openExternal() { throw new Error('no pane may open in a test'); } },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) } };
  const load = Module._load; Module._load = (req, ...a) => (req === 'electron' ? electron : load(req, ...a));
  const onboarding = require('./onboarding');
  const box = new Map(); let ids = 0; const sent = [];
  const mailbox = { get: (id) => box.get(id) || null, update: (id, p) => box.set(id, { ...box.get(id), ...p }), all: () => [...box.values()] };
  const mk = (to, text) => { const m = { id: 'm' + (++ids), to, text, status: 'waking', from: { name: 'You (menu bar)' }, createdAt: new Date().toISOString() }; box.set(m.id, m); sent.push({ to: to.name, text }); return m; };
  const settings = { onboarded: false, chats: 'off', optionKey: 'off' }; let saves = 0, dropdown = 0, browserCalls = 0, keyWatchers = 0, forwardFails = null, brainSays = null;
  const deps = { settings, saveSettings: () => saves++, mailbox, rank: require('./rank'), keys: { started: false, access: null }, watchOption: () => keyWatchers++, refreshChats() {}, showDropdown: () => dropdown++,
    sessions: { list: () => all, running: () => new Map([['s1', { name: 'Checkout', state: 'waiting', headless: false }]]), resolve: (q) => { const hit = all.filter(x => x.name.toLowerCase().includes(q.toLowerCase())); return { match: hit.length === 1 ? hit[0] : null, candidates: hit }; } },
    elsewhere: { openBrowsers: async () => { return ['Comet']; }, list: async () => { browserCalls++; return [plan]; }, access: async () => { browserCalls++; return { automation: true, js: true, why: '' }; }, js: async () => { browserCalls++; return '2'; } },
    team: { roomKey: (m) => 'room:' + m.map(x => x.id).join('+'), roomName: (m) => m.map(x => x.name).join(' + ') },
    brain: { understand: async () => brainSays }, whoList: () => [],
    sendTo: (to, text) => mk(to, text), askChat: (to, text) => mk(to, text), startNew: (text) => mk({ name: 'New session' }, text),
    forward: async ({ from, to, note }) => { if (forwardFails) throw new Error(forwardFails); return { how: 'session', name: to.name, id: mk(to, `From the ChatGPT chat "${from.name}"${note ? ' + note' : ''}`).id }; } };
  const ob = onboarding.attach(deps), call = (ch, a) => handlers['onboard-' + ch]({}, a);
  const file = () => JSON.parse(fs.readFileSync(path.join(HOME, 'Huddle', 'onboarding.json'), 'utf8'));
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  ob.show();
  is('first screen: the file starts with no answers', (({ completed, uses, pain }) => [completed, uses, pain])(file()), [false, undefined, undefined]);
  is('boot: with no URL the line under screens 2 and 3 says saved on this Mac', (await call('boot')).share, logic.LOCAL);
  is('screen 1 reads the app’s own session list', (await call('found')).total, 3);
  await call('answers', { uses: null, tools: null }); // Skip on screen 2
  is('skip screen 2: nothing recorded for it', ['uses' in file(), 'tools' in file()], [false, false]);
  await call('answers', { pain: 'copy', painText: null });
  is('screen 3: the pain is saved', file().pain, 'copy');
  is('screen 4 before Connect: the browser is not touched, no chats listed', [(await call('chats')).chats, browserCalls, settings.chats], [[], 0, 'off']);
  is('screen 5 before any Allow: nothing is known (never a tick), no key watcher started', [(({ mic, speech, keys }) => [mic, speech, keys === 'missing' ? 'unknown' : keys])(await call('voice')), keyWatchers], [['unknown', 'unknown', 'unknown'], 0]); // missing = helper not built in this checkout
  let sug = await call('suggest');
  is('screen 6 with no chat connected: the copy request is not offered', [sug.template, sug.fallback], ['track', true]);
  is('nothing was sent by looking at screens 1 to 6', sent.length, 0);
  let r = await call('connect');
  is('Connect my chats: now the browser is asked, chats are on, and the real chat is listed', [r.state, r.chats.map(x => x.name), settings.chats, browserCalls > 0], ['ready', ['Launch Plan'], 'on', true]);
  sug = await call('suggest');
  is('screen 6 once a chat is readable: the copy request, with the real names', [sug.template, sug.text, sug.rows.map(x => x.name)], ['copy', 'Send the latest reply from my Launch Plan chat to my Landing page session.', ['Launch Plan', 'Landing page']]);
  await call('step', 5);
  is('not marked done before the last screen', settings.onboarded, false);
  await call('step', 6);
  is('reaching the last screen marks onboarding done', settings.onboarded, true);

  r = await call('run', sug.text); await wait(30); r = await call('run-state');
  is('Try it now: working, through forward(), to the real session', [r.stage, sent.length, sent[0].to, r.rows.map(x => x.mark)], ['working', 1, 'Landing page', ['done', 'work']]);
  mailbox.update('m1', { activity: 'Reading the launch plan' }); r = await call('run-state');
  is('working: the row shows the session’s own step', r.rows[1].sub, 'Reading the launch plan');
  is('no result is shown while it works', r.result, '');
  mailbox.update('m1', { status: 'answered', say: 'Got it. The launch moves to Thursday.', reply: 'Got it. The launch moves to Thursday.\n\nDetails…' }); r = await call('run-state');
  is('done: the result is the session’s own answer', [r.stage, r.result, r.rows.map(x => x.mark)], ['done', 'Got it. The launch moves to Thursday.', ['done', 'done']]);
  is('saved: tried, succeeded, seconds to first success, which template; never the text', [file().firstRequest, typeof file().secondsToFirstSuccess, JSON.stringify(file()).includes('Launch Plan')], [{ tried: true, succeeded: true, template: 'copy' }, 'number', false]);

  await call('run-reset'); forwardFails = '"Launch Plan" isn\'t open in Comet any more.';
  await call('suggest'); await call('run', sug.text); await wait(30); r = await call('run-state');
  is('failed: the plain reason, no result', [r.stage, r.error, r.result], ['failed', '"Launch Plan" isn\'t open in Comet any more.', '']);
  is('a later failure does not undo the first success', file().firstRequest.succeeded, true);
  forwardFails = null;

  await call('run-reset'); await call('suggest'); brainSays = { action: 'ask', to: landing, message: 'what is left before launch?', confident: true, members: [] };
  await call('run', 'Ask my Landing page session what is left before launch.'); await wait(30); r = await call('run-state');
  is('edited text: understood by the app’s own brain, then sent to that session', [r.stage, sent[sent.length - 1], r.rows[0].name], ['working', { to: 'Landing page', text: 'what is left before launch?' }, 'Landing page']);
  mailbox.update('m' + ids, { status: 'failed', error: 'claude exited 1' }); r = await call('run-state');
  is('edited text: a failed send says why', [r.stage, r.error], ['failed', 'claude exited 1']);
  await call('run-reset'); await call('suggest'); brainSays = { action: 'unclear', confident: true, members: [] };
  await call('run', 'do the thing'); await wait(30); r = await call('run-state');
  is('edited text Huddle can’t place: says so, sends nothing', [r.stage, /couldn’t tell who/.test(r.error), sent.length], ['failed', true, 2]);
  await call('run-reset'); await call('suggest'); brainSays = { action: 'ask', to: null, confident: false, question: 'Which Landing page session?', members: [] };
  await call('run', 'ask landing something'); await wait(30); r = await call('run-state');
  is('edited text that is ambiguous: asks, never guesses', [r.stage, /Which Landing page session\?/.test(r.error), sent.length], ['failed', true, 2]);

  // the instant ones and the room, by their own templates
  const runTemplate = async (pain) => { await call('answers', { pain }); await call('run-reset'); const g2 = await call('suggest'); const v = await call('run', g2.text); await wait(30); return { g: g2, v: await call('run-state') || v }; };
  let t = await runTemplate('track');
  is('track: answered at once from the same rules as the menu bar, nothing sent', [t.v.stage, t.v.result, sent.length], ['done', 'One needs you: Checkout.', 2]);
  t = await runTemplate('find');
  is('find: answered from sessions.resolve', [t.v.stage, /^It’s Claude Code · Checkout, last active/.test(t.v.result), sent.length], ['done', true, 2]);
  t = await runTemplate('coordinate');
  is('coordinate: one group room with the two real sessions', [t.v.stage, sent[2].to, t.v.rows.map(x => x.name)], ['working', 'Tagline ideas + Checkout', ['Tagline ideas', 'Checkout']]);
  t = await runTemplate('context');
  is('context: the same forward, with the background note', [t.v.stage, sent[3].to, /\+ note$/.test(sent[3].text)], ['working', 'Landing page', true]);

  // ---- 4. finishing: saved locally; posted only when a URL is set ----
  const got = [];
  const server = http.createServer((req, res) => { let b = ''; req.on('data', x => (b += x)); req.on('end', () => { got.push(JSON.parse(b)); res.end('ok'); }); });
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  await call('answers', { pain: 'copy' });
  await call('finish', 'open'); await wait(200);
  is('finish with no URL: nothing posted, the file says completed, Huddle opens', [got.length, file().completed, 'shared' in file(), dropdown], [0, true, false, 1]);
  process.env.HUDDLE_RESEARCH_URL = `http://127.0.0.1:${server.address().port}/research`;
  is('with a URL set, the line under screens 2 and 3 says shared', (await call('boot')).share, logic.SHARED);
  ob.show(); // the owner replays it
  await call('answers', { uses: ['Building software'], tools: ['Claude Code'] });
  await call('answers', { pain: null, painText: null }); // Skip on screen 3
  await call('finish', 'skip'); await wait(300);
  is('finish with a URL: one post, only the answered screen in it', got, [{ v: 1, completed: true, uses: ['Building software'], tools: ['Claude Code'], firstRequestSucceeded: null, secondsToFirstSuccess: null }]);
  is('the file records that it was shared', file().shared.ok, true);
  ob.show(); await call('answers', { pain: 'track' }); await call('close'); await wait(300);
  is('closed part-way: posted as not completed, and not marked completed locally', [got[1], file().completed], [{ v: 1, completed: false, pain: 'track', firstRequestSucceeded: null, secondsToFirstSuccess: null }, false]);
  server.close();
  ok('the real ~/Huddle was never the target', path.join(HOME, 'Huddle').startsWith(os.tmpdir()) || HOME.includes('onboard-'));
  console.log(`\n${n} checks passed`);
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });

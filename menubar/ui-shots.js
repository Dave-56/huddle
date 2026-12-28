// Renders every Huddle screen with made-up data and saves a PNG of each. This is NOT Huddle: no tray, no key watcher,
// no mic or speaker, nothing read from or written to your real sessions. It is safe to run while Huddle is running.
//
//   cd menubar && npx electron ui-shots.js            → docs/screens/*.png
//   UI_SHOTS=<folder>   save somewhere else            UI_ONLY=<name,name>   only these
//   UI_BACKDROP=0       see-through PNGs (default: a plain warm backdrop, so the shadow shows as it will on a desktop)
//
// The pages are the real ones (index.html, bubble.html, onboard.html) behind their real preloads; only the main-process side is faked here.
// Onboarding: no permission prompt is raised, nothing is sent, and nothing is written to ~/Huddle (its handlers below are stand-ins).
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-shots-')));
const OUT = process.env.UI_SHOTS || path.join(__dirname, 'docs', 'screens');
const ONLY = (process.env.UI_ONLY || '').split(',').filter(Boolean);
const W = 400, H = 640, BW = 320, BH = 110; // same as main.js
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const MIN = 60000, now = Date.now(), iso = (min) => new Date(now - min * MIN).toISOString();
const ME = { id: null, name: 'You (menu bar)' };

// ---- made-up data, in the shapes main.js hands the pages ----
const session = (id, name, o = {}) => ({ id, name, source: 'Claude', topic: '', state: 'open', needs: null, open: true, lastActive: now - 30 * MIN, headless: false, turn: null, fresh: false, ...o });
const chat = (id, name, site, o = {}) => ({ id: 'chat:' + id, kind: 'chat', site, name, url: 'https://example.com/' + id, browser: 'Comet', ...o });
let n = 0;
const msg = (to, text, o = {}) => ({ id: 'm' + (++n), from: ME, to, text, status: 'answered', createdAt: iso(6), answeredAt: iso(2), seen: true, ...o });
const TEAM = [
  session('s1', 'Checkout', { topic: 'run the checkout tests on mobile', lastActive: now - 12 * MIN }),
  session('s8', 'Tagline ideas', { source: 'Grok', topic: 'ten taglines under six words', lastActive: now - 20 * MIN }),
  session('s9', 'Billing webhooks', { source: 'Codex', topic: 'retry failed webhook deliveries', open: false, state: 'asleep', lastActive: now - 35 * MIN }),
  session('s2', 'Landing page', { topic: 'tighten the hero copy', lastActive: now - 50 * MIN }),
  session('s3', 'Signals digest', { topic: 'draft this week\u2019s digest', open: false, state: 'asleep', lastActive: now - 300 * MIN }),
  session('s4', 'Pricing research', { topic: 'compare the three pricing pages', open: false, state: 'asleep', lastActive: now - 2000 * MIN }),
];
const CHATS = [chat('c1', 'Launch Plan', 'chatgpt'), chat('c2', 'Email Drafts', 'claude'), chat('c3', 'Podcast Notes', 'chatgpt'), chat('g1', 'Naming ideas', 'grok')];
const ASK = 'Ask my Launch Plan chat in ChatGPT to check Claude\u2019s launch email.';
const launch = (o) => msg({ id: 'chat:c1', name: 'Launch Plan', site: 'chatgpt' }, ASK, o);
const drafts = (o = {}) => msg({ id: 'chat:c2', name: 'Email Drafts', site: 'claude' }, 'Send your launch email over.', { say: 'Launch email', reply: 'Launch email', createdAt: iso(3), answeredAt: iso(1.5), ...o });
const LONG_NAME = 'Q3 launch plan review with marketing and the two agencies (final, really final)';

const DROPDOWN = {
  'idle-team': { team: TEAM, chats: CHATS, acts: [] },
  'empty-first-run': { team: [], chats: [], acts: [] },
  'working': { team: TEAM, chats: CHATS, acts: [launch({ status: 'waking', activity: 'Checking dates and links', createdAt: iso(1), answeredAt: undefined }), drafts()] },
  'done': { team: TEAM, chats: CHATS, acts: [launch({ say: 'The link works and the dates match. Nothing to change.', reply: 'The link works and the dates match. Nothing to change.', createdAt: iso(4), answeredAt: iso(1) }), drafts({ createdAt: iso(6), answeredAt: iso(5) })] },
  'needs-decision': {
    team: [session('s1', 'Checkout', { state: 'waiting', needs: 'Wants your permission to go on', topic: 'publish the new version to npm' }), session('s5', 'Docs site', { state: 'working', turn: { doing: 'Editing files', askAt: now - 14 * MIN } }), ...TEAM.slice(1)], chats: CHATS,
    acts: [launch({ say: 'The link works. The subject says Friday, but the email says Thursday.', reply: 'The link works. The subject says Friday, but the email says Thursday.', decide: { title: 'Which day is right?', choices: [{ label: 'Thursday' }, { label: 'Friday' }] }, seen: false, createdAt: iso(4), answeredAt: iso(1) }), drafts({ createdAt: iso(6), answeredAt: iso(5) })],
  },
  'error': {
    team: TEAM, chats: CHATS.slice(1),
    acts: [launch({ status: 'failed', error: 'Comet isn\u2019t open. Open Comet (signed in to ChatGPT) and try again.', seen: false, createdAt: iso(1), answeredAt: iso(0.5) }), drafts({ createdAt: iso(6), answeredAt: iso(5) })],
  },
  // long names, sources nobody designed for, every group at once, at the narrowest the window goes
  'long-names-narrow': {
    width: 320, older: true,
    team: [session('s1', 'checkout-service-payments-refactor-and-guest-mobile-fix', { state: 'waiting', needs: 'Wants your permission to run a long command that needs explaining at some length' }),
      session('s6', 'Billing', { source: 'Codex', state: 'working', turn: { doing: 'Running the migration against the staging database', askAt: now - 75 * MIN } }),
      session('s7', 'An unreasonably long session name that keeps going', { turn: { text: 'Supercalifragilisticexpialidocious_and_an_unbroken_identifier_that_cannot_wrap_anywhere_at_all', at: now - 20 * MIN }, fresh: true }), ...TEAM.slice(2)],
    chats: [chat('c1', LONG_NAME, 'chatgpt'), chat('g1', 'Naming ideas', 'grok'), chat('d1', 'Weekly plan', 'dot'), chat('p1', 'Trip research', 'perplexity'), chat('u1', 'Untitled', undefined)],
    acts: [msg({ id: 'chat:c1', name: LONG_NAME, site: 'chatgpt' }, 'Ask my ' + LONG_NAME + ' chat to check every date, link and name in the launch email, then tell me what to change.', { status: 'waking', activity: 'Checking dates and links across all four drafts', createdAt: iso(2), answeredAt: undefined }),
      msg({ id: 'room1', name: 'agentphone + branch' }, 'which price', { room: [{ id: 'a', name: 'agentphone' }, { id: 'b', name: 'branch' }], rounds: [], status: 'asking', verdict: { ask: 'They disagree on price. One flat price, or charge per minute?' }, reply: 'They disagree.', createdAt: iso(9), answeredAt: iso(3) })],
  },
};
// the detail view: click a row
DROPDOWN['look-closer-detail'] = { ...DROPDOWN['needs-decision'], open: 'chat:c1',
  acts: [launch({ say: 'The link works.', reply: 'The link works. **The subject says Friday, but the email says Thursday.**\n\n- Subject line: "Launching Friday"\n- First paragraph: "this Thursday"\n\nWhich day is right? I can fix either one in `launch-email.md`.', decide: { title: 'Which day is right?', choices: [{ label: 'Thursday' }, { label: 'Friday' }] }, seen: false, createdAt: iso(4), answeredAt: iso(1) })] };
// a row that needs you, opened: its question is the last thing in the view, and holding ⌥ answers it
DROPDOWN['answer-a-session'] = { ...DROPDOWN['needs-decision'], open: 's1', q: { kind: 'job', title: 'Is the holiday game a two-player version of this kind of hosted show, or something different from it?', choices: ['Open'] },
  team: [session('s1', 'holiday mobile game ideas', { state: 'waiting', needs: 'Is the holiday game you have in mind a two-player version of this kind of hosted show, or something different from it?', topic: 'So one game I built, right, is a Bible trivia app game hosted by GPT Live' }), ...TEAM.slice(1)],
  turn: { ask: 'So one game I built, right, is a Bible trivia app game hosted by GPT Live. So think of like the host used to be a human, but now it is the AI, and then you can create groups, and you can steal points.', askAt: now - 540 * MIN, at: now - 480 * MIN, state: 'waiting', needs: 'Is the holiday game you have in mind a two-player version of this kind of hosted show, or something different from it?' } };
// an answer that ended on a choice, opened: the question and the answers it offered, under what it said
DROPDOWN['answer-a-choice'] = { ...DROPDOWN['look-closer-detail'], q: { kind: 'answer', title: 'Which day is right?', choices: ['Thursday', 'Friday', 'Change something else'] } };
// a Codex session that finished since you last looked, and one still working: its own mark, same rows as any session
DROPDOWN['codex-sessions'] = { team: [session('s9', 'Billing webhooks', { source: 'Codex', topic: 'retry failed webhook deliveries', open: false, state: 'asleep', lastActive: now - 35 * MIN, turn: { text: 'Failed webhook deliveries now retry three times, then alert.', at: now - 35 * MIN }, fresh: true }),
  session('s10', 'Invoice export', { source: 'Codex', topic: 'add a CSV export to the invoices page', open: false, state: 'working', lastActive: now - MIN, turn: { doing: 'Running npm test', askAt: now - 6 * MIN } }), ...TEAM.filter(t => t.id !== 's9')], chats: CHATS, acts: [] };

// setup left undone in onboarding: the dropdown's one line back into it
DROPDOWN['setup-left'] = { ...DROPDOWN['idle-team'], chats: [], setup: { started: false, chats: true, voice: true } };
// Huddle's own voice (no Gemini key of your own): the count at the foot, opened, and the stop at the top when it is used up or out of reach.
DROPDOWN['voice-count'] = { ...DROPDOWN['needs-decision'], voice: { own: false, plan: 'free', used: 400, limit: 1200, why: null, known: true } };
DROPDOWN['voice-count-open'] = { ...DROPDOWN['needs-decision'], voice: { own: false, plan: 'free', used: 400, limit: 1200, why: null, known: true }, js: "document.getElementById('vHead').click(); [!!document.querySelector('.vacts'), document.getElementById('vHead').textContent]" };
DROPDOWN['voice-used-up'] = { ...DROPDOWN['needs-decision'], voice: { own: false, plan: 'free', used: 1204, limit: 1200, why: 'used_up' } };
DROPDOWN['voice-used-up-plus'] = { ...DROPDOWN['needs-decision'], voice: { own: false, plan: 'plus', used: 7210, limit: 7200, why: 'used_up' } };
DROPDOWN['voice-cannot-reach'] = { ...DROPDOWN['needs-decision'], voice: { own: false, plan: 'free', used: 400, limit: 1200, why: 'offline' } };

// ---- onboarding: every screen and state. Sessions are in the shape of sessions.list(); what the screens say about them
// (counts, rows, the suggested request) comes from the real onboard-logic.js, so these shots exercise the shipped logic. ----
const logic = require('./onboard-logic');
const real = (id, name, o = {}) => ({ id, name, title: name, source: 'claude', topic: '', state: 'asleep', open: false, headless: false, lastActive: now - 30 * MIN, turn: null, ...o });
const FOUND = [
  real('s1', 'Checkout', { open: true, state: 'open', lastActive: now - 12 * MIN, turn: { text: 'Ran the checkout tests on mobile. All 42 pass.', at: now - 12 * MIN } }),
  real('s9', 'Billing webhooks', { source: 'codex', lastActive: now - 35 * MIN, turn: { text: 'Failed webhook deliveries now retry three times, then alert.', at: now - 35 * MIN } }),
  real('s2', 'Landing page', { lastActive: now - 50 * MIN, turn: { text: 'Tightened the hero copy and cut the second paragraph.', at: now - 50 * MIN } }),
  real('s8', 'Tagline ideas', { source: 'grok', lastActive: now - 120 * MIN, turn: { text: 'Ten taglines under six words, best three first.', at: now - 120 * MIN } }),
  real('s3', 'Signals digest', { lastActive: now - 1500 * MIN, topic: 'draft this week’s digest' }),
  ...Array.from({ length: 8 }, (_, i) => real('x' + i, 'Older session ' + (i + 1), { lastActive: now - (2000 + i * 900) * MIN })),
];
// one tool only: the lead names it ("Huddle found 3 Codex sessions on your Mac.")
const CODEX_ONLY = [
  real('k1', 'Billing webhooks', { source: 'codex', lastActive: now - 35 * MIN, turn: { text: 'Failed webhook deliveries now retry three times, then alert.', at: now - 35 * MIN } }),
  real('k2', 'Invoice export', { source: 'codex', lastActive: now - 240 * MIN, topic: 'add a CSV export to the invoices page' }),
  real('k3', 'Flaky login test', { source: 'codex', lastActive: now - 2900 * MIN, turn: { text: 'The test waited on the wrong selector. Fixed, and it passed 50 runs in a row.', at: now - 2900 * MIN } }),
];
const LONG = [
  real('l1', 'checkout-service-payments-refactor-and-guest-mobile-fix', { lastActive: now - 3 * MIN, turn: { text: 'Supercalifragilisticexpialidocious_and_an_unbroken_identifier_that_cannot_wrap_anywhere_at_all', at: now } }),
  real('l2', 'An unreasonably long session name that keeps going and going well past the edge', { source: 'grok', lastActive: now - 70 * MIN, turn: { text: 'It said a great deal, at length, about every single thing it changed and why it changed each of them one after another.', at: now } }),
];
const OPEN_CHATS = CHATS.slice(0, 2).concat(CHATS[3]).map(c => ({ id: c.id, site: c.site, name: c.name, browser: c.browser, kind: 'chat' }));
const chatsFx = (o) => ({ on: false, state: 'idle', browsers: ['Comet'], chats: [], off: [], why: '', appName: 'Huddle', ...o });
const voiceFx = (mic, speech, keys, o = {}) => ({ mic, speech, keys, note: '', gemini: false, ...o });
const sug = (pain, sessions, chats) => { const g = logic.suggest({ pain, sessions, chats }); return { template: g.template, fallback: g.fallback, why: g.why, text: g.text, rows: g.agents.map(a => ({ src: a.src, tool: a.tool, name: a.name, sub: a.kind === 'session' && a.open ? 'Open now, so a copy of it answers' : 'Takes part', mark: '' })) }; };
const runFx = (g, stage, o = {}) => ({ n: 1, stage, note: '', result: '', error: '', rows: g.rows.map((r, i) => ({ ...r, ...(o.subs ? { sub: o.subs[i], mark: o.marks[i] } : {}) })), ...o });
const click = (sel) => `document.querySelector(${JSON.stringify(sel)}).click();`;
const COPY = sug('copy', FOUND, OPEN_CHATS), TEAMUP = sug('coordinate', FOUND, []);
const TRY = click('#try');
const ONBOARD = {
  '1-found': { step: 1, sessions: FOUND },
  '1-nothing-found': { step: 1, sessions: [] },
  '1-one-session': { step: 1, sessions: FOUND.slice(1, 2) },
  '1-codex-only': { step: 1, sessions: CODEX_ONLY },
  '1-mostly-claude-code': { step: 1, sessions: [...Array.from({ length: 120 }, (_, i) => real('m' + i, ['Checkout', 'Landing page', 'Signals digest', 'Pricing research'][i % 4] + (i > 3 ? ' ' + i : ''), { lastActive: now - (12 + i * 40) * MIN, turn: { text: 'Ran the checkout tests on mobile. All 42 pass.', at: now } })), ...CODEX_ONLY.slice(0, 2).map((c, i) => ({ ...c, lastActive: now - (9000 + i * 900) * MIN }))] },
  '1-long-names': { step: 1, sessions: LONG },
  '2-profile': { step: 2, sessions: FOUND, detected: ['Claude Code', 'Codex', 'Grok'] },
  '2-nothing-detected': { step: 2, sessions: [], detected: [] },
  '2-chips-selected': { step: 2, sessions: FOUND, detected: ['Claude Code', 'Codex', 'Grok'], share: true, js: click('.pick[data-i="1"]') + click('.pick[data-i="0"]') + click('#change') + click('.chip[data-i="2"]') + click('.chip[data-i="8"]') }, // one use at a time; "Change" opens the tool list
  '2-picked': { step: 2, sessions: FOUND, detected: ['Claude Code', 'Codex', 'ChatGPT', 'Grok'], js: click('.pick[data-i="0"]') },
  '3-pain': { step: 3 },
  '3-picked': { step: 3, share: true, js: click('.opt[data-id="context"]') },
  '3-something-else': { step: 3, js: click('.opt[data-id="other"]') + `(() => { const b = document.getElementById('otherPain'); b.value = 'I never know which of them already has the latest numbers, so I end up asking all three and comparing the answers by hand.'; b.dispatchEvent(new Event('input')); })()` },
  '4-before-connecting': { step: 4, chats: chatsFx({}) },
  '4-no-browser-open': { step: 4, chats: chatsFx({ browsers: [] }) },
  '4-connected-chats-open': { step: 4, chats: chatsFx({ on: true, state: 'ready', chats: OPEN_CHATS }) },
  '4-connected-many-long': { step: 4, chats: chatsFx({ on: true, state: 'ready', chats: [{ ...OPEN_CHATS[0], name: LONG_NAME }, ...OPEN_CHATS, ...OPEN_CHATS] }) },
  '4-connected-none-open': { step: 4, chats: chatsFx({ on: true, state: 'ready' }) },
  '4-setting-off': { step: 4, chats: chatsFx({ on: true, state: 'js-off', browsers: ['Comet', 'Google Chrome'], chats: OPEN_CHATS, off: ['Comet', 'Google Chrome'] }) },
  '4-not-allowed': { step: 4, chats: chatsFx({ state: 'denied' }) },
  '4-nothing-to-connect': { step: 4, chats: chatsFx({ state: 'no-browser', browsers: [] }) },
  '4-waiting-for-macos': { step: 4, chats: chatsFx({}), hang: 'connect', js: click('#next') },
  '5-not-checked': { step: 5, voice: voiceFx('unknown', 'unknown', 'unknown') },
  '5-all-granted': { step: 5, voice: voiceFx('granted', 'granted', 'granted') },
  '5-option-key-off': { step: 5, voice: voiceFx('granted', 'granted', 'denied') },
  '5-speech-refused': { step: 5, voice: voiceFx('unknown', 'denied', 'unknown', { gemini: true }), js: click('[data-pane="speech"]') },
  '5-mic-refused': { step: 5, voice: voiceFx('denied', 'granted', 'granted') },
  '5-waiting-for-macos': { step: 5, voice: voiceFx('checking', 'checking', 'unknown') },
  '5-helper-missing': { step: 5, voice: voiceFx('missing', 'missing', 'missing') },
  '6-idle': { step: 6, sug: COPY },
  '6-idle-two-sessions': { step: 6, sug: TEAMUP },
  '6-idle-fallback': { step: 6, sug: sug('copy', FOUND, []) },
  '6-idle-nothing-found': { step: 6, sug: sug(null, [], []) },
  '6-idle-edited': { step: 6, sug: COPY, js: `(() => { const b = document.getElementById('ask'); b.value = 'Ask my Landing page session what is left before launch.'; b.dispatchEvent(new Event('input')); })()` },
  '6-working': { step: 6, sug: COPY, run: runFx(COPY, 'working', { subs: ['Its latest reply was sent', 'Reading the launch plan'], marks: ['done', 'work'] }), js: TRY },
  '6-done': { step: 6, sug: COPY, run: runFx(COPY, 'done', { subs: ['Its latest reply was sent', 'Answered'], marks: ['done', 'done'], result: 'Got it. The launch moves to Thursday the 14th and the price stays at 12 dollars. I’ll change the date in the hero and the footer, and leave the pricing block as it is.' }), js: TRY },
  '6-done-instant': { step: 6, sug: sug('track', FOUND, []), run: { n: 1, stage: 'done', note: '', error: '', rows: [{ src: 'claude code', tool: 'Claude Code', name: 'Checkout', sub: 'Needs you', mark: 'done' }], result: logic.glanceText({ needs: ['Checkout'], working: ['Landing page', 'Tagline ideas'] }, 3) }, js: TRY },
  '6-failed': { step: 6, sug: COPY, run: runFx(COPY, 'failed', { subs: ['Didn’t finish', 'Didn’t finish'], marks: ['fail', 'fail'], error: '"Launch Plan" isn’t open in Comet any more.' }), js: TRY },
  '6-timed-out': { step: 6, sug: TEAMUP, run: runFx(TEAMUP, 'failed', { subs: ['Didn’t finish', 'Didn’t finish'], marks: ['fail', 'fail'], error: 'No answer after 10 minutes, so Huddle stopped waiting. It may still arrive: it will show in Huddle’s menu if it does.' }), js: TRY },
  '6-long': { step: 6, sug: sug('coordinate', LONG, []), run: runFx(sug('coordinate', LONG, []), 'done', { subs: ['Gave its view', 'Gave its view'], marks: ['done', 'done'], result: logic.clip('They agree on most of it. '.repeat(30), 420) }), js: TRY },
};

const voice = (...evs) => evs;
const levels = Array.from({ length: 34 }, (_, i) => ({ t: 'level', v: Math.abs(Math.sin(i / 2.5)) * 0.9 }));
const BUBBLE = {
  'listening': voice({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: 'Let go of ⌥ to send' }, { t: 'partial', text: '' }, { t: 'target', name: null }, ...levels, { t: 'partial', text: 'Ask my Launch Plan chat in ChatGPT to check Claude\u2019s launch email.' }, { t: 'target', name: 'Launch Plan' }),
  'listening-empty': voice({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: 'Let go of ⌥ to send' }, { t: 'partial', text: '' }, { t: 'target', name: null }, ...levels.slice(0, 6)),
  'sending': voice({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: '' }, { t: 'partial', text: 'Ask my Launch Plan chat in ChatGPT to check Claude\u2019s launch email.' }, { t: 'target', name: 'Launch Plan' }, { t: 'state', status: 'Sending to Launch Plan…', mode: 'send', countdown: 1600, hint: '' }),
  'sent': voice({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: '' }, { t: 'partial', text: 'Ask my Launch Plan chat in ChatGPT to check Claude\u2019s launch email.' }, { t: 'target', name: 'Launch Plan' }, { t: 'state', status: 'Sent. Launch Plan is on it.', mode: 'ok', hint: '' }),
  'working': voice({ t: 'work', color: '#5AA2F5', status: 'Checking dates and links', tag: 'Launch Plan', strength: 0.45 }),
  'speaking': voice({ t: 'work', color: '#EDEBE7', status: 'Speaking', tag: 'Launch Plan', strength: 0.6 }),
  'done': voice({ t: 'work', color: '#62C384', status: 'Done', tag: 'Launch Plan', text: '', hint: 'Link copied', still: true }),
  'confirm': voice({ t: 'state', status: 'Is this right?', mode: 'send', hint: 'Hold ⌥: "yes", "no", or say it differently' }, { t: 'partial', text: 'Send Email Drafts\u2019 latest answer to Launch Plan and ask it to check the dates.' }),
  'question': voice({ t: 'state', status: 'I see 2 Launch Plan chats, one in ChatGPT and one in Claude. Which one?', mode: 'err', hint: 'Hold ⌥ and answer', text: '' }),
  'error': voice({ t: 'state', status: 'Couldn\u2019t send it', mode: 'err', hint: 'Comet isn\u2019t open. Open Comet (signed in to ChatGPT) and try again. It\u2019s copied.' }),
  'error-permission': voice({ t: 'state', status: 'Huddle needs mic + speech permission', mode: 'err', hint: 'System Settings → Privacy & Security → Microphone / Speech Recognition → Huddle Listen' }),
  'huddle-speaks': voice({ t: 'work', color: '#EDEBE7', status: 'Huddle', tag: '', text: '', hint: 'Hold \u2325 to reply', strength: 0.6 }),
  'huddle-answers': voice({ t: 'work', color: '#EDEBE7', status: 'Huddle', tag: '', text: 'Tempo started as a look at machines paying machines, and drifted into testing whether an agent can buy a phone number through Monid. It\u2019s waiting on you to make a Monid account and add about five dollars. I\u2019d do it if you want to see that buying flow yourself, and skip it if you\u2019re hoping to prove demand.', hint: 'Hold \u2325 to reply', strength: 0.6 }),
};

// ---- the main-process side the pages talk to, faked ----
let fx = { team: [], chats: [], acts: [] }, ob = {};
const reply = { team: () => fx.team, activity: () => fx.acts, elsewhere: () => fx.chats, turn: () => fx.turn || null, focus: () => fx.q || null, 'onboard-left': () => fx.setup || null, voice: () => fx.voice || { own: true } };
// onboarding's main-process side (onboarding.js), faked: fixtures in, nothing real touched. hang = a call that never answers (macOS is asking).
const never = new Promise(() => {});
const obReply = { boot: () => ({ share: logic.shareLine(ob.share ? 'https://example.com/research' : ''), uses: logic.USES, tools: logic.TOOLS, pains: logic.PAINS, appName: 'Huddle' }),
  found: () => logic.found(ob.sessions || []), tools: () => ob.detected || [], chats: () => ob.chats, connect: () => ob.chats, voice: () => ob.voice, allow: () => ob.voice,
  suggest: () => ob.sug, run: () => ob.run, 'run-state': () => ob.run };
for (const ch of ['boot', 'found', 'tools', 'step', 'answers', 'chats', 'connect', 'voice', 'allow', 'pane', 'suggest', 'run', 'run-state', 'run-reset', 'finish', 'close']) ipcMain.handle('onboard-' + ch, () => (ob.hang === ch ? never : obReply[ch] ? obReply[ch]() : null));
for (const ch of ['team', 'activity', 'elsewhere', 'turn', 'open-link', 'seen', 'focus', 'unfocus', 'open-session', 'reset-position', 'hide', 'bubble-expand', 'voice-cancel', 'onboard-left', 'onboard-open', 'voice', 'voice-key', 'voice-get-key', 'voice-upgrade', 'link', 'link-retry']) ipcMain.handle(ch, (_e, ...a) => (reply[ch] ? reply[ch](...a) : null));
let bubbleWin = null;
ipcMain.handle('bubble-size', (_e, h) => { if (bubbleWin) bubbleWin.setContentSize(BW, Math.max(60, Math.min(Math.ceil(h), 620))); }); // as main.js sizes it

const common = { show: false, frame: false, resizable: false, skipTaskbar: true, transparent: true, hasShadow: false, focusable: false, x: -4000, y: 0 };
const BACKDROP = process.env.UI_BACKDROP === '0' ? '' : 'html{background:linear-gradient(160deg,#f6d2ad,#eeb98d)!important}';
async function shoot(win, name) {
  if (BACKDROP) await win.webContents.insertCSS(BACKDROP);
  if (process.env.UI_EVAL) console.log(name, JSON.stringify(await win.webContents.executeJavaScript(process.env.UI_EVAL))); // debugging a layout
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))');
  await sleep(450);
  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(OUT, name + '.png'), png);
  const fonts = await win.webContents.executeJavaScript('[...document.fonts].filter(f => f.status === "loaded").length');
  const clipped = await win.webContents.executeJavaScript(`(() => { const c = document.querySelector('.card'), b = document.querySelector('.obody'); return c.getBoundingClientRect().bottom > innerHeight || c.scrollWidth > c.clientWidth + 1 || !!(b && b.scrollHeight > b.clientHeight + 1); })()`); // onboarding: nothing may need scrolling
  console.log(`${clipped ? 'CLIPPED' : 'ok'}  ${name}.png  ${win.getContentSize().join('×')}  fonts loaded: ${fonts}`);
  if (clipped) process.exitCode = 1;
}

app.on('window-all-closed', () => {}); // windows come and go; quit only at the end
app.whenReady().then(async () => {
  if (app.dock) app.dock.hide();
  fs.mkdirSync(OUT, { recursive: true });
  const want = (name) => !ONLY.length || ONLY.includes(name);
  for (const [name, f] of Object.entries(DROPDOWN)) {
    if (!want('dropdown-' + name)) continue;
    fx = f;
    const win = new BrowserWindow({ ...common, width: f.width || W, height: f.height || H, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
    await win.loadFile(path.join(__dirname, 'index.html'));
    win.showInactive(); await sleep(500);
    if (f.older) await win.webContents.executeJavaScript(`document.getElementById('older')?.click()`);
    if (f.js) { await sleep(300); const r = await win.webContents.executeJavaScript(f.js); if (r !== undefined) console.log('    ', name, '→', JSON.stringify(r)); await sleep(200); }
    if (f.open) { win.webContents.send('shown', f.open); await sleep(500); }
    if (f.js) { await win.webContents.executeJavaScript(f.js); await sleep(400); }
    await shoot(win, 'dropdown-' + name);
    win.destroy();
  }
  const { OW, OH } = { OW: 428, OH: 712 }; // same as onboarding.js
  for (const [name, f] of Object.entries(ONBOARD)) {
    if (!want('onboard-' + name)) continue;
    ob = f;
    const win = new BrowserWindow({ ...common, width: OW, height: OH, webPreferences: { preload: path.join(__dirname, 'onboard-preload.js'), contextIsolation: true } });
    await win.loadFile(path.join(__dirname, 'onboard.html'), { hash: 'step=' + f.step });
    win.showInactive(); await sleep(500);
    if (f.js) { await win.webContents.executeJavaScript(f.js + ';0'); await sleep(400); }
    await shoot(win, 'onboard-' + name);
    win.destroy();
  }
  for (const [name, evs] of Object.entries(BUBBLE)) {
    if (!want('bubble-' + name)) continue;
    const win = bubbleWin = new BrowserWindow({ ...common, width: BW, height: BH, webPreferences: { preload: path.join(__dirname, 'bubble-preload.js'), contextIsolation: true } });
    await win.loadFile(path.join(__dirname, 'bubble.html'));
    win.showInactive(); await sleep(300);
    for (const ev of evs) { win.webContents.send('voice', ev); await sleep(ev.t === 'level' ? 8 : 60); }
    await sleep(name === 'sending' ? 700 : 500);
    await shoot(win, 'bubble-' + name);
    bubbleWin = null; win.destroy();
  }
  app.exit(process.exitCode || 0);
});

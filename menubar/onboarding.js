// First-run onboarding, main-process side: the window, and everything its six screens ask of the app.
// Shown on first launch (menubar.json "onboarded" is false) and whenever HUDDLE_ONBOARD=1. The page is onboard.html.
//
// Rules this file keeps:
//   - Nothing is made up. Sessions come from sessions.list(), chats from elsewhere.list(), permission states from the helper
//     apps themselves, results from the mailbox. What cannot be known is reported as unknown.
//   - No permission prompt before its button: the browser is only talked to after "Connect my chats", HuddleListen only
//     runs after an Allow on the voice screen, HuddleKeys only starts after its Allow (main.js holds both back until then).
//   - The first request runs through the same functions the dropdown and voice use (sendTo, forward, a group room).
//   - Research answers go to ~/Huddle/onboarding.json, and to a URL only if one is set (onboard-logic.js payload/post).
const { app, BrowserWindow, ipcMain, shell, screen } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const logic = require('./onboard-logic');

const OW = 428, OH = 712; // the 400 × 680 card + the see-through margin its shadow sits in (base.css)
const FILE = () => path.join(os.homedir(), 'Huddle', 'onboarding.json');
const LISTEN = path.join(__dirname, 'listen', 'HuddleListen.app'), KEYS = path.join(__dirname, 'keys', 'HuddleKeys.app');
const PANES = { mic: 'Privacy_Microphone', speech: 'Privacy_SpeechRecognition', keys: 'Privacy_ListenEvent', automation: 'Privacy_Automation' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let d = null;        // what main.js hands over (attach)
let win = null;
let answers = null;  // what is saved in onboarding.json
let chat = { checked: false, state: 'idle', browsers: [], chats: [], readable: [] }; // screen 4
let listen = { speech: 'unknown', mic: 'unknown', busy: false, note: '' };           // screen 5 (HuddleListen)
let keysBusy = false, keysAsked = false;
let current = null;  // the suggestion screen 6 is showing
let run = null;      // the first request in flight
let resumed = false; // opened again from the menu to finish a skipped step: the saved research answers are kept as they are, and nothing is shared again

const save = () => { try { fs.mkdirSync(path.dirname(FILE()), { recursive: true }); fs.writeFileSync(FILE(), JSON.stringify(answers, null, 2)); } catch (e) { console.log('onboarding: could not save', e.message); } };
const url = () => logic.researchUrl(process.env, d.settings);
// Sends the research answers, if (and only if) a URL is set. Called once when onboarding ends, finished or closed part-way.
async function report() {
  if (resumed) return;
  const r = await logic.post(url(), logic.payload(answers));
  if (r.sent) { answers.shared = { at: new Date().toISOString(), ok: !!r.ok }; save(); }
  console.log('onboarding: research', r.sent ? (r.ok ? 'sent' : 'send failed') : 'not sent (no URL set)');
}

// ---- screen 4: browser chats ----
const chatsOn = () => d.settings.chats !== 'off';
const pickChat = (c) => ({ id: c.id, site: c.site, name: c.name, browser: c.browser });
async function chatState() {
  const browsers = await d.elsewhere.openBrowsers();
  // Already connected (an earlier run, or an install from before onboarding): the app is listing chats anyway.
  if (!chat.checked && chatsOn() && browsers.length) chat = { ...chat, chats: await d.elsewhere.list().catch(() => []) };
  return { on: chatsOn(), state: chat.state, browsers, chats: chatsOn() ? chat.chats.map(pickChat) : [], off: chat.off || [], why: chat.why || '', appName: app.getName() };
}
// "Connect my chats": the first thing here that talks to the browser, so this is where macOS asks.
async function connect() {
  const browsers = await d.elsewhere.openBrowsers();
  if (!browsers.length) { chat = { checked: true, state: 'no-browser', browsers, chats: [], readable: [] }; return chatState(); }
  const res = [];
  for (const b of browsers) res.push({ browser: b, ...(await d.elsewhere.access(b)) });
  const allowed = res.filter(r => r.automation);
  if (!allowed.length) {
    const denied = res.some(r => r.automation === false);
    chat = { checked: true, state: denied ? 'denied' : 'unknown', browsers, chats: [], readable: [], why: denied ? '' : res[0].why };
    return chatState();
  }
  d.settings.chats = 'on'; d.saveSettings(); d.refreshChats(); // from here on the app lists chats as it always did
  const chats = await d.elsewhere.list().catch(() => []);
  for (const r of allowed) { // try reading inside a real chat tab when there is one (the active tab may be a page that can't run scripts)
    const c = chats.find(x => x.browser === r.browser);
    if (c) { try { await d.elsewhere.js(c, '1+1', { direct: true }); r.js = true; } catch (e) { if (e.message === 'JS_OFF') r.js = false; } }
  }
  const off = allowed.filter(r => r.js === false).map(r => r.browser), unsure = allowed.filter(r => r.js === null).map(r => r.browser);
  const readable = chats.filter(c => allowed.some(r => r.browser === c.browser && r.js === true));
  chat = { checked: true, state: off.length ? 'js-off' : unsure.length && !readable.length ? 'js-unknown' : 'ready', browsers, chats, readable, off, why: '' };
  return chatState();
}

// ---- screen 5: voice permissions ----
// They belong to the helper apps, not to Electron, and macOS has no way to ask about another app's permissions.
// So each state is learned from the helper itself, and only after the user asks for it:
//   Microphone + Speech recognition: run HuddleListen once. It asks for speech, then the mic, then says "ready" (both
//     granted) or an error naming the one that was refused. Refused speech means the mic was never asked: it stays unknown.
//   Option key: HuddleKeys says {"t":"ready","access":true|false} when it starts (main.js keeps it in `keys`).
function probeListen(timeout = 120000) {
  return new Promise((resolve) => {
    if (!fs.existsSync(LISTEN)) return resolve({ speech: 'missing', mic: 'missing' });
    const out = path.join(os.tmpdir(), `huddle-onboard-listen-${Date.now()}.jsonl`);
    fs.writeFileSync(out, '');
    spawn('open', ['-n', '-g', '-W', LISTEN, '--args', '--out', out], { stdio: 'ignore' });
    const t0 = Date.now();
    const end = (r) => { clearInterval(tick); try { fs.writeFileSync(out + '.stop', ''); } catch {} setTimeout(() => { fs.rmSync(out, { force: true }); fs.rmSync(out + '.stop', { force: true }); }, 3000); resolve(r); };
    const tick = setInterval(() => {
      let buf = ''; try { buf = fs.readFileSync(out, 'utf8'); } catch {}
      for (const line of buf.split('\n')) {
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.t === 'ready' || ev.t === 'level' || ev.t === 'partial' || ev.t === 'final') return end({ speech: 'granted', mic: 'granted' });
        if (ev.t === 'error' && /speech permission/.test(ev.msg)) return end({ speech: 'denied', mic: 'unknown' });
        if (ev.t === 'error' && /microphone permission/.test(ev.msg)) return end({ speech: 'granted', mic: 'denied' });
        if (ev.t === 'error') return end({ speech: 'unknown', mic: 'unknown', note: String(ev.msg) }); // e.g. no microphone: says nothing about permission
      }
      if (Date.now() - t0 > timeout) end({ speech: 'unknown', mic: 'unknown', note: 'macOS did not answer in time.' });
    }, 150);
  });
}
const keysState = () => !fs.existsSync(KEYS) ? 'missing' : !d.keys.started ? 'unknown' : d.keys.access === true ? 'granted' : d.keys.access === false ? 'denied' : keysBusy ? 'checking' : 'unknown';
// Is there a Gemini voice (your own key, or Huddle's own)? Then what you say is sent to Google, and Gemini speaks: pipe/live.js. Reads no secret here.
const hasGemini = async () => require('../pipe/live').can(); // your own key, or Huddle's own voice
let gemini = null;
async function voiceState() {
  if (gemini === null) gemini = await hasGemini();
  const b = listen.busy ? 'checking' : null;
  return { mic: b || listen.mic, speech: b || listen.speech, keys: keysBusy ? 'checking' : keysState(), note: listen.note || '', keysAsked, gemini };
}
async function allow(which) {
  if (which === 'keys') {
    if (keysBusy || !fs.existsSync(KEYS)) return voiceState();
    keysBusy = true; keysAsked = true;
    d.settings.optionKey = 'on'; d.saveSettings();
    d.watchOption(); // starts (or restarts) HuddleKeys: this is what makes macOS ask for Input Monitoring
    for (let k = 0; k < 40 && d.keys.access === null; k++) await sleep(150);
    keysBusy = false;
    return voiceState();
  }
  if (listen.busy) return voiceState();
  listen = { ...listen, busy: true, note: '' };
  const r = await probeListen();
  listen = { speech: r.speech, mic: r.mic, busy: false, note: r.note || '' };
  return voiceState();
}

// ---- screen 6: the first request, for real ----
const LIMIT = 5 * 60000, ROOM_LIMIT = 10 * 60000;
const row = (a, sub, mark = '') => ({ src: a.src, tool: a.tool, name: a.name, sub, mark });
const copyNote = (a) => a.kind === 'session' && a.open ? 'Open now, so a copy of it answers' : 'Takes part';
function readable() { return chat.readable || []; }
function suggestion() {
  current = logic.suggest({ pain: answers.pain || null, sessions: d.sessions.list(), chats: readable() });
  return { template: current.template, fallback: current.fallback, why: current.why, text: current.text, rows: current.agents.map(a => row(a, copyNote(a))) };
}
const view = () => run && { n: run.n, stage: run.stage, note: run.note, rows: run.rows, result: run.result, error: run.error };
function done(r, text) {
  r.stage = 'done'; r.result = text; r.note = '';
  r.rows = r.rows.map(x => ({ ...x, sub: x.doneSub || 'Finished', mark: 'done' }));
  if (!resumed && !answers.firstRequest.succeeded) { answers.firstRequest.succeeded = true; answers.secondsToFirstSuccess = Math.round((Date.now() - Date.parse(answers.startedAt)) / 1000); }
  save();
}
function fail(r, why) {
  r.stage = 'failed'; r.note = ''; r.error = logic.clip(String(why || 'It didn’t work, and Huddle got no reason.').split(' Chat: ')[0], 400);
  r.rows = r.rows.map(x => x.mark === 'done' ? x : { ...x, sub: 'Didn’t finish', mark: 'fail' });
  save();
}
// The request text was edited: Claude works out what it means, exactly as it does for what you say (pipe/brain.js).
async function understand(text, r) {
  r.note = 'Working out who this is for…';
  let p;
  try { p = await d.brain.understand(text, d.whoList(), {}); }
  catch (e) { console.log('onboarding: brain failed:', e.message); throw new Error('Huddle couldn’t work that request out just now. Try again, or try another request.'); }
  if (!p.confident && p.question) throw new Error(`Huddle wasn’t sure who you meant: ${p.question} Reword the request and try again.`);
  if (p.action === 'ask' && p.to) return { kind: 'ask', to: p.to, message: p.message };
  if (p.action === 'forward' && p.from && p.to) return { kind: 'forward', from: p.from, to: p.to, note: p.note };
  if (p.action === 'huddle' && p.members.length >= 2) return { kind: 'room', members: p.members, question: p.message };
  if (p.action === 'new') return { kind: 'new', message: p.message };
  if (p.action === 'chat' && p.reply) return { kind: 'say', reply: p.reply };
  throw new Error('Huddle couldn’t tell who that is for. Name one of your sessions or chats, or try another request.');
}
const isChat = (x) => x.kind === 'chat' || String(x.id || '').startsWith('chat:');
const asAgent = (x, role) => logic.agent(isChat(x) ? { ...x, kind: 'chat' } : x, role);
async function execute(plan, r) {
  const all = d.sessions.list(), session = (id) => all.find(s => s.id === id);
  if (plan.kind === 'track') {
    const live = [...d.sessions.running()].filter(([, s]) => s.name && !s.headless).map(([id, s]) => ({ id, name: s.name, state: s.state }));
    const g = d.rank.glance(live, d.mailbox.all().filter(m => !m.team));
    r.rows = [...g.needs.map(n => [n, 'Needs you']), ...g.working.map(n => [n, 'Working'])].slice(0, 2)
      .map(([name, sub]) => { const s = all.find(x => x.name === name); return s && { ...row(asAgent(s), sub), doneSub: sub }; }).filter(Boolean);
    return done(r, logic.glanceText(g, live.length));
  }
  if (plan.kind === 'find') {
    const res = d.sessions.resolve(plan.query), f = logic.foundText(res, plan.query);
    r.rows = res.match ? [{ ...row(asAgent(res.match), 'Found'), doneSub: 'Found' }] : [];
    return f.ok ? done(r, f.text) : fail(r, f.text);
  }
  if (plan.kind === 'say') { r.rows = []; return done(r, plan.reply); }
  if (plan.kind === 'forward') {
    const from = plan.from || (String(plan.fromId).startsWith('chat:') ? readable().find(c => c.id === plan.fromId) || (await d.elsewhere.list().catch(() => [])).find(c => c.id === plan.fromId) : session(plan.fromId));
    const to = plan.to || session(plan.toId);
    if (!from || !to) throw new Error('One of them is gone (a chat or session closed). Try another request.');
    const a = asAgent(from, 'from'), b = asAgent(to, 'to');
    r.rows = [{ ...row(a, 'Reading its latest reply', 'work'), doneSub: 'Its latest reply was sent' }, { ...row(b, 'Waiting'), doneSub: isChat(to) ? 'Has it' : 'Answered' }];
    const res = await d.forward({ from, to, note: plan.note || '' }); // throws with the plain reason (chat closed, browser setting off, no reply yet)
    r.rows[0] = { ...r.rows[0], sub: 'Its latest reply was sent', mark: 'done' };
    r.rows[1] = { ...r.rows[1], sub: 'Working on it', mark: 'work' };
    r.msgId = res.id; r.active = 1;
    return;
  }
  if (plan.kind === 'room') {
    const members = plan.members || plan.ids.map(session).filter(Boolean);
    if (members.length < 2) throw new Error('One of those sessions is gone. Try another request.');
    r.rows = members.slice(0, 2).map(m => ({ ...row(asAgent(m), 'Talking it through', 'work'), doneSub: 'Gave its view' }));
    r.limit = ROOM_LIMIT; r.room = true;
    r.msgId = d.sendTo({ id: d.team.roomKey(members), name: d.team.roomName(members), room: members }, plan.question).id;
    return;
  }
  if (plan.kind === 'ask' || plan.kind === 'new') {
    const to = plan.to;
    r.rows = to ? [{ ...row(asAgent(to), 'Working on it', 'work'), doneSub: 'Answered' }] : [];
    r.msgId = (plan.kind === 'new' ? d.startNew(plan.message) : isChat(to) ? d.askChat(to, plan.message) : d.sendTo(to, plan.message)).id;
    r.active = 0;
    return;
  }
  throw new Error('Huddle can’t do that one yet. Try another request.');
}
async function start(text) {
  text = String(text || '').trim();
  const r = run = { n: (run?.n || 0) + 1, stage: 'working', note: '', rows: [], result: '', error: '', msgId: null, t0: Date.now(), limit: LIMIT };
  if (!resumed) answers.firstRequest = { tried: true, succeeded: !!answers.firstRequest?.succeeded, template: current && text === current.text ? current.template : 'own words' };
  save();
  if (!answers.firstRequest) answers.firstRequest = { tried: false, succeeded: false };
  if (!text) { fail(r, 'There is nothing to send. Write a request first.'); return view(); }
  (async () => {
    try {
      const plan = current && text === current.text ? current.plan : await understand(text, r);
      if (run === r) { r.note = ''; await execute(plan, r); }
    } catch (e) { if (run === r && r.stage === 'working') fail(r, e.message); }
  })();
  await sleep(60); // the instant ones (who needs you, find) are already done
  return view();
}
// Where the request has got to: read from its mailbox record, the same one the dropdown's row and the answer card come from.
function runState() {
  const r = run;
  if (!r || r.stage !== 'working' || !r.msgId) return view();
  const m = d.mailbox.get(r.msgId);
  if (!m) fail(r, 'The request was lost before it was answered.');
  else if (m.status === 'answered' || m.status === 'asking' || m.status === 'sent') {
    d.mailbox.update(m.id, { seen: true }); // you are reading it here
    done(r, m.status === 'sent' ? `Sent to ${m.to.name}.` : logic.clip(logic.plain(m.say || m.reply || ''), 420) || 'It finished without saying anything.');
  } else if (m.status === 'failed') { d.mailbox.update(m.id, { seen: true }); fail(r, m.error); }
  else if (Date.now() - r.t0 > r.limit) fail(r, `No answer after ${Math.round(r.limit / 60000)} minutes, so Huddle stopped waiting. It may still arrive: it will show in Huddle’s menu if it does.`);
  else if (m.activity) { if (r.room) r.rows = r.rows.map(x => ({ ...x, sub: logic.clip(m.activity, 60) })); else if (r.rows[r.active ?? 0]) r.rows[r.active ?? 0].sub = logic.clip(m.activity, 60); }
  return view();
}

// ---- the window ----
function finish(how) {
  d.settings.onboarded = true; d.saveSettings();
  if (!resumed) { answers.completed = true; answers.completedAt = new Date().toISOString(); save(); }
  report();
  if (win && !win.isDestroyed()) win.close();
  if (how === 'open') d.showDropdown();
}
function show(step = 0) { // step = open at that screen to finish setup later (from the menu); 0 = the first run, from the start
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return win; }
  resumed = !!step;
  const fresh = { v: 1, startedAt: new Date().toISOString(), completed: false, lastScreen: 1 };
  if (resumed) { try { answers = JSON.parse(fs.readFileSync(FILE(), 'utf8')); } catch { answers = fresh; } } else { answers = fresh; save(); }
  chat = { checked: false, state: 'idle', browsers: [], chats: [], readable: [] }; listen = { speech: 'unknown', mic: 'unknown', busy: false, note: '' }; current = run = null; keysAsked = false;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, h = Math.min(OH, area.height - 16);
  win = new BrowserWindow({ width: OW, height: h, x: Math.round(area.x + (area.width - OW) / 2), y: Math.round(area.y + Math.max(8, (area.height - h) / 2 - 20)), show: false, frame: false, transparent: true, hasShadow: false,
    resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, title: 'Welcome to Huddle', webPreferences: { preload: path.join(__dirname, 'onboard-preload.js'), contextIsolation: true } });
  win.loadFile(path.join(__dirname, 'onboard.html'), step ? { hash: `step=${step}` } : {});
  win.once('ready-to-show', () => { win.show(); app.focus({ steal: true }); win.focus(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Closed part-way: nothing is trapped (the tray was working all along). It shows again next launch unless you got to the last screen.
  win.on('closed', () => { win = null; run = null; if (answers && !answers.completed) report(); });
  return win;
}

function attach(deps) {
  d = deps;
  const on = (ch, fn) => ipcMain.handle('onboard-' + ch, (_e, a) => fn(a));
  on('boot', () => ({ share: logic.shareLine(url()), uses: logic.USES, tools: logic.TOOLS, pains: logic.PAINS, appName: app.getName() }));
  on('found', () => logic.found(d.sessions.list()));
  on('tools', () => logic.detectTools(d.sessions.list(), fs.existsSync, os.homedir()));
  on('step', (n) => { // getting to the last screen counts as having been through it
    if (!answers) return;
    if (!resumed) { answers.lastScreen = Math.max(answers.lastScreen || 1, Number(n) || 1); save(); }
    if (Number(n) >= 6 && !d.settings.onboarded) { d.settings.onboarded = true; d.saveSettings(); }
  });
  // Screens 2 and 3. Continue saves that screen's answers; Skip saves nothing for it (null clears).
  on('answers', (a = {}) => {
    if (resumed) return;
    for (const k of ['uses', 'tools', 'pain', 'painText']) if (k in a) { if (a[k] === null || a[k] === undefined) delete answers[k]; else answers[k] = a[k]; }
    save();
  });
  on('chats', chatState); on('connect', connect);
  on('voice', voiceState); on('allow', allow);
  on('pane', (which) => { if (PANES[which]) shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${PANES[which]}`); });
  on('suggest', suggestion);
  on('run', start); on('run-state', runState); on('run-reset', () => { run = null; });
  on('finish', finish);
  on('close', () => { if (win && !win.isDestroyed()) win.close(); });
  // The dropdown's "Set up: …" line: what was skipped (or that the tour was left part-way), and the way back in.
  on('left', () => ({ started: !d.settings.onboarded, chats: d.settings.chats === 'off', voice: d.settings.optionKey === 'off' }));
  on('open', () => show(!d.settings.onboarded ? 0 : d.settings.chats === 'off' ? 4 : 5));
  return { show, isOpen: () => !!win && !win.isDestroyed() };
}

module.exports = { attach, OW, OH };

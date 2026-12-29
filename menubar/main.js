// Huddle menu-bar app: tray icon + dark dropdown + voice bubble, over the pipe (../pipe).
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, shell, Notification, clipboard, powerMonitor } = require('electron');
const { spawn, execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mascotPNG } = require('./icon');
const traypill = require('./traypill');
const voice = require('./voice');
const rank = require('./rank');
const marks = require('./marks');
const dctx = require('./decide-context');
const map = require('../pipe/map');
const onboarding = require('./onboarding');
const paths = require('./paths');
const setup = require('./setup');
const sessions = require('../pipe/sessions');
const mailbox = require('../pipe/mailbox');
const team = require('../pipe/team');
const brain = require('../pipe/brain');
const chief = require('../pipe/chief');
const hand = require('../pipe/hand');
const projects = require('../pipe/projects');
const answer = require('../pipe/answer');
const cleanup = require('../pipe/cleanup');
const closed = require('./closed');
const goals = require('../pipe/goals');
const errands = require('../pipe/errands');
const live = require('../pipe/live');
const cloud = require('../pipe/cloud');
const geminiKey = require('../pipe/key');
const elsewhere = require('../pipe/elsewhere');

process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');
const ME = { id: null, name: rank.ME, cwd: os.homedir() };
const W = 400, H = 640, BW = 320, BH = 110; // window sizes; each includes the see-through margin the card's shadow sits in (base.css)
const SETTINGS = path.join(os.homedir(), 'Huddle', 'menubar.json');
let settings = { speak: true };
try { settings = { ...settings, ...JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) }; } catch {}
settings.seenTurns = settings.seenTurns || {};
settings.seenBase = settings.seenBase || Date.now(); // work finished before this version isn't "new"
// A first launch (no settings file yet) opens onboarding, and asks macOS for nothing until its screens do: the browser is
// left alone until chats are connected there (chats), the ⌥ key watcher until it is allowed there (optionKey).
// An install from before onboarding has neither key, so both stay on as they were.
if (!fs.existsSync(SETTINGS) && !process.env.HUDDLE_DEV && !process.env.HUDDLE_SNAPSHOT) Object.assign(settings, { onboarded: false, chats: 'off', optionKey: 'off' });
// ---- what the terminal shows ----
// One short line per thing that happens (tell), and a red one when something breaks (fail), with what to run when there is
// a fix. Never what you said: only how many characters. Everything the app used to print (every screen update, word by
// word) is still there with HUDDLE_DEBUG=1, and in test runs. The record of a voice test is in ~/Huddle/huddle.log and brain.log.
const DEBUG = !!(process.env.HUDDLE_DEBUG || process.env.HUDDLE_DEV || process.env.HUDDLE_SNAPSHOT || process.env.HUDDLE_SELFTEST);
const dbg = (...a) => { if (DEBUG) console.log(...a); };
const RED = process.stdout.isTTY ? ['\x1b[31m', '\x1b[0m'] : ['', ''];
const clock = () => new Date().toTimeString().slice(0, 8);
const secs = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
const tell = (text) => console.log(`${clock()}  ${text}`);
const fail = (what, why) => console.log(`${clock()}  ${RED[0]}${what} FAILED: ${String(why).split('\n')[0].slice(0, 300)}${RED[1]}`);
const saveSettings = () => fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2));
let tray, win, bubble, onboard;
let last = null;           // { id, name, at, reply } — who answered most recently (reply target)
const announced = new Set(mailbox.all().filter(m => ['answered', 'failed'].includes(m.status)).map(m => m.id)); // don't re-announce old answers, or old sends that failed

function trayImage() {
  const img = nativeImage.createFromBuffer(mascotPNG(36), { scaleFactor: 2 });
  img.setTemplateImage(true);
  return img;
}
function under(w, h) {
  const b = tray.getBounds();
  const d = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
  return { x: Math.min(Math.max(Math.round(b.x + b.width / 2 - w / 2), d.x + 8), d.x + d.width - w - 8), y: d.y + 6 };
}
// Where you left the panel (moved/resized), if that spot is still on a screen; else under the tray icon.
function savedBounds() {
  const b = settings.panel;
  if (!b) return null;
  const d = screen.getDisplayMatching(b).workArea;
  const onScreen = b.x < d.x + d.width - 40 && b.x + b.width > d.x + 40 && b.y >= d.y - 4 && b.y < d.y + d.height - 40;
  return onScreen ? b : null;
}
// Where the wave goes: where you dragged it, if that spot is still on a screen; else under the tray icon.
function bubbleSpot() {
  const s = settings.bubble;
  if (!s) return under(BW, BH);
  const d = screen.getDisplayMatching({ x: s.x, y: s.y, width: BW, height: BH }).workArea;
  const onScreen = s.x < d.x + d.width - 40 && s.x + BW > d.x + 40 && s.y >= d.y - 4 && s.y < d.y + d.height - 40;
  return onScreen ? s : under(BW, BH);
}
function placeBubble() { const p = bubbleSpot(); bubble.setBounds({ x: p.x, y: p.y, width: BW, height: bubbleH }, false); }
// Drag the wave anywhere: bubble.js says start / move / end, the pointer's own spot on screen says where. It stays where
// you drop it (settings.bubble); dropped back by its home under the tray icon, it lives there again and follows the icon.
let drag = null;
ipcMain.on('bubble-drag', (_e, phase) => {
  if (!bubble || bubble.isDestroyed()) return;
  const c = screen.getCursorScreenPoint();
  if (phase === 'start') { const b = bubble.getBounds(); drag = { dx: c.x - b.x, dy: c.y - b.y }; return; }
  if (!drag) return;
  const d = screen.getDisplayNearestPoint(c).workArea;
  let x = Math.min(Math.max(c.x - drag.dx, d.x - BW + 60), d.x + d.width - 60), y = Math.min(Math.max(c.y - drag.dy, d.y), d.y + d.height - 60);
  if (phase === 'end') {
    drag = null;
    const home = under(BW, BH);
    if (Math.abs(x - home.x) < 28 && Math.abs(y - home.y) < 28) { ({ x, y } = home); delete settings.bubble; } else settings.bubble = { x, y };
    saveSettings();
  }
  bubble.setBounds({ x, y, width: BW, height: bubbleH }, false);
});
let saveTimer = null;
function rememberBounds() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { settings.panel = win.getBounds(); saveSettings(); }, 300); }
function showDropdown(focusId) {
  const b = savedBounds();
  if (b) win.setBounds(b, false); else { const p = under(W, H); win.setBounds({ x: p.x, y: p.y, width: W, height: H }, false); }
  if (bubble.isVisible() && !listening) bubble.hide(); // the list is on screen instead of the wave; the wave comes back when the list closes
  win.show(); win.focus(); win.webContents.send('shown', focusId || null);
}
// A click on the menu bar icon while the list is open reaches macOS twice: the press takes the list's focus away (it hides,
// win 'blur'), then the click itself arrives and found the list closed, so it opened it again. So: a click that lands just
// after the list hid by itself, or whose press began while the list was up, closes and does not reopen.
let blurHid = 0, pressedOpen = false;
const justHid = () => Date.now() - blurHid < 400;
function toggle() {
  const wasOpen = pressedOpen || justHid(); pressedOpen = false;
  if (win.isVisible()) return win.hide();
  if (!wasOpen) showDropdown();
}

function deliverNow(m) {
  // Electron's built-in Node runs the deliverer; HUDDLE_QUIET because this app posts its own notification.
  const p = spawn(process.execPath, [paths.deliver, m.id], { detached: true, stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HUDDLE_QUIET: '1' } });
  p.unref();
}
const NODE_ENV = () => ({ ...process.env, ELECTRON_RUN_AS_NODE: '1', HUDDLE_QUIET: '1' });
function sendTo(target, text) {
  if (target.room) { tell(`group started: ${target.name}`); const m = team.start({ from: ME, members: target.room, question: text, job: target.job || null, env: NODE_ENV() }); return m; }
  const t = sessions.list().find(s => s.id === target.id) || target;
  // A background session stopped on a question: your words are its answer, handed to the session itself (never a copy).
  const w = t.id ? sessions.waiting().get(t.id) : null;
  if (canAnswer(w)) { answerSession(t.id, w, text); return { id: null, to: { id: t.id, name: t.name } }; }
  if (canTell(w)) { answered.add(waitKey(t.id, w)); aside.delete(closeKey(t.id, w)); } // a Codex or Grok session whose turn ended on a question: this message is its answer, so it leaves NEEDS YOU now
  const m = mailbox.create({ from: ME, to: { id: t.id, name: t.name, cwd: t.cwd, ...(['grok', 'codex'].includes(t.source) && { source: t.source }) }, text });
  deliverNow(m);
  tell(`sent → ${t.name}`);
  return m;
}

// The bubble grows with what you say; its top stays put.
let bubbleH = BH;
ipcMain.handle('bubble-size', (_e, h) => {
  bubbleH = Math.max(60, Math.min(Math.ceil(h), 620));
  if (!bubble || bubble.isDestroyed()) return;
  const b = bubble.getBounds();
  if (b.height !== bubbleH) { bubble.setBounds({ ...b, height: bubbleH }, false); }
});

// New answers to things asked from the menu bar: answer card + notification + read aloud.
function announce() {
  for (const m of mailbox.all()) {
    if (!['answered', 'failed'].includes(m.status) || announced.has(m.id)) continue;
    announced.add(m.id);
    if (m.status === 'failed') { sayFailed(m); continue; }
    if (m.team) continue; // one member's part of a group room: the room announces once, combined
    // A session's ChatGPT ask landed: say so once (force only here, never on progress ticks). Before `last`/`heard`,
    // so it never becomes the target of your next voice message or of "more": the session has the answer.
    if (m.chatgpt && m.from.name !== ME.name) {
      holdUntil = Date.now() + 6000; working = null;
      showWork({ color: GREEN, status: 'ChatGPT done', tag: `→ ${short1(m.from.name)}`, text: '', hint: 'Answer is back in the session', still: true, force: true }); hideBubble(6000);
      continue;
    }
    last = { id: m.to.id, name: m.to.name, at: Date.now(), reply: m.reply, room: m.room };
    if (pendingBack && m.id === pendingBack.msgId) {
      const pb = pendingBack; pendingBack = null;
      forward({ from: pb.source, to: pb.target }).then(r => new Notification({ title: `Sent to ${r.name}`, body: `${pb.source.name.split(' ')[0]}'s answer` }).show())
        .catch(e => new Notification({ title: "Couldn't send it on", body: e.message }).show());
    }
    heard = { id: m.to.id, name: m.to.name, site: m.to.site, url: m.to.url, say: m.say || '', reply: m.reply || '', at: Date.now() }; // for "more"
    if (m.from.name !== ME.name) continue; // asked from a session: that session shows it
    if (m.link) clipboard.writeText(m.link); // the job's link: ready to paste
    if (m.jobDone) { holdUntil = Date.now() + 9000; showWork({ color: GREEN, status: 'Done', tag: m.to.name, text: m.link || '', hint: m.link ? 'Link copied' : '', still: true }); hideBubble(9000); }
    if (!m.decide && reportsItself(m)) { if (settings.speak) mailbox.update(m.id, { heard: true }); continue; } // part of a goal: the brain says what it means for the goal (tickGoals), so it is not read out here as well
    if (!m.decide && following(m)) continue; // an errand: answered is not done. The brain checks the outcome and says what it saw (tickErrands), so it is not read out here as well
    const who = m.room ? m.to.name : speaker(m.to);
    const n = new Notification({ title: isChat(m.to) ? `${who} answered in “${nameOf(m.to)}”` : `${who} answered`, body: m.reply.replace(/\s+/g, ' ').slice(0, 220), silent: settings.speak });
    n.on('click', () => { mailbox.update(m.id, { seen: true }); showDropdown(m.id); });
    n.show();
    if (m.decide) continue; // it ends on a choice: Huddle says it with its question (tickDecide)
    if (settings.speak && powerMonitor.getSystemIdleTime() < 120) mailbox.update(m.id, { heard: true }); // you're here and it's read to you: doesn't "need you" any more
    if (settings.speak) { talking = true; working = null; showWork({ color: WHITE, status: 'Speaking', tag: who, strength: 0.6, force: true }); say(`${who} ${m.room ? 'say' : 'says'}: ${m.say || m.reply}`, { done: () => { talking = false; hideBubble(200); } }); }
  }
  updateGlance();
}
// A message of yours that could not be handed to a session was only shown (the row says "Didn't send"). It is said too, once.
// Only a reason written as a plain sentence is said with it. A goal's task that failed is reported by the brain (tickGoals).
function sayFailed(m) {
  if (m.from.name !== ME.name || m.team || m.room || m.forward || m.chatgpt || m.chatJob || m.goal || isChat(m.to) || reportsItself(m)) return;
  const who = short1(m.to.name), why = String(m.error || '').replace(/\s+/g, ' ').trim();
  hear(`Huddle could not get the user's message "${String(m.text).replace(/\s+/g, ' ').slice(0, 160)}" to "${m.to.name}": ${why.slice(0, 200) || 'no reason given'}. Huddle told the user so.`);
  tell(`told you: could not reach ${m.to.name}`);
  toSay.push(`I could not get your message to ${who}.${/^[A-Z][^{}<>=_\\/]*[.!]$/.test(why) && !/exited|\bcode \d/i.test(why) ? ' ' + why : ''}`);
}

// ---- the glance: a few words beside the tray face. "2 need you" (amber), else "3 working", else just the face. ----
let glanced = null;
function updateGlance() {
  const live = [...new Map([...sessions.running(), ...sessions.waiting()])].filter(([, s]) => s.name && !s.headless).map(([id, s]) => ({ id, name: s.name, state: answered.has(waitKey(id, s)) ? 'working' : s.state }));
  const g = rank.glance(live, mailbox.all().filter(m => !m.team)), text = rank.words(g);
  const tip = [g.needs.length && `Needs you: ${g.needs.join(', ')}`, g.working.length && `Working: ${g.working.join(', ')}`].filter(Boolean).join('\n') || 'Nothing running';
  if (text + tip === glanced) return;
  glanced = text + tip;
  dbg('glance', JSON.stringify(g));
  // The tray item is one picture: a black capsule with the mark and these words (traypill.js). If it can't be drawn,
  // fall back to the plain mark with the words as the tray's own title.
  const title = !text ? '' : g.needs.length ? ` \x1b[33m${text}\x1b[0m` : ` ${text}`;
  traypill.pill(text, g.needs.length ? 'needs' : '').then(img => {
    if (img && !img.isEmpty()) { tray.setImage(img); tray.setTitle(''); } else { tray.setImage(trayImage()); tray.setTitle(title); }
  });
  tray.setToolTip(`${tip}\nHold ⌥ to talk`);
}

// ---- what needs you: one thing an agent needs from you. Nothing pops up for it. ----
// It shows under NEEDS YOU in the list and as the words beside the menu bar icon. Open its row and hold ⌥ to answer it.
// Four kinds: a group waiting for your yes, an answer that ended on a choice (pipe/decide.js), a background session stopped
// on a question (your words are handed to that session: pipe/answer.js; a Codex or Grok one gets them as a message), and a
// session stopped on a prompt in its own window (Huddle can't answer that one: open the session). Only an answer to something YOU asked from Huddle is said aloud.
let decision = null;       // the question your next words answer: { key, kind, id, from, title, choices: [{ label, done?, more?, run }], change?, at }
let thinking = false;      // Claude is working out what you just said
let optDown = false, onOptUp = null;
// What Huddle has already said aloud is not said again: kept in ~/Huddle/closed.json, so not after a restart either (menubar/closed.js).
// Answers that were already waiting when the app starts are not read out; all of them stay under NEEDS YOU.
const aside = closed.open({ file: path.join(os.homedir(), 'Huddle', 'closed.json'), seed: mailbox.all().filter(m => m.status === 'asking' || rank.openChoice(m)).map(m => 'm:' + m.id) });
const plainText = (t) => String(t || '').replace(/\*\*|__|`/g, '').replace(/^#+\s*/gm, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\n{2,}/g, '\n').trim();

// Who is asking, for the top of the panel: its tool, its name and the project it works in (decide-context.js).
const workdirs = new Map(); // session id → the folder it works in, looked up once
function workdirOf(id, fallback) {
  if (!workdirs.has(id)) { const s = sessions.list({ all: true }).find(x => x.id === id); workdirs.set(id, s ? (s.workdir || s.cwd || null) : null); if (workdirs.size > 200) workdirs.delete(workdirs.keys().next().value); }
  return workdirs.get(id) || fallback || null;
}
const whoOf = (m) => m.room ? { src: 'group', name: m.to.name } : isChat(m.to) ? { src: siteOf(m.to) || 'chat', name: nameOf(m.to) } : { src: marks.sourceOf(m.to), name: m.to.name, dir: workdirOf(m.to.id, m.to.cwd) };
function decisionFor(m) { // a message → what the panel shows, or null if there's nothing left to decide
  const base = { key: 'm:' + m.id, id: m.id, from: speaker(m.to), say: m.say || m.reply, who: { ...whoOf(m), since: Date.parse(m.answeredAt || m.createdAt) || 0 } };
  if (m.status === 'asking') {
    const v = m.verdict || {}, split = v.agreed ? [] : (Array.isArray(v.choices) ? v.choices : []).filter(c => typeof c === 'string' && c.trim()).slice(0, 3);
    const go = (note) => () => approveRoom(m, note), stop = { label: split.length ? 'Neither, stop' : 'No, change nothing', no: true, run: () => declineRoom(m) };
    return { ...base, kind: 'room', from: m.to.name, title: v.ask || 'Should I go ahead?', body: plainText(v.agreed ? (v.agree || []).join('\n') : v.split), more: true,
      choices: [...(split.length ? split.map(c => ({ label: c, run: go(c) })) : [{ label: 'Yes, go ahead', yes: true, run: go('') }]), stop] };
  }
  if (!rank.openChoice(m)) return null;
  const body = plainText(m.reply);
  return { ...base, kind: 'answer', from: m.to.name, title: m.decide.title, body: body.slice(0, 600), more: body.length > 150 || body.split('\n').length > 4,
    choices: m.decide.choices.map(c => ({ ...c, run: () => c.done ? finish(m) : c.more ? askChange(c.label) : sendChoice(m, c.label) })) };
}
// Which project a waiting session works in, looked up once per question.
const facts = new Map(); // decision key → { dir, first, last, ctx }
function factsFor(key, id, s) {
  let f = facts.get(key); if (f) return f;
  const info = sessions.list({ all: true }).find(x => x.id === id) || {};
  facts.set(key, f = { dir: info.workdir || info.cwd || s.cwd, first: info.first || '', last: info.topic || '', ctx: null });
  if (facts.size > 60) facts.delete(facts.keys().next().value);
  return f;
}
// A background session stopped on a question can be answered from here; a prompt in a session's own window cannot.
const canAnswer = (s) => !!(s && s.blocked && s.jobId);
// A Codex or Grok session whose turn ended on a question holds no job: a plain message to it is the answer (it is woken with it).
const canTell = (s) => !!(s && s.blocked && !s.jobId && s.source);
const waitKey = (id, s) => `s:${id}:${s.since}`;
const closeKey = (id, s) => closed.sessionKey(id, s); // what × closes it under: the question itself, so the same question does not come back when the session's status is written again
const answered = new Set(); // questions whose answer is on its way: they leave the panel and the count at once
// Your message went. Hands-free you are listening, not looking: Huddle SAYS so and only the wave shows. Otherwise the
// short "Sent" line shows as before.
function sentLine(who, show) {
  tell(`told you: sent to ${who}`);
  if (call.active && settings.speak) { say(`Sent to ${who}.`); return hideBubble(1500); }
  show();
}
// What a session says after your answer went straight to it (after.js): said like any other answer. Checked on the beat.
const later = require('./after')({ answerOf: (id) => sessions.lastAnswer(id), stateOf: (id) => sessions.list({ all: true }).find(x => x.id === id)?.state });
function tickAfter() {
  if (!later.waiting().length || !quiet() || speakingNow || Date.now() < holdUntil) return;
  const r = later.due()[0]; if (!r) return;
  const who = short1(r.name);
  last = { id: r.id, name: r.name, at: Date.now(), reply: r.reply };
  heard = { id: r.id, name: r.name, say: '', reply: r.reply, at: Date.now() }; // for "more"
  tell(`${r.name} replied (${r.reply.length} chars)`); trace('reply after answer', { chars: r.reply.length });
  if (!settings.speak) { if (!process.env.HUDDLE_DEV) new Notification({ title: `${who} answered`, body: r.reply.replace(/\s+/g, ' ').slice(0, 220) }).show(); return; }
  talking = true; working = null;
  if (!call.active) showWork({ color: WHITE, status: 'Speaking', tag: who, strength: 0.6, force: true });
  say(`${who} says: ${r.reply}`, { done: () => { talking = false; hideBubble(200); } });
}
function answerSession(id, s, text) {
  const key = waitKey(id, s), ck = closeKey(id, s), who = fname(s.name || 'it');
  if (canTell(s)) { sendTo({ id, name: s.name, cwd: s.cwd, source: s.source }, text); return sentLine(who, () => { showWork({ color: GREEN, status: `Sent. ${who} is on it.`, tag: `You → ${who}`, still: true, force: true }); hideBubble(1800); }); }
  answered.add(key); aside.delete(ck);
  if (!call.active) showWork({ color: SESSION_COLORS[0], status: `Sending your answer to ${who}`, tag: `You → ${who}`, strength: 0.45, force: true });
  answer.answerJob({ id, jobId: s.jobId, pid: s.pid }, text).then((r) => {
    dbg('answered', JSON.stringify({ session: s.name, job: s.jobId, queued: !!r.queued })); tell(`answer ${r.queued ? 'waiting in Terminal for' : 'sent →'} ${s.name}`);
    if (r.queued) { // a home-folder session: Claude Code starts it only in a terminal window, after you say Yes there. Open that window; your answer is already on the session.
      answered.delete(key); aside.add(ck);
      openInTerminal(`claude attach ${s.jobId}`);
      showWork({ color: WHITE, status: `Opened ${who} in Terminal`, tag: `You → ${who}`, text: 'Choose Yes there and it gets your answer.', still: true, force: true }); hideBubble(8000);
      if (settings.speak) say(`${who} lives in your home folder, so Claude Code asks you first. I opened it in Terminal. Choose Yes there and it gets your answer.`);
      return;
    }
    later.sent(id, s.name || who);
    sentLine(who, () => { showWork({ color: GREEN, status: `Sent. ${who} is on it.`, tag: `You → ${who}`, still: true, force: true }); hideBubble(1800); });
  }).catch(e => {
    fail('answer', e.message);
    answered.delete(key); aside.add(ck); // back under NEEDS YOU, without popping up again
    showWork({ color: WHITE, status: "Couldn't send your answer", tag: who, text: e.message, still: true, force: true }); hideBubble(8000);
    if (settings.speak) say(`I couldn't send your answer to ${who}. ${e.message}`);
  });
}
function decisionForSession(id, s) {
  const key = waitKey(id, s), f = factsFor(key, id, s), open = { label: 'Open', run: () => openSession(id).catch(e => fail('open', e.message)) };
  // Its question, and your answer in your own words: typed in the box on the panel, or said. Open is not an answer, so it is a small link beside × (choice 1 = Open, for ⌥1 and "open it").
  const src = s.source || 'claude code';
  if (canAnswer(s) || canTell(s)) return { key, ck: closeKey(id, s), kind: 'job', id, from: s.name, who: { src, name: s.name, dir: f.dir, since: s.since }, title: dctx.clip(plainText(s.needs), 260), body: '', ctx: dctx.rows(f.ctx, f), choices: [open], open: 1 };
  // Its own question is the headline when it wrote one down; a permission prompt's isn't on disk, so that one says what it is.
  return { key, ck: closeKey(id, s), kind: 'session', id, from: s.name, who: { src, name: s.name, dir: f.dir, since: s.since }, title: s.asked ? dctx.clip(plainText(s.needs), 260) : s.needs, body: '', ctx: dctx.rows(f.ctx, f), choices: [open] };
}
// A background session that is finished, with its work merged (pipe/cleanup.js): Huddle asks once whether to clean it up.
// Yes = Claude Code's own `claude rm` (off its list, working copy deleted, conversation kept). No = not asked again.
const tidying = new Set(); // on their way out: off the panel at once
function decisionForCleanup(c) {
  const key = `c:${c.id}:${c.since}`, who = fname(c.name);
  const yes = () => {
    tidying.add(key);
    showWork({ color: SESSION_COLORS[0], status: `Cleaning up ${who}`, tag: who, strength: 0.45, force: true });
    cleanup.remove(c).then(() => { tell(`cleaned up ${c.name}`); showWork({ color: GREEN, status: `Cleaned up ${who}`, tag: who, still: true, force: true }); hideBubble(1800); })
      .catch((e) => { fail('cleanup', e.message); tidying.delete(key); aside.add(key); showWork({ color: WHITE, status: `Couldn't clean up ${who}`, tag: who, text: e.message, still: true, force: true }); hideBubble(8000); if (settings.speak) say(`I couldn't clean up ${who}. Nothing was removed.`); });
  };
  return { key, kind: 'cleanup', id: c.id, from: c.name, who: { src: 'claude code', name: c.name, dir: c.dir, since: 0 }, say: `${c.name} is done and its work is merged. Want me to clean it up?`,
    title: 'Done, and its work is merged. Clean it up?', body: 'Its working copy is deleted and it leaves the list. The conversation is kept.',
    ctx: dctx.rows(map.about()[c.id] ? { about: map.about()[c.id].about } : null), choices: [{ label: 'Yes, clean up', yes: true, run: yes }, { label: 'Keep it', no: true, run: () => cleanup.keep(c) }] };
}
// Everything waiting on you right now: groups and answers first (oldest first), then sessions stopped on a prompt,
// and last a finished session Huddle could clean up.
function decisions() {
  const latest = rank.group(mailbox.all().filter(m => !m.team)).map(t => t.latest).reverse();
  const out = latest.filter(m => m.from.name === ME.name && (m.status === 'asking' || m.decide)).map(decisionFor).filter(Boolean);
  for (const [id, s] of sessions.waiting()) if (s.name && !s.headless && !answered.has(waitKey(id, s))) out.push(decisionForSession(id, s));
  for (const c of cleanup.finished()) { const d = decisionForCleanup(c); if (!tidying.has(d.key)) out.push(d); }
  return out;
}
// Runs every tick. The question your words would answer is let go when it was answered somewhere else, or when you have
// moved on (its row is closed and HOLD_MS passed). Then, if nothing else is going on, the next answer to something you
// asked is said aloud, once, with its question: hold ⌥ to answer it. Nothing opens; it stays under NEEDS YOU either way.
const HOLD_MS = 90000;
let focused = null; // key of the question whose row is open in the list
// The row that is open in the list, and the one that was open when you started talking. Holding ⌥ hides the list, so it is
// kept from that moment: "this", "it", "this one" are that row, and the brain is told so in plain words (pipe/brain.js nowLines).
let openRow = null, aboutRow = null; // { id, name }
function tickDecide() {
  if (decision) {
    const alive = decisions().some(d => d.key === decision.key);
    if (hearingYou() || thinking) return; // you're mid-sentence: let it finish first
    if (alive && (talking || focused === decision.key || Date.now() - decision.at < HOLD_MS)) return;
    clearDecision();
  }
  if (!bubble || hearingYou() || thinking || pendingSend || talking || win.isVisible() || Date.now() < holdUntil || (pending && Date.now() - pending.at < 45000)) return;
  const next = decisions().find(d => (d.kind === 'room' || d.kind === 'answer') && d.say && !aside.has(d.key));
  if (!next) return;
  aside.add(next.key);
  if (!settings.speak) return;
  decision = { ...next, at: Date.now() }; pending = null; working = null;
  const said = next.kind === 'room' ? next.say : `${fname(next.from)} says: ${next.say}`;
  talking = true;
  showWork({ color: WHITE, status: 'Speaking', tag: fname(next.from), hint: 'Hold ⌥ to answer', strength: 0.6, force: true });
  say(said.includes(next.title) ? said : `${said} ${next.title}`, { max: 900, done: () => { talking = false; if (decision) decision.at = Date.now(); hideBubble(200); } });
}
function clearDecision() {
  if (!decision) return;
  decision = null; onOptUp = null; holdUntil = Date.now() + 1500;
}
function hush() { voice.stopSaying(); talking = false; if (listening) { const l = listening; listening = null; l.stop(); } routing++; thinking = false; }
function putAside() { if (!decision) return; hush(); aside.add(decision.ck || decision.key); focused = null; clearDecision(); hideBubble(0); }
function choose(n) {
  const c = decision?.choices[n - 1]; if (!c) return;
  hush();
  if (c.more) return c.run(); // the question stays up until you've said what to change
  clearDecision(); c.run();
}
// "Change it": Huddle asks what; your next words are the change.
function askChange(label) {
  decision.change = label; decision.at = Date.now();
  toBubble({ t: 'state', status: 'What should change?', mode: '', hint: 'Hold ⌥ and say it' });
  if (settings.speak) say('What should change?');
  hideBubble(30000);
}
// What you said, understood by Claude as an answer to the question on the panel.
function answerDecision(ans) {
  const d = decision, not = (status) => { toBubble({ t: 'state', status, mode: 'err', hint: '' }); };
  if (d.kind === 'session') return ans.choice === 1 ? choose(1) : not('Answer that one in its own window');
  if (d.kind === 'job') { // a pick by number, else your own words go to the session as its answer
    if (d.choices[ans.choice - 1]) return choose(ans.choice);
    const s = sessions.waiting().get(d.id), words = String(ans.text || '').trim();
    if (!s || !words) return not(s ? 'Say your answer' : 'It already moved on');
    clearDecision(); return answerSession(d.id, s, words);
  }
  if (!d.change && d.choices[ans.choice - 1]) return choose(ans.choice);
  if (d.kind === 'cleanup') return ans.kind === 'yes' ? choose(1) : ans.kind === 'no' ? choose(2) : not('Say yes or no');
  const m = mailbox.get(d.id);
  if (d.kind === 'room') {
    if (ans.kind === 'no') return choose(d.choices.findIndex(c => c.no) + 1);
    if (ans.kind === 'yes') { const y = d.choices.findIndex(c => c.yes) + 1; return y ? choose(y) : not('Which one?'); }
    clearDecision(); return approveRoom(m, ans.text);
  }
  if (ans.kind === 'yes' && !d.change) return not('Which one?');
  clearDecision(); sendChoice(m, ans.text);
}
function decisionText() {
  const d = decision, list = d.choices.map((c, i) => `${i + 1}. ${c.label}`).join('  ');
  const job = d.kind === 'room' && mailbox.get(d.id)?.job;
  return `"${d.from}" needs the user to decide: "${d.title}"${job ? ` (whether ${nameOf(job.doer)} should now ${job.task})` : ''}. Its choices: ${list}. ` +
    (d.change ? `The user already picked "${d.change}"; what they say now is the change they want: answer_pending, kind "correct", choice null, text = the change in full.`
      : 'Picking one, saying yes/no to it, or answering it in their own words is an answer_pending. Anything meant for someone else, or a new request, is its own action.');
}
function approveRoom(m, note) {
  const doer = fname(nameOf(m.job?.doer || { name: 'it' }));
  team.approve(m.id, { note, env: NODE_ENV() });
  showWork({ color: SESSION_COLORS[Math.max(0, m.room.findIndex(x => x.id === m.job?.doer?.id))], status: `Telling ${doer} to go ahead`, tag: `Huddle → ${doer}`, strength: 0.45 });
  if (settings.speak) say(`Okay. Telling ${doer} to go ahead.`);
}
function declineRoom(m) {
  announced.add(m.id); team.decline(m.id); mailbox.update(m.id, { seen: true });
  showWork({ color: WHITE, status: 'Okay, nothing changed', tag: m.to.name, still: true }); hideBubble(2500);
  if (settings.speak) say('Okay, nothing was changed.');
}
function finish(m) {
  mailbox.update(m.id, { decided: true, seen: true });
  showWork({ color: GREEN, status: 'Done', tag: speaker(m.to), still: true }); hideBubble(1500);
}
function sendChoice(m, text) {
  // An open session answered through a copy, so the session itself never saw its own question: send that along.
  const before = m.viaCopy ? `\n\nFor context, the user had asked: "${m.text.slice(0, 1500)}"\nand you had answered:\n"""\n${String(m.reply).slice(0, 6000)}\n"""` : '';
  sendTo(m.to, `You asked the user: "${m.decide.title}" (${m.decide.choices.map(c => c.label).join(' / ')})\nThe user's answer: ${text}${before}`);
  mailbox.update(m.id, { decided: true, seen: true });
}
// ---- pass context between a Claude Code session and a ChatGPT chat (both ways) ----
// Session → chat: its latest answer is read from its transcript (no wake-up) and typed into the chat, labelled.
// Chat → session: ChatGPT's latest reply is read from the tab and sent to the session like any message (it answers).
const isChat = (x) => x && (x.kind === 'chat' || String(x.id || '').startsWith('chat:'));
const NEW_CHATGPT = { kind: 'chat', site: 'chatgpt', id: 'chat:new', name: 'new ChatGPT chat', fresh: true };
const siteOf = (x) => x?.site || elsewhere.siteOf(x?.url);
const BOT = elsewhere.BOT; // ChatGPT, Dot, Claude, Grok
// Ask a browser chat and wait for its answer: one mailbox record, so the chat's row goes working → done like a session's.
// Used by onboarding's first request.
function askChat(to, body) {
  const site = siteOf(to);
  const rec = mailbox.create({ from: ME, to: { id: to.fresh ? 'chat:new-' + Date.now().toString(36) : to.id, name: to.fresh ? 'ChatGPT' : to.name, cwd: os.homedir(), url: to.url || null, site }, text: body });
  if (site === 'chatgpt') mailbox.update(rec.id, { chatgpt: { link: to.fresh ? null : to.url } }); // same runner as huddle_chatgpt: waits for the full answer
  else { // Claude.ai / Dot / Grok: type it in, then wait for the reply
    mailbox.update(rec.id, { status: 'waking', activity: 'Sending', chatJob: true });
    (async () => {
      try {
        const chat = (await findChat(to.id)) || to;
        const reply = await elsewhere.ask(chat, body, { timeout: 15 * 60000, sent: () => mailbox.update(rec.id, { sentAt: new Date().toISOString(), activity: `${BOT[site]} is answering` }) });
        mailbox.update(rec.id, { status: 'answered', reply, link: chat.url, activity: null, answeredAt: new Date().toISOString() });
      } catch (e) { mailbox.update(rec.id, { status: 'failed', error: elsewhere.plain(e) }); }
    })();
  }
  return rec;
}
async function findChat(id) { return (await elsewhere.list()).find(c => c.id === id) || null; }
function sessionAnswer(id) {
  const m = mailbox.all().find(x => x.to.id === id && x.status === 'answered' && !x.team && Date.now() - Date.parse(x.answeredAt) < 60 * 60000);
  return m ? m.reply : sessions.lastAnswer(id);
}
// The last hand-over, so "send it back" knows the pair: { from, to, msgId (the session's answer to wait for), at }
let link = null, pendingBack = null;
async function forward({ from, to, note = '' }) {
  const fname1 = String(from.name).split(' ')[0];
  let text;
  try { text = isChat(from) ? await elsewhere.lastReply(from) : sessionAnswer(from.id); }
  catch (e) { throw new Error(elsewhere.plain(e)); }
  if (!text) throw new Error(`${fname1} has no answer to send yet.`);
  if (!isChat(to)) { // chat → session: deliver like any ask; the session answers back as usual
    const m = sendTo(to, `From the ${BOT[siteOf(from)] || 'ChatGPT'} chat "${from.name}" (its latest reply):\n\n${text}${note ? `\n\n${note}` : ''}`);
    link = { from, to, msgId: m.id, at: Date.now() };
    return { how: 'session', name: to.name, id: m.id };
  }
  const site = siteOf(to);
  const body = `${isChat(from) ? `from huddle (${BOT[siteOf(from)]})` : `from ${/grok/i.test(from.source) ? 'grok' : /codex/i.test(from.source) ? 'codex' : 'claude code'} (${fname1})`}:${note ? ` ${note}` : ''}\n\n${text}`;
  const toRec = { id: to.id, name: to.name, cwd: os.homedir(), url: to.url || null, site };
  // A chat answer, or ANY answer to a ChatGPT chat that doesn't exist yet (no tab to type into): run it as a chat-to-chat job.
  if (isChat(from) || to.fresh) return chatToChat({ from, to, toRec, body, site, what: `${nameOf(from)}'s latest answer${note ? ` + "${note}"` : ''}` });
  const rec = mailbox.create({ from: ME, to: toRec, text: `${fname1}'s latest answer${note ? ` + "${note}"` : ''}` });
  try {
    await elsewhere.send(to, body);
    link = { from, to, msgId: null, at: Date.now() };
    mailbox.update(rec.id, { status: 'sent', seen: true, reply: body, answeredAt: new Date().toISOString(), forward: true });
    return { how: 'chat', name: to.name, id: rec.id };
  } catch (e) {
    clipboard.writeText(body); // never lose it: it's ready to paste
    const why = elsewhere.plain(e);
    mailbox.update(rec.id, { status: 'failed', error: `${why} (It's copied: paste it in the chat.)`, forward: true });
    throw new Error(`${why} It's copied, so you can paste it.`);
  }
}

// Chat → chat (e.g. a Claude.ai chat's answer → ChatGPT, or ChatGPT's answer back into the Claude chat).
// The other side's answer comes back as a Huddle card + voice. ONE hop: it is never sent on again by itself.
function chatToChat({ from, to, toRec, body, site, what }) {
  link = { from, to, msgId: null, at: Date.now() };
  if (site === 'chatgpt') { // same runner as huddle_chatgpt: picked chat or a new one, waits for the full answer
    const rec = mailbox.create({ from: ME, to: { ...toRec, id: to.fresh ? 'chat:new-' + Date.now().toString(36) : to.id, name: to.fresh ? 'ChatGPT' : to.name }, text: body });
    mailbox.update(rec.id, { chatgpt: { link: to.fresh ? null : to.url }, what });
    return { how: 'chat', name: to.fresh ? 'a new ChatGPT chat' : to.name, id: rec.id };
  }
  // Claude.ai (or Dot): type + send, then wait for its reply (Claude: until it stops streaming).
  const rec = mailbox.create({ from: ME, to: toRec, text: body });
  mailbox.update(rec.id, { status: 'waking', activity: `${BOT[site]} is answering`, what, chatJob: true });
  (async () => {
    try {
      const chat = (await findChat(to.id)) || to;
      const reply = await elsewhere.ask(chat, body, { timeout: 15 * 60000 });
      mailbox.update(rec.id, { status: 'answered', reply, link: chat.url, answeredAt: new Date().toISOString() });
    } catch (e) {
      const why = elsewhere.plain(e);
      clipboard.writeText(body); // never lose it: it's ready to paste
      mailbox.update(rec.id, { status: 'failed', error: `${why} (It's copied: paste it in the chat.)` });
    }
  })();
  return { how: 'chat', name: to.name, id: rec.id };
}

// ---- the wave as the whole interface for huddles: colour = who's acting ----
const GREEN = '#62C384', AMBER = '#E0B445', WHITE = '#EDEBE7', SESSION_COLORS = ['#5AA2F5', '#C49BF0'];
let shown = 0; // bumps each time the bubble shows something new; a hide timer from before it is ignored
let lastWork = null; // what the wave last showed, so minimizing the dropdown can bring it back
function showWork(ev) {
  if (!bubble || bubble.isDestroyed() || listening || pendingSend || (pending && !ev.force)) return;
  lastWork = ev;
  if (win && win.isVisible()) return; // expanded: the dropdown is on screen instead of the wave
  shown++;
  if (!bubble.isVisible()) { placeBubble(); bubble.showInactive(); }
  toBubble({ t: 'work', ...ev });
}
const short1 = (n) => String(n || '').split(' · ')[0].split(' ')[0];
// Who answered, as Huddle says and shows it. Huddle only carries the message, so the speaker is the agent itself:
// a browser chat is its tool ("ChatGPT", "Grok", "Claude"), never the first word of the chat's title (a chat called
// "Huddle test reply" was read out as "Huddle says…"); a session is the first word of its name.
const speaker = (to) => isChat(to) ? (BOT[siteOf(to)] || 'The chat') : short1(to?.name);
let working = null, holdUntil = 0, talking = false; // id of the huddle the wave is showing; keep 'Done' up a moment
function tickWork() {
  const m = mailbox.all().find(x => !x.team && (x.from.name === ME.name || x.chatgpt) && ['queued', 'waking'].includes(x.status) && Date.now() - Date.parse(x.createdAt) < 35 * 60000);
  if (!m) { if (working) { working = null; if (!talking && Date.now() > holdUntil) hideBubble(0); } return; }
  working = m.id;
  if (m.chatgpt) { // a session asked ChatGPT: "ChatGPT researching… 4 min" (no force: never fights voice input)
    const min = Math.floor((Date.now() - Date.parse(m.createdAt)) / 60000);
    const act = !m.activity || /^(Writing|Finishing)$/.test(m.activity) ? (m.activity === 'Writing' ? 'writing' : 'researching') : m.activity.replace(/[.…]+$/, '').toLowerCase();
    return showWork({ color: SESSION_COLORS[0], status: `ChatGPT ${act}… ${min} min`, tag: `${short1(m.from.name)} → ChatGPT`, strength: 0.45 });
  }
  if (!m.room) { working = m.id; return showWork({ color: SESSION_COLORS[0], status: m.activity || 'Thinking', tag: speaker(m.to), strength: 0.45 }); }
  const f = m.flow || {}, idx = (n) => m.room.findIndex(x => x.name === n);
  const color = f.doing ? SESSION_COLORS[Math.max(0, idx(f.to))] : f.from ? SESSION_COLORS[Math.max(0, idx(f.from))] : WHITE;
  const tag = f.doing ? `${short1(f.to)} · working` : f.from && f.to ? `${short1(f.from)} → ${short1(f.to)}` : m.to.name;
  showWork({ color, status: m.activity || 'Talking it through', tag, text: '', hint: '', strength: 0.45 });
}
// ---- voice: hold ⌥, talk, let go; it sends after a short beat ----
let listening = null, pendingSend = null;
const toBubble = (ev) => (ev.t !== 'level' && dbg('bubble', JSON.stringify(ev)), bubble) && bubble && !bubble.isDestroyed() && bubble.webContents.send('voice', ev); // pasted text is never logged
// The voice, for the list: whose it is, how much of the month is used, and why it is not there when it is not.
const voiceState = () => { const c = cloud.state(); return { own: !!live.key(), plan: c.plan, used: c.used, limit: c.limit, why: live.key() ? null : c.why, known: c.known }; };
// Said on screen when there is no voice. What to do about it is in the list (the Voice line).
function showNoVoice() {
  const v = voiceState();
  const [status, hint] = v.own ? ["Gemini didn't answer", 'Try again in a moment.']
    : v.why === 'used_up' ? [v.plan === 'plus' ? "This month's voice is used up" : "This month's free voice is used up", 'Click the Huddle icon to keep going.']
    : v.why === 'off' ? ['Huddle has no voice yet', 'Click the Huddle icon to add your Gemini key.']
    : ["Can't reach Huddle's voice", 'Check your connection, then try again.'];
  talking = false; toBubble({ t: 'state', status, mode: 'err', hint });
  placeBubble(); bubble.showInactive();
  if (win?.isVisible()) win.webContents.send('voice');
  hideBubble(6000);
}
function hideBubble(ms = 0) { const e = shown; setTimeout(() => { if (e !== shown || talking) return; if (call.active) { if (!listening && !pendingSend && !thinking && !speakingNow && !call.turn?.started) callWave(); return; } /* hands-free: the wave stays, and says it is listening */ if (bubble && !listening && !pendingSend) bubble.hide(); }, ms); }
function ctx() { return last && Date.now() - last.at < 10 * 60000 ? last : null; }

// The streaming way to understand you (pipe/live.js): Gemini hears you as you speak and has the plan about half a second
// after you stop. On whenever a Gemini key is saved; "live": "off" in ~/Huddle/menubar.json (or HUDDLE_LIVE=off) turns it off. The key is
// in the Keychain (node pipe/key.js saves it). Anything goes wrong → the usual way (better transcript, then Claude), same request.
const liveOn = () => (process.env.HUDDLE_LIVE || settings.live || 'gemini') === 'gemini' && live.can(); // on whenever there is a voice: your own key or Huddle's own; "live": "off" turns it off
async function finishLive(lv, ev) {
  const my = routing;
  toBubble({ t: 'state', status: 'Understanding…', mode: 'live', hint: '' });
  const plan = await lv.stop();
  if (my !== routing) return voice.drop(ev.audio); // cancelled while it was working it out
  dbg('live', JSON.stringify(plan ? { ms: plan.ms, heard: plan.heard, quick: ev.text } : { plan: null, quick: ev.text }));
  if (plan && plan.heard) { voice.drop(ev.audio); toBubble({ t: 'partial', text: plan.heard }); trace('gemini heard', { ms: plan.ms, chars: plan.heard.length, plain: plan.plain }); return act(plan.heard, plan.action ? plan : null); } // only words: the brain decides
  // No plan from Gemini: the usual way, on the same recording.
  let text = ev.text;
  voice.drop(ev.audio);
  if (my === routing) act(text);
}
// The mic opening by itself after Huddle has spoken, so a back-and-forth needs no key. Off by default: holding ⌥ is the one
// way to talk. "followUp": "on" in ~/Huddle/menubar.json turns it on; then, say nothing for FOLLOW_MS and it closes.
const FOLLOW_MS = 5000;
// What happened to each press of ⌥, one line each in ~/Huddle/huddle.log, so "I held ⌥ and nothing happened" can be looked up
// afterwards. Times, what Huddle did and why; never what you said (only how many characters). Kept under about 1 MB.
let micAt = 0; // when the mic last opened, for "heard … · 6.1 s"
function termLine(ev, m) { // the same events, as the terminal's one line each
  switch (ev) {
    case 'mic opening': micAt = Date.now(); return tell(`${m.by === 'key' ? '⌥ down' : m.by === 'hands-free' ? 'listening (hands-free)' : m.by === 'follow-up' ? 'mic open (after Huddle spoke)' : 'mic open'}${aboutRow ? ` · row open: ${aboutRow.name}` : ''}`);
    case 'mic not opened': return tell(`mic not opened: ${m.why}`);
    case 'hands-free on': return tell('hands-free on: just talk, say "close" when done');
    case 'hands-free off': return tell(`hands-free off: ${m.why}`);
    case 'mic heard': case 'cut in heard': return tell(m.chars ? `heard (${m.chars} chars) · ${secs(Date.now() - micAt)}` : 'heard nothing');
    case 'mic failed': return fail('mic', m.msg);
    case 'mic crashed': return fail('mic', m.msg);
    case 'cut in': micAt = Date.now(); return tell('you cut in while Huddle spoke');
    case 'cut in dropped': return tell(`cut in dropped: ${m.why}`);
    case 'mic open': return tell('mic open: it stays open, talk any time (also over Huddle)');
    case 'mic closed': return tell(`mic closed: ${m.why}`);
    case 'you started': micAt = Date.now(); return tell('you started talking');
    case 'you stopped': return tell(m.chars ? `heard (${m.chars} chars) · ${secs(Date.now() - micAt)}` : 'heard nothing');
    case 'not heard': return fail('voice', m.why);
    case 'hands-free not on': return tell(`hands-free not on: ${m.why}`);
    case 'cancel': return tell(`cancelled: ${m.why}`);
    case 'speech started': return tell('speaking');
    case 'answer timing': { const first = m.audible ?? m.modelAudio, part = (a, b) => (a === null || b === null ? '?' : secs(a - b));
      return tell(`timing: ${m.end === 'gemini' ? 'Gemini said you stopped' : m.end === 'key up' ? '⌥ let go' : m.end === 'mic final' ? 'mic gave its last words' : 'words handed over'} → ${m.audible === null ? 'first sound from Gemini (playback not known)' : 'first sound'} ${secs(first)} · words ${part(m.heard, 0)} · brain ${part(m.brain, m.heard)} · voice ${part(m.modelAudio, m.say)}${m.audible === null ? '' : ` · playback ${secs(m.audible - m.modelAudio)}`}${m.quiet === null ? '' : ` · mic quiet ${secs(m.quiet)} before that`}`); }
    case 'nothing said': return fail('voice', m.why);
    case 'key ready': return m.access === false ? fail('⌥ key', 'turn on Huddle Keys in System Settings → Privacy & Security → Input Monitoring, then restart Huddle') : tell('⌥ key ready');
    case 'key error': return fail('⌥ key', m.msg === 'permission' ? 'turn on Huddle Keys in System Settings → Privacy & Security → Input Monitoring, then restart Huddle' : m.msg);
    case 'key helper missing': return tell(m.building ? 'building the ⌥ key helper…' : '⌥ key helper is missing');
    case 'key helper not built': return fail('⌥ key helper', `${m.msg} → run: sh menubar/keys/build.sh`);
  }
}
function trace(ev, more = {}) {
  try { termLine(ev, more); } catch {}
  const f = path.join(os.homedir(), 'Huddle', 'huddle.log');
  try { if (fs.statSync(f).size > 1e6) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(-3e5).replace(/^[^\n]*\n/, '')); } catch {}
  try { fs.appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), ev, ...more }) + '\n'); } catch {}
}
const micState = () => ({ card: decision?.kind, thinking: thinking || undefined, talking: talking || undefined, panel: !!(bubble && !bubble.isDestroyed() && bubble.isVisible()), dropdown: !!(win && win.isVisible()) || undefined });
const followOn = () => settings.speak && settings.followUp === 'on'; // off unless asked for: holding ⌥ is the one way to talk
// Call it when Huddle STARTS speaking; what it returns is run when the speech ends. Speech that was cut off (Esc, ×,
// "later", the dropdown) also "ends", so the mic opens only if nothing was cancelled in between.
function thenListen() {
  const my = routing;
  return () => {
    if (!followOn()) return false;
    setTimeout(() => { // a beat, so the mic never catches the end of Huddle's own voice
      if (my !== routing || listening || pendingSend || talking || thinking || (win && win.isVisible())) return hideBubble(1500);
      startVoice({ follow: true });
    }, 300);
    return true;
  };
}
// ---- answer timing: from the end of your speech to Huddle's first sound (lap.js says what each number is and is not) ----
// One `answer timing` line per spoken answer in ~/Huddle/huddle.log, and one in the terminal. It only reads the clock.
const lap = require('./lap')((o) => trace('answer timing', o));
let keyUpAt = 0, lastLoudAt = 0; // when ⌥ was last let go; when the open mic was last louder than the room
let keyless = false; // the words being worked out came in with no key held (for the log)

// ---- one open mic: the window that plays Huddle's voice also hears you, with echo cancelling (ears.js) ----
// Because the same window plays and listens, Huddle's own sound is taken out of what the mic hears: on speakers you can
// talk over Huddle and only you are heard. The mic is open for a whole hands-free conversation, and beside any line
// Huddle speaks (cutting in). It is never closed because Huddle talks. Hold ⌥ still listens through HuddleListen.
let micNo = null; // why the mic could not be had; cutting in is then left alone until a conversation asks again
let ear = null, mic = null; // ear = ears.js on the speaker window (startSpeaker); mic = the open one
const ring = []; let ringBytes = 0; // the last 2.5 s the mic heard, kept for the moment Gemini is connected
const loudness = (b) => { let x = 0; const n = b.length >> 1; for (let i = 0; i < n; i++) { const v = b.readInt16LE(i * 2) / 32768; x += v * v; } return n ? Math.sqrt(x / n) : 0; };
function micSync(why) { // open while a conversation is on or a line is being spoken; closed otherwise
  const want = call.active || !!cut;
  if (want && !mic && ear) {
    const m = mic = { by: call.active ? 'hands-free' : 'cut in' };
    m.h = ear.open({ pcm: onMic, closed: (w) => { if (mic !== m) return; mic = null; if (w !== 'closed') m.h.ready.then(() => micLost(w), (e) => micLost(e.message)); } });
    m.h.ready.then(() => { if (mic === m && call.active) { m.said = true; trace('mic open', { by: 'hands-free' }); } }, () => {});
  }
  if (!want && mic) { const m = mic; mic = null; ring.length = 0; ringBytes = 0; m.h.close(); if (m.said) trace('mic closed', { why: why || 'the line is over' }); }
}
function micLost(why) { // it did not open (no permission, no microphone) or it went away: said in words, on screen and in the log
  trace('mic closed', { why }); micNo = why;
  const c = cut; if (c) { cut = null; clearTimeout(c.timer); voice.endCutIn(); if (listening === c.handle) listening = null; }
  if (!call.active) return;
  endCall(why);
  toBubble({ t: 'partial', text: '' }); toBubble({ t: 'state', status: "Huddle can't hear you", mode: 'err', hint: why }); hideBubble(8000);
}
function onMic(b) {
  ring.push({ b, at: Date.now() }); ringBytes += b.length; while (ringBytes > 80000 && ring.length > 1) ringBytes -= ring.shift().b.length;
  const v = loudness(b);
  if (v > Math.min(0.02, Math.max(0.004, call.noise * 4))) lastLoudAt = Date.now(); // for the timing line only
  if (cut) { cut.feed(b); if (cut.state === 'listening') toBubble({ t: 'level', v: Math.min(1, v * 12) }); return; } // Huddle is speaking: the connection that reads the line hears you
  if (call.active) callMic(b, v);
}

// ---- cutting in: just start talking while Huddle speaks, and it stops and listens. No key. ----
// While Gemini reads a line aloud, the mic's sound goes to that same connection (pipe/live.js speak). Gemini says when you
// start talking (Huddle's sound stops at once) and hands over your words when you stop: they go to the brain like anything
// you say. Works on speakers: the mic does not hear Huddle (above). Off: "cutIn": "off" in ~/Huddle/menubar.json.
let cut = null; // { state: 'armed' | 'listening', feed, handle, at, timer }
const cutInOn = () => liveOn() && settings.cutIn !== 'off' && !!ear && (!micNo || call.active);
const callWave = () => { if (!call.active || !bubble || bubble.isDestroyed()) return; toBubble({ t: 'partial', text: '' }); toBubble({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: 'Hands-free. Say "close" when you are done.' }); if (!bubble.isVisible()) { placeBubble(); bubble.showInactive(); } };
function endCut(c, why) { // you cancelled, or it never heard you stop
  if (cut !== c) return;
  cut = null; clearTimeout(c.timer); voice.endCutIn(); micSync();
  if (listening === c.handle) listening = null;
  trace('cut in dropped', { why });
  if (call.active) callWave(); else hideBubble(0);
}
voice.cutIn({
  start(feed) { // a line started playing: the mic's sound goes to the connection that reads it
    if (!cutInOn() || listening || cut) return;
    cut = { state: 'armed', feed }; micSync();
    if (call.active) for (const r of ring) if (r.at >= call.preFrom) feed(r.b); // what you said between Huddle deciding to speak and its first sound is not lost
  },
  stop() { if (cut && cut.state === 'armed') { cut = null; micSync(); } }, // the line is over and you said nothing
  cutIn() {
    const c = cut; if (!c || c.state !== 'armed') return false;
    c.state = 'listening'; c.at = Date.now(); talking = false; keyless = true; shown++;
    listening = c.handle = { stop: () => endCut(c, 'stopped') };
    c.timer = setTimeout(() => endCut(c, 'no end of speech'), 30000);
    trace('cut in', micState());
    if (win.isVisible()) win.hide();
    placeBubble(); bubble.showInactive();
    toBubble({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: 'Stop talking to send' }); toBubble({ t: 'partial', text: '' });
  },
  heard(text, _line, ms = null) {
    const c = cut; if (!c || c.state !== 'listening') return;
    const mine = listening === c.handle;
    cut = null; clearTimeout(c.timer); micSync();
    if (!mine) return; // cancelled while you talked
    listening = null;
    const said = String(text || '').trim();
    trace('cut in heard', said ? { ms: Date.now() - c.at, chars: said.length } : { chars: 0 });
    if (!said && call.active) return callWave(); // a cough: it just keeps listening
    if (!said) { toBubble({ t: 'state', status: "Didn't catch that", mode: 'err', hint: 'Hold ⌥ and try again.' }); return hideBubble(2500); }
    if (call.active) call.heardAt = Date.now();
    lapEnd(ms === null ? 'handover' : 'gemini', Date.now() - (ms || 0));
    toBubble({ t: 'partial', text: said }); act(said);
  },
});
function lapEnd(by, at) { lap.end(by, at, { quiet: lastLoudAt && at - lastLoudAt < 15000 ? Math.max(0, at - lastLoudAt) : null }); lap.mark('heard'); }
// ---- hands-free: hold ⌥ once, then just talk ----
// After the first thing you say with ⌥ held, the mic (above) opens once and stays open: Huddle answers, you answer, you can
// talk over it, with no key, until you say you are done ("okay Huddle, close", "that's all": the brain understands what you
// mean, pipe/brain.js nowLines), click the wave, or say nothing for a while. On unless "handsFree": "off" in
// ~/Huddle/menubar.json (right-click the icon).
// Idle listening costs no voice minutes: Gemini is connected only when the mic gets loud (with the last 2.5 s it heard),
// and it is Gemini that says whether that was you talking, what you said, and when you stopped (pipe/live.js listen).
const call = { active: false, turn: null, loud: 0, noise: 0.002, coolUntil: 0, heardAt: 0, preFrom: 0, timer: null, held: null }; // turn = { lv, started, at, handle }: the one thing you are saying
const handsFreeOn = () => settings.handsFree !== 'off';
const callIdleMs = () => { const m = Number(settings.handsFreeIdleMin ?? 5); return m > 0 ? m * 60000 : 0; }; // 0 = never closes by itself
const hearingYou = () => !!listening; // you are talking: a key is held, or Gemini said you started
let speech = 0, speakingNow = false, spokeAt = 0;
// The mic while a conversation is on and Huddle is not speaking. Louder than the room for 0.2 s → Gemini is connected.
function callMic(b, v) {
  const t = call.turn;
  if (t) { t.lv.feed(b); if (t.started) toBubble({ t: 'level', v: Math.min(1, v * 12) }); return; }
  if (thinking || pendingSend || speakingNow || listening) { call.loud = 0; return; } // Huddle is working it out or about to speak, or ⌥ is held
  const bar = Math.min(0.02, Math.max(0.004, call.noise * 4)); // 4× the room, between -48 and -34 dB
  if (v > bar) call.loud++; else { call.loud = 0; call.noise = call.noise * 0.95 + v * 0.05; }
  if (call.loud >= 2 && Date.now() >= call.coolUntil) openTurn();
}
function openTurn() {
  call.loud = 0;
  const t = call.turn = { started: false, at: 0 }, mine = () => call.turn === t;
  t.lv = live.listen({ log: (m) => dbg('live', m),
    onStart() { // Gemini: that is you talking
      if (!mine()) return;
      t.started = true; t.at = call.heardAt = Date.now(); keyless = true; shown++;
      listening = t.handle = { stop: () => t.lv.stop() }; // ⌥ let go, Esc, a click: what you said so far is handed over (and dropped if it was a cancel)
      if (decision) decision.at = Date.now();
      trace('you started', micState()); callWave(); warmBrain();
    },
    onPartial(text) { if (mine()) toBubble({ t: 'partial', text }); },
    onHeard(text, ms) {
      if (!mine()) return;
      call.turn = null;
      if (listening !== t.handle) return; // cancelled while you talked
      listening = null;
      const said = String(text || '').trim();
      trace('you stopped', { ms: Date.now() - t.at, chars: said.length, gemini: ms });
      if (!said) return callWave();
      lapEnd(ms === null ? 'handover' : 'gemini', Date.now() - (ms || 0));
      call.heardAt = Date.now();
      toBubble({ t: 'partial', text: said }); act(said);
    },
    onEnd(why) { // the loud sound was not speech, or Gemini could not be reached
      if (!mine()) return;
      call.turn = null; call.coolUntil = Date.now() + 1000;
      if (why !== 'nothing said') { trace('not heard', { why }); if (!live.can()) endCall('no voice: ' + cloud.state().why); }
    },
  });
  for (const r of ring) t.lv.feed(r.b);
}
// Everything Huddle says aloud. The mic stays open: you can talk over it. If you are in the middle of a sentence Huddle
// waits until you are done (one line is kept; a newer one replaces it).
function say(text, opts = {}) {
  const t = call.turn;
  if (call.active && (t?.started || cut?.state === 'listening')) { const was = call.held; call.held = { text, opts }; if (was) try { was.opts.done && was.opts.done(); } catch {} return; }
  call.preFrom = Date.now();
  if (t) { call.turn = null; t.lv.cancel(); call.preFrom = 0; } // the mic had just got loud: if that is you, the line's own connection hears it from the start
  if (call.active && !thinking) toBubble({ t: 'work', color: WHITE, status: 'Speaking', tag: '', strength: 0.6 });
  const my = ++speech; speakingNow = true; spokeAt = Date.now(); lap.say();
  return voice.say(text, { ...opts, done: () => { if (my === speech) { speakingNow = false; call.heardAt = Date.now(); } opts.done && opts.done(); if (call.active) hideBubble(250); } });
}
function startCall() {
  if (call.active || !handsFreeOn()) return;
  const no = !ear ? 'the speaker window is off ("streamVoice": "off")' : !liveOn() ? 'Gemini is not the voice' : null;
  if (no) return trace('hands-free not on', { why: no });
  Object.assign(call, { active: true, turn: null, loud: 0, coolUntil: 0, heardAt: Date.now(), preFrom: 0, held: null });
  trace('hands-free on'); micNo = null;
  micSync();
  clearInterval(call.timer); call.timer = setInterval(tickCall, 250);
}
function endCall(why) {
  if (!call.active) return;
  call.active = false; clearInterval(call.timer); call.timer = null;
  trace('hands-free off', { why });
  const t = call.turn; call.turn = null; if (t) { t.lv.cancel(); if (listening === t.handle) listening = null; }
  micSync(why);
  const h = call.held; call.held = null; if (h) return say(h.text, h.opts); // something Huddle was waiting to tell you
  if (!speakingNow && !thinking && !pendingSend) { toBubble({ t: 'partial', text: '' }); toBubble({ t: 'state', status: 'Closed', mode: '', hint: 'Hold ⌥ to talk again' }); hideBubble(1500); }
}
// Four times a second while hands-free is on: what Huddle was holding back is said, and a long silence closes it.
function tickCall() {
  if (!call.active) return;
  if (!handsFreeOn()) return endCall('switched off');
  if (speakingNow && Date.now() - spokeAt > 5 * 60000) speakingNow = false; // a line that never reported its end
  if (listening || call.turn?.started || thinking || pendingSend || cut || speakingNow) return;
  if (call.held) { const h = call.held; call.held = null; return say(h.text, h.opts); }
  if (!live.key() && !live.can()) return endCall('no voice: ' + cloud.state().why);
  const idle = callIdleMs();
  if (idle && Date.now() - call.heardAt > idle) return endCall(`nothing said for ${Math.round(idle / 60000)} min`);
}
// "okay Huddle, close" and the like, caught at once. Anything less plain is understood by the brain (action "close").
const CLOSE_RE = /^\s*(?:(?:ok(?:ay)?|hey|alright|thanks?(?: you)?|never ?mind|that'?s (?:all|it)|we'?re done|i'?m done)[\s,.!]+)*(?:huddle[\s,.!]+)?(?:(?:never ?mind|that'?s (?:all|it)|thanks?(?: you)?|we'?re done|i'?m done)[\s,.!]+)*(?:you can |please |just )?(?:close(?: it| now| up)?|stop listening|hang up|good ?bye|bye(?: bye)?|go away|that'?s all for now)(?:[\s,.!]+(?:huddle|please|now|thanks?(?: you)?))*[\s.!]*$/i;

function startVoice(opts = {}) {
  folded = false;
  voice.stopSaying(); talking = false; shown++; if (decision) decision.at = Date.now();
  if (!live.key()) { cloud.fill(); if (!live.can()) { trace('mic not opened', { why: 'no voice: ' + cloud.state().why }); return showNoVoice(); } } // no voice = Huddle does not listen: never the Mac's own voice
  if (opts.hold && (listening || pendingSend)) return trace('mic not opened', { why: listening ? 'the mic is already open' : 'a message is about to send', ...micState() });
  aboutRow = win && win.isVisible() && openRow ? openRow : null;
  trace('mic opening', { row: aboutRow?.name, by: opts.hold ? 'key' : opts.follow ? 'follow-up' : 'other', ...micState() });
  if (pendingSend) return cancelVoice('you started talking again before it sent');
  if (listening) return listening.stop();
  win.hide();
  placeBubble(); bubble.showInactive();
  toBubble({ t: 'state', status: 'Listening…', mode: 'live', mic: true, hint: opts.hold ? 'Let go of ⌥ to send' : opts.follow ? 'Just talk. Say nothing and it closes.' : 'Stop talking to send' });
  toBubble({ t: 'partial', text: '' }); toBubble({ t: 'target', name: null });
  let lv = null;
  // With the brain on, Gemini only HEARS you (fast, and good with names); the brain decides, so it has the thread and can
  // read your sessions. Gemini deciding by itself, with no memory, is kept only for the old understanding step.
  const ears = () => { if (brainOn()) return live.hear({ names: hints(), log: (m) => dbg('live', m) });
    const who = whoList(); return live.start({ who, now: nowCtx(who), projects: projects.list(sessions.list({ all: true })).slice(0, 40), log: (m) => dbg('live', m) }); };
  const feed = (b) => lv && lv.feed(b);
  if (liveOn()) lv = ears();
  let spoke = false;
  const me = listening = voice.listen((ev) => {
    if (listening !== me) { lv?.cancel(); if (ev.t === 'final') voice.drop(ev.audio); return; } // cancelled (Esc, click, "cancel"): what the mic still hands back is dropped, never acted on
    if (ev.t === 'level') toBubble(ev);
    if (ev.t === 'partial') {
      if (ev.text) spoke = true;
      toBubble(ev);
    }
    if (ev.t === 'final' && opts.hold && String(ev.text || '').trim()) startCall(); // the first thing you said with ⌥ held: from here on, just talk
    if (ev.t === 'final' && opts.follow && !String(ev.text || '').trim()) { // you had nothing to add: close quietly, no "didn't catch that"
      listening = null; lv?.cancel(); voice.drop(ev.audio);
      hideBubble(0);
      return;
    }
    if (ev.t === 'final') keyless = !!opts.follow;
    if (ev.t === 'final' && String(ev.text || '').trim()) { const up = opts.hold && keyUpAt && Date.now() - keyUpAt < 5000; lap.end(up ? 'key up' : 'mic final', up ? keyUpAt : Date.now()); }
    if (ev.t === 'final' || ev.t === 'error') trace(ev.t === 'final' ? 'mic heard' : 'mic failed', ev.t === 'final' ? { chars: String(ev.text || '').length } : { msg: ev.msg });
    if (ev.t === 'error') {
      listening = null;
      toBubble({ t: 'state', status: ev.msg.includes('permission') ? 'Huddle needs mic + speech permission' : "Couldn't listen", mode: 'err', hint: ev.msg.includes('permission') ? 'System Settings → Privacy & Security → Microphone / Speech Recognition → Huddle Listen' : ev.msg });
      hideBubble(5000);
    }
    if (ev.t === 'final') { listening = null; if (lv) return finishLive(lv, ev); voice.drop(ev.audio); if (ev.quick) toBubble({ t: 'partial', text: ev.text }); act(ev.text); }
  }, { hold: !!opts.hold, hints: hints(), ...(lv && { pcm: feed }) });
  if (opts.follow) setTimeout(() => { if (listening === me && !spoke) me.stop(); }, FOLLOW_MS);
}

// Session names for the speech helper, so it hears "farza" as farza: full names plus their first word.
function hints() {
  const names = sessions.list().map(s => s.name).filter(Boolean);
  const chats = chatCache.map(c => c.name.split(' · ')[0]);
  return [...new Set([...chats, 'agentphone', 'agent phone', ...names.map(n => n.split(' ')[0]), ...names])].slice(0, 100);
}

// ---- understanding: everything you say goes to Claude (pipe/brain.js) with everything Huddle knows. No keyword rules. ----
let heard = null;   // the last answer read aloud: { id, name, say, reply, at } (for "more")
let pending = null; // what Huddle is waiting on: { kind: 'plan', line, run, at } | { kind: 'clarify', text, at }
let chatCache = []; // ChatGPT chats open in the browser, refreshed in the background
const refreshChats = () => settings.chats === 'off' ? Promise.resolve() : elsewhere.list().then(c => (chatCache = c)).catch(() => {}); // off = not connected in onboarding yet: don't touch the browser
const fname = (n) => String(n).split(' ')[0];
const nameOf = (x) => isChat(x) ? String(x.name).split(' · ')[0] : String(x.name);
const titleFrom = (t) => String(t).replace(/^(hey|hi|so|ok(ay)?|um+|uh+|can you|could you|please|i want you to|,|\s)+/gi, '').split(/\s+/).slice(0, 6).join(' ').replace(/[.,!?]+$/, '') || 'New session';
const NEW = { id: null, name: 'New session', cwd: os.homedir() };
const newSession = (message, tool, folder) => ({ ...NEW, name: titleFrom(message), ...(folder && { cwd: folder.dir }), ...(tool === 'codex' && { source: 'codex' }) });

// ---- goals: something you asked Huddle to see through (pipe/goals.js). The brain plans the groups; this starts them. ----
// How many of a goal's sessions work at once. One by default: each is a whole Claude Code or Codex run, and that is what an
// 8 GB Mac carries next to the brain. "goalSessions": 2 in ~/Huddle/menubar.json raises it (4 at most).
const goalCap = () => Math.max(1, Math.min(4, Math.floor(Number(settings.goalSessions)) || 1));
// The plan as Huddle says it before anything starts.
function goalLine(g) {
  const n = g.groups.length, cap = Math.min(goalCap(), n);
  const parts = g.groups.map(x => `${x.title}, ${x.items.length} ${x.items.length === 1 ? 'item' : 'items'}${x.session ? `, for ${fname(x.session.name)}` : ''}`);
  return `${n === 1 ? 'One group' : `${n} groups`}: ${parts.join('. ')}. ${n === 1 ? 'One session does it' : `One session each, ${cap === 1 ? 'one after the other' : `${cap} at a time`}`}. Go?`;
}
// Start the groups whose turn it is: each one's task goes out like anything else you send (sendTo), and the record keeps
// the handle. A new session has no id until its first turn ends, so the handle is the mailbox record.
function startGroups(g) {
  for (const grp of goals.next(g, goalCap())) {
    try {
      if (grp.session && sessions.waiting().has(grp.session.id)) throw new Error('it is waiting on your answer to something else');
      const target = grp.session ? (sessions.list({ all: true }).find(x => x.id === grp.session.id) || grp.session)
        : { ...NEW, name: grp.title, ...(grp.dir && fs.existsSync(grp.dir) && { cwd: grp.dir }), ...(grp.tool === 'codex' && { source: 'codex' }) };
      const m = sendTo(target, goals.task(g, grp));
      if (m?.id) mailbox.update(m.id, { goal: g.id, group: grp.n }); // so its answer is known to belong to this goal
      g = goals.setGroup(g.id, grp.n, { state: 'working', msg: m?.id || null, startedAt: new Date().toISOString() }, grp.session ? `sent to ${grp.session.name}` : 'a session was started');
    } catch (e) {
      fail('start goal group', e.message);
      g = goals.setGroup(g.id, grp.n, { state: 'failed', note: `Could not start: ${e.message}`.slice(0, 300) }, `could not start: ${e.message}`);
    }
  }
  return g;
}
function startGoal(id) {
  let g;
  try { g = startGroups(goals.start(id)); }
  catch (e) { fail('start goal', e.message); toBubble({ t: 'state', status: "Couldn't start it", mode: 'err', hint: e.message }); if (settings.speak) say(`I couldn't start it. ${e.message}`); return hideBubble(5000); }
  const on = g.groups.filter(x => x.state === 'working'), failed = g.groups.filter(x => x.state === 'failed');
  hear(`The user said yes to goal ${g.id}. Huddle started ${on.map(x => `group ${x.n} "${x.title}"`).join(', ') || 'no group'}${failed.length ? `; ${failed.map(x => `group ${x.n} could not start`).join(', ')}` : ''}. The record has the details.`);
  dbg('goal', JSON.stringify({ id: g.id, started: on.map(x => x.n), failed: failed.map(x => x.n), groups: g.groups.length }));
  toBubble({ t: 'partial', text: '' });
  toBubble({ t: 'state', status: on.length ? `Started. ${on.length === 1 ? fname(on[0].title) + ' is' : on.length + ' sessions are'} on it.` : "Couldn't start any of it", mode: on.length ? 'ok' : 'err', hint: '' }); hideBubble(on.length ? 1500 : 5000);
}


// ---- the wake-up: Huddle looks at the open goals by itself, every few seconds, from what is on disk. When a group's
// session stops, asks or dies it writes that down, starts the next group, and wakes the brain to say what it means. ----
const GOAL_TICK = 5000;
let goalAt = 0, goalBusy = false; // goalBusy = the brain is working out a report
const toSay = [];                 // reports waiting for a quiet moment
// Is this answer part of an open goal? Then the brain reports it, and announce() does not read it out as well.
function reportsItself(m) {
  if (!brainOn() || m.room || isChat(m.to)) return false;
  try { return goals.open().some(g => g.id === m.goal || g.groups.some(x => x.msg === m.id)); } catch { return false; } // only what Huddle sent for the goal: an answer to something you asked that session yourself is read to you as always
}
// Nothing else is going on: you are not talking or being talked to, no plan waits on your yes, no other Claude call runs.
const quiet = () => !thinking && !mapJob && !boss?.busy() && !hearingYou() && !talking && !pendingSend && !(pending && Date.now() - pending.at < 45000) && !goalBusy && !(win && win.isVisible());
function tickGoals() {
  if (Date.now() - goalAt < GOAL_TICK) return sayNext();
  goalAt = Date.now();
  let open = []; try { open = goals.open(); } catch (e) { fail('goals', e.message); }
  if (!open.length) return sayNext();
  let mail = null, waits = null, list = null; // read once per look, and only what a group needs
  const world = { get mail() { return mail || (mail = mailbox.all()); }, waiting: () => waits || (waits = sessions.waiting()), list: () => list || (list = sessions.list({ all: true })),
    age: (id) => { try { return Date.now() - fs.statSync(path.join(mailbox.DIR, `${id}.json`)).mtimeMs; } catch { return 0; } } };
  for (let g of open) {
    try {
      const r = goals.check(g, world);
      for (const c of r.patches) g = goals.setGroup(g.id, c.n, c.patch, c.line);
      if (r.patches.length) dbg('goal', JSON.stringify({ id: g.id, now: r.patches.map(c => `${c.n}:${c.patch.state || 'named'}`) }));
      g = startGroups(g); // a place came free: the next group starts
      // A question that is already up as a card is not said as well; the brain hears of it with the next thing you say.
      for (const e of r.events.filter(e => e.card)) { goals.told(g.id, e.n, e.sig); hear(`${e.line} Huddle shows it to the user as a card.`); }
      const news = r.events.filter(e => !e.card).map(e => e.heard ? { ...e, line: `${e.line} (The user sent that themselves and Huddle already read this answer to them: say only what it changes for the goal, or nothing.)` } : e);
      if (news.length && quiet()) wakeBrain(g, news);
    } catch (e) { fail('goal check', e.message); }
  }
  sayNext();
}
// The brain is woken with what happened: it reads what it needs, writes the record, and returns what you should hear.
// Whatever it returns, nothing is sent or started from here. No brain (old step, or it failed): the plain facts are said.
async function wakeBrain(g, events) {
  goalBusy = true;
  const t0 = Date.now(), lines = events.map(e => e.line);
  let reply = '';
  try {
    if (!brainOn()) throw new Error('the old step is in use');
    const who = whoList(), places = projects.list(sessions.list({ all: true })).slice(0, 40);
    const p = await theBoss().happened(lines, who, {}, places);
    // Saying nothing is only right for an answer you already heard. Anything else was kept from being read out (announce), so it is said.
    reply = p.action === 'none' ? plainReport(events.filter(e => !e.heard)) : (p.action === 'chat' && p.reply) || plainReport(events);
    brainLog({ woke: g.id, events: events.map(e => `${e.n}:${e.kind}`), action: p.action, reply: reply || undefined, opened: p.opened, ms: p.ms });
  } catch (e) {
    brainLog({ woke: g.id, events: events.map(e => `${e.n}:${e.kind}`), failed: e.message, ms: Date.now() - t0 });
    reply = plainReport(events.filter(e => !e.heard));
  }
  try { for (const e of events) goals.told(g.id, e.n, e.sig); } catch (e) { fail('goal told', e.message); }
  goalBusy = false;
  if (reply) { toSay.push(reply); while (toSay.length > SAY_MAX) toSay.shift(); }
  sayNext();
}
const plainReport = (events) => events.map(e => e.line.replace(/^G\d+ group \d+ /, '').replace(/ \(session "[^"]*"\)/, '')).join(' ').slice(0, 700);
const SAY_MAX = 5; // reports kept for a quiet moment; older ones are dropped (the record has them)
// Say the next report when nothing else is going on. Huddle started this, not you, so the mic does not open after it.
function sayNext() { if (toSay.length && quiet()) speakUp(toSay.shift()); }
function speakUp(text) {
  if (!process.env.HUDDLE_DEV) new Notification({ title: 'Huddle', body: text.slice(0, 220), silent: settings.speak }).show();
  const read = Math.max(6000, text.length * 70);
  holdUntil = Date.now() + (settings.speak ? 1500 : read);
  showWork({ color: WHITE, status: 'Huddle', tag: '', text: settings.speak ? '' : text, hint: 'Hold ⌥ to reply', strength: 0.6, force: true });
  if (!settings.speak) return hideBubble(read);
  talking = true; say(text, { max: 900, done: () => { talking = false; hideBubble(2500); } });
}

// ---- errands: you told Huddle to have a session DO something (pipe/errands.js). Its answer is not the end of it:
// Huddle wakes the brain with your words and what the session said, the brain looks for itself whether what you wanted is
// true, and you hear that instead of the answer read out. While the brain says the session is still at it, a later turn
// of that session wakes it again. The errand is one field on the message's own mailbox record, so it outlives a restart. ----
const following = (m) => m.errand?.state === 'open' && !m.room && !isChat(m.to);
let errandAt = 0;
function tickErrands() {
  if (goalBusy || Date.now() - errandAt < GOAL_TICK) return;
  errandAt = Date.now();
  const mail = mailbox.all(); let list = null;
  const world = { mail, list: () => list || (list = sessions.list({ all: true })) };
  for (const m of mail) {
    if (!m.errand) continue;
    let e = null; try { e = errands.check(m, world); } catch (err) { fail('errand check', err.message); }
    if (!e) continue;
    if (e.close) { dbg('errand', JSON.stringify({ id: m.id, closed: e.close })); mailbox.update(m.id, { errand: errands.close(m.errand, e.close) }); continue; }
    if (!quiet()) return; // said, or looked into, when nothing else is going on
    if (e.say) { mailbox.update(m.id, { errand: errands.spoken(m.errand) }); return speakUp(e.say); } // off the record as it is said: never twice
    return void wakeErrand(m, e);
  }
}
// The brain is woken with what happened and returns what you hear. Only its words are used: a move it returns instead is
// dropped, so no message goes out and no command runs from here. "Done" counts only when it looked for itself (a read).
// No brain, an error, too slow, or no words about an answer you have not heard: the session's answer is read out, as before.
async function wakeErrand(m, e) {
  goalBusy = true;
  const t0 = Date.now(), ms = checkMs() * 2, raw = e.heard ? '' : `${speaker(m.to)} says: ${e.text}`; let line = raw, state = 'told', timer = null;
  try {
    if (!brainOn()) throw new Error('the old step is in use');
    const who = whoList(), places = projects.list(sessions.list({ all: true })).slice(0, 40);
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the check took too long')), ms); });
    const p = await Promise.race([theBoss().happened(errands.lines(m, e), who, {}, places, { timeout: ms }), late]);
    const reply = p.action === 'chat' ? String(p.reply || '').trim() : '', looked = !!(p.ran?.length || p.opened?.length);
    if (reply && (p.outcome !== 'done' || looked)) { line = reply; state = p.outcome === 'done' ? 'done' : p.outcome === 'working' ? 'open' : 'told'; }
    else if (p.action === 'none' && e.kind === 'turn') { line = ''; state = 'open'; } // a later turn that changes nothing for the errand is not said
    else if (p.action === 'none' && p.outcome === 'working') state = 'open';
    brainLog({ woke: 'errand', to: m.to.name, event: e.kind, action: p.action, outcome: p.outcome || undefined, reply: reply || undefined, readOut: line === raw || undefined, ran: p.ran?.length ? p.ran : undefined, opened: p.opened, ms: p.ms });
  } catch (err) {
    brainLog({ woke: 'errand', to: m.to.name, event: e.kind, failed: err.message, ms: Date.now() - t0 });
  } finally { clearTimeout(timer); }
  if (line === raw && raw) hear(`"${m.to.name}" answered the errand "${m.errand.said.slice(0, 160)}" and Huddle read its answer to the user. Nobody checked whether it is done.`);
  // Not done, in the brain's own words: its row stays under NEEDS YOU until you open it. Anything else you have now heard.
  try { mailbox.update(m.id, { errand: errands.told(mailbox.get(m.id)?.errand || m.errand, e.sig, state, line), ...(e.kind === 'answer' && { heard: !(state === 'told' && line !== raw) }) }); } catch (err) { fail('errand told', err.message); }
  goalBusy = false; errandAt = 0;
  tickErrands();
}

// Everyone Huddle could involve, numbered for Claude: sessions (with what they last said) + open ChatGPT chats.
function whoList() {
  const all = sessions.list({ all: true });
  const top = sessions.list().slice(0, 40);
  const about = map.about();
  const list = top.map((s, i) => ({ kind: 'session', ...s, about: about[s.id]?.about || '', said: i < 12 ? (() => { try { return sessionAnswer(s.id); } catch { return ''; } })() : '' }));
  // Last row: a ChatGPT chat that doesn't exist yet ("send this Claude chat to ChatGPT" with none open = a new one).
  return [...list, ...chatCache.map(c => ({ kind: 'chat', ...c })), NEW_CHATGPT];
}
function nowCtx(who) {
  const n = (x) => x && nameOf(x);
  const c = {};
  if (last && Date.now() - last.at < 10 * 60000) c.last = n(last);
  if (heard && Date.now() - heard.at < 15 * 60000) c.heard = n(heard);
  if (link && Date.now() - link.at < 60 * 60000) c.link = `${n(link.from)}'s answer was sent to ${n(link.to)}`;
  if (aboutRow) c.open = aboutRow.name;
  if (call.active) c.handsFree = true;
  if (decision) c.pending = { text: decisionText() };
  else if (pending?.kind === 'plan') c.pending = { text: `Huddle read back this plan and asked "Go?": "${pending.line}". Yes/no is answer_pending; a different request is a correction (return the corrected full action).` };
  else if (pending?.kind === 'clarify') c.pending = { text: `${pending.text} Combine their answer with the original request and return the FULL action (not answer_pending).` };
  return c;
}

// Who works out what you meant: the brain (pipe/chief.js), ONE agent that hears everything you say, keeps the thread and
// answers questions about your sessions itself. It can only read; what it plans is carried out below, as before.
// The old step (pipe/brain.js) is used only when the brain cannot run on this Mac at all (its package is not installed),
// or when "brain": "old" is in ~/Huddle/menubar.json (HUDDLE_BRAIN=old).
let boss = null, mapJob = null; // mapJob = the map's Claude call while it runs. What you say never waits for it.
const brainOn = () => (process.env.HUDDLE_BRAIN || settings.brain) !== 'old';
const hear = (line) => { if (boss) boss.note(line); }; // something the brain did not hear itself: told with the next thing you say
// One line per thing you said, kept in ~/Huddle/brain.log (on this Mac only): what you said, what the brain made of it,
// which sessions it opened and how long it took. It is how a voice test is checked afterwards.
const brainLog = (o) => { dbg('chief', JSON.stringify(o)); if (!o.woke) lap.mark('brain');
  const about = o.woke === 'hand' ? 'check after a command' : o.woke === 'errand' ? `check on what ${o.to} was told to do` : `report on goal ${o.woke}`;
  if (o.failed) fail(o.woke ? `brain (${about})` : 'brain', /SDK is not installed/.test(o.failed) ? 'its package is not installed → run: npm ci   (in the pipe folder), then restart Huddle. The backup step answers until then.' : o.failed);
  else if (o.woke) tell(`brain: ${about}${o.opened?.length ? ` · read ${o.opened.join(', ')}` : ''} · ${secs(o.ms)}`); try { fs.appendFileSync(path.join(os.homedir(), 'Huddle', 'brain.log'), JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n'); } catch {} };
const theBoss = () => (boss = boss || chief.start({ log: (m) => dbg('chief', m), onRead: (w) => { if (thinking) toBubble({ t: 'state', status: w.kind === 'command' ? 'Checking on your Mac…' : w.kind === 'history' && w.name === 'your ChatGPT chats' ? 'Searching your ChatGPT chats…' : `Looking into ${fname(w.name)}…`, mode: 'live', hint: '' }); } }));
let thoughtBy = 'brain'; // who worked out the last thing you said, for the terminal: brain / backup step / old step
// The plan in a few words. Names of sessions, never what was said.
function planWords(p) {
  const n = (x) => x ? nameOf(x) : '?';
  if (p.action === 'chat' && p.reply) return 'answered you';
  if (p.action !== 'answer_pending' && !p.confident && p.question) return 'not sure, asked you a question';
  if (p.action === 'answer_pending') return `took it as your answer${p.answer?.kind ? ` (${p.answer.kind})` : ''}`;
  if (p.action === 'ask') return `ask → ${n(p.to)}`;
  if (p.action === 'forward') return `forward ${n(p.from)} → ${n(p.to)}`;
  if (p.action === 'huddle') return `group: ${p.members.map(n).join(', ')}`;
  if (p.action === 'new') return `new ${p.tool === 'codex' ? 'Codex' : 'Claude Code'} session${p.folder ? ` in ${p.folder.name}` : ''}`;
  if (p.action === 'start_goal') return `goal ${p.goal?.id || '?'}`;
  if (p.action === 'run') return `command, waits for your yes: ${p.hand ? p.hand.command.slice(0, 120) : '?'}`;
  if (p.action === 'handoff') return `hand ${n(p.from)} over to Claude Code`;
  if (p.action === 'close') return 'you are done: stop listening';
  if (p.action === 'none') return 'not meant for Huddle, ignored';
  return String(p.action);
}
// Start the brain's agent before you have said anything, so your first sentence does not wait for it to start: when
// Huddle starts, and again each time you begin to talk (after an error the old agent is gone). No Claude call is made.
// brain.log then has "started": how long a turn still waited for the agent (about 0 when this worked).
function warmBrain() { if (!brainOn() || process.env.HUDDLE_DEV || process.env.HUDDLE_SNAPSHOT || process.env.HUDDLE_SELFTEST) return; try { theBoss().warm?.(); } catch (e) { dbg('warm', e.message); } }
async function think(said, who, now, places) {
  thoughtBy = brainOn() ? 'brain' : 'old step';
  if (!brainOn()) return brain.understand(said, who, now, places);
  const t0 = Date.now();
  try {
    const p = await theBoss().understand(said, who, now, places);
    brainLog({ said, action: p.action, goal: p.goal?.id, hand: p.hand?.command, ran: p.ran?.length ? p.ran : undefined, to: p.to?.name, reply: p.reply || undefined, message: p.action === 'chat' ? undefined : p.message, confident: p.confident, card: decision?.from, started: p.started > 50 ? p.started : undefined, keyless: keyless || undefined, opened: p.opened, chats: p.chats?.length ? p.chats : undefined, ms: p.ms, first: p.first ?? undefined, sentence: p.sentence ?? undefined, waited: Date.now() - t0 - p.ms }); // first / sentence: when the reply's first words and first whole sentence were written
    return p;
  } catch (e) {
    brainLog({ said, failed: e.message, ms: Date.now() - t0 });
    if (!e.unavailable) throw e;
    thoughtBy = 'backup step';
    return brain.understand(said, who, now, places);
  }
}

let routing = 0; // bumps on cancel, so a late answer from Claude is dropped
async function act(said, ready = null) { // ready = the plan, when the streaming way already has it
  lap.mark('heard'); // timing only
  if (!said.trim()) { toBubble({ t: 'state', status: "Didn't catch that", mode: 'err', hint: 'Hold ⌥ and try again.' }); return hideBubble(2500); }
  if (call.active && CLOSE_RE.test(said)) { hear(`The user said "${said.trim()}" and Huddle stopped listening (hands-free is off until they hold the key again).`); pending = null; return endCall('you said so'); }
  if (/^\s*(cancel|never ?mind|forget it|stop)[\s.!]*$/i.test(said)) { hear(`The user said "${said.trim()}" and Huddle dropped what it was doing.`); if (decision) return putAside(); pending = null; toBubble({ t: 'state', status: 'Cancelled', mode: '', hint: '' }); return hideBubble(1500); }
  if (decision && /^\s*(later|not now)[\s.!]*$/i.test(said)) return putAside();
  const my = ++routing;
  thinking = true;
  let p = ready;
  if (p) { thinking = false; hear(`The user said "${said}". The streaming step took it as: ${p.action}${p.to ? ` to ${nameOf(p.to)}` : ''}.`); }
  else {
  toBubble({ t: 'state', status: 'Understanding…', mode: 'live', hint: '' });
  const who = whoList();
  const places = projects.list(sessions.list({ all: true })).slice(0, 40);
  try { p = await think(said, who, nowCtx(who), places); }
  catch (e) { if (my !== routing) return; dbg('brain failed:', e.message); if (thoughtBy !== 'brain') fail(thoughtBy, e.message); /* the brain's own failure is already on its line (brainLog) */ toBubble({ t: 'state', status: "Couldn't work that out", mode: 'err', hint: 'Try again in a moment.' }); if (settings.speak) say("Sorry, I couldn't work that out. Try again."); return hideBubble(4000); }
  finally { if (my === routing) thinking = false; }
  }
  if (my !== routing) return;
  dbg('plan', JSON.stringify({ said, action: p.action, goal: p.goal?.id, from: p.from?.name, to: p.to?.name, members: p.members.map(x => x.name), job: p.job && { doer: p.job.doer.name, task: p.job.task }, answer: p.answer?.kind, confident: p.confident, q: p.question }));
  tell(`${ready ? 'gemini' : thoughtBy}: ${planWords(p)}${p.opened?.length ? ` · read ${p.opened.join(', ')}` : ''}${p.ms ? ` · ${secs(p.ms)}` : ''}${p.started > 50 ? ` (${secs(p.started)} of it starting the brain)` : ''}`);
  if (p.action === 'close') { if (call.active) return endCall('you said so'); toBubble({ t: 'state', status: 'Closed', mode: '', hint: '' }); return hideBubble(1500); }
  if (p.action === 'none') { toBubble({ t: 'partial', text: '' }); if (!call.active) hideBubble(0); return; } // not said to Huddle (someone else in the room): nothing happens
  if (decision && p.action === 'cancel') return putAside();
  const asked = p.action === 'chat' && !!p.reply && p.confident; // a question for Huddle itself: the question you were on stays yours to answer
  if (decision && p.action !== 'answer_pending' && !asked) clearDecision(); // you said something else: do that first, it stays under NEEDS YOU
  const wasPlan = pending?.kind === 'plan' ? pending : null;
  if (p.action === 'answer_pending') return answerPending(p.answer || { kind: 'yes', text: said }, wasPlan);
  if (!p.confident && p.question) {
    pending = { kind: 'clarify', text: `Earlier the user said: "${said}". Huddle asked: "${p.question}".`, at: Date.now() };
    toBubble({ t: 'state', status: p.question, mode: 'err', hint: 'Hold ⌥ and answer', text: '' }); // Huddle's question only, not your old words
    if (settings.speak) say(p.question, { done: thenListen() });
    return hideBubble(30000);
  }
  pending = null;
  if (p.action === 'cancel') { toBubble({ t: 'state', status: 'Cancelled', mode: '', hint: '' }); return hideBubble(1500); }
  if (p.action === 'paste') { // exact text is pasted in the session itself: Huddle has no text box
    if (p.to) openSession(p.to.id).catch(e => fail('open', e.message));
    const line = p.to ? `Opened ${fname(nameOf(p.to))}. Paste it there.` : 'Say which session and I will open it for you to paste.';
    toBubble({ t: 'state', status: line, mode: '', hint: '' }); if (settings.speak) say(line); return hideBubble(4000);
  }
  if (p.action === 'more' && heard) {
    const rest = heard.say && heard.reply.includes(heard.say.slice(0, 30)) ? heard.reply.replace(heard.say, '') : heard.reply;
    showWork({ color: WHITE, status: 'Speaking', tag: speaker(heard), strength: 0.6 }); talking = true;
    return say(rest || heard.reply, { max: 4000, done: () => { talking = false; hideBubble(200); } });
  }
  // Huddle's own answer is SAID, not written: only the wave moves while it talks. It is written only when speech is off.
  if (p.action === 'chat' && p.reply) { // a question for Huddle, or small talk: Huddle answers itself
    const read = Math.max(6000, p.reply.length * 70); // long enough to read it when it is not spoken
    holdUntil = Date.now() + read;
    showWork({ color: WHITE, status: 'Huddle', tag: '', text: settings.speak ? '' : p.reply, hint: 'Hold ⌥ to reply', strength: 0.6, force: true });
    if (!settings.speak) return hideBubble(read);
    const listen = thenListen();
    talking = true; return say(p.reply, { done: () => { talking = false; if (!listen()) hideBubble(2500); } });
  }
  if (p.action === 'start_goal') { // the brain saved a plan (pipe/goals.js): you hear it and say yes before any session starts
    if (p.goal?.state === 'planned') return confirm(goalLine(p.goal), () => startGoal(p.goal.id));
    if (p.goal?.state === 'open') { toBubble({ t: 'state', status: 'Already started', mode: 'ok', hint: '' }); if (settings.speak) say('That one is already going.'); return hideBubble(3000); }
    toBubble({ t: 'state', status: "Couldn't find that plan", mode: 'err', hint: 'Say what you want done again.' }); if (settings.speak) say("I lost that plan. Tell me again what you want done."); return hideBubble(4000);
  }
  if (p.action === 'run') { // a command the brain wants run that does more than read (pipe/hand.js): you see it and say yes first
    if (p.hand) return confirm(p.hand.ask, () => runHand(p.hand), `${p.hand.ask}\n\n${p.hand.command}`);
    toBubble({ t: 'state', status: "Couldn't find that command", mode: 'err', hint: 'Say what you want done again.' }); if (settings.speak) say('I lost that. Tell me again what you want done.'); return hideBubble(4000);
  }
  if (p.action === 'handoff' && p.from && isChat(p.from)) return confirm(`Hand ${nameOf(p.from)} over to a new Claude Code, with everything done so far?`, () => handoff(p.from, p.message));
  if (p.action === 'forward' && p.from && p.to) return confirm(`Send ${nameOf(p.from)}'s latest answer to ${nameOf(p.to)}${p.note ? `, with "${p.note}"` : ''}?`, () => doForward(p.from, p.to, p.note));
  if (p.action === 'huddle' && p.members.length >= 2) {
    const job = p.job && p.members.some(x => x.id === p.job.doer.id) ? p.job : null;
    const target = { id: team.roomKey(p.members), name: team.roomName(p.members), room: p.members, job };
    return confirm(planLine(target, p.message), () => { sendTo(target, p.message); toBubble({ t: 'state', status: 'Started', mode: 'ok', hint: job ? `I'll ask you before ${fname(nameOf(job.doer))} changes anything.` : '' }); hideBubble(900); });
  }
  // Words Huddle wrote itself from your ChatGPT chats: you hear them and say yes before they go anywhere.
  if (p.action === 'ask' && p.to && p.chats?.length) {
    const from = p.chats.length === 1 ? `your ChatGPT chat ${p.chats[0]}` : `${p.chats.length} of your ChatGPT chats`;
    return confirm(`From ${from}, for ${nameOf(p.to)}: ${p.message}\n\nSend it?`, () => {
      if (isChat(p.to)) return typeIntoChat(p.to, p.message);
      sendTo(p.to, p.message); toBubble({ t: 'state', status: `Sent. ${fname(p.to.name)} is on it.`, mode: 'ok', hint: '' }); hideBubble(900);
    });
  }
  if (p.action === 'ask' && p.to) return isChat(p.to) ? typeIntoChat(p.to, p.message) : countdownSend(p.to, p.message, { delay: 0, errand: p.errand && said }); // one session, your own words: it goes at once. An instruction with an outcome is followed until it is true (tickErrands)
  if (p.action === 'new') { // a brand-new session: Codex or Claude Code, in the project you named (else your home folder)
    const tool = p.tool === 'codex' ? 'Codex' : 'Claude Code', where = p.folder ? ` in ${p.folder.name}` : '';
    return countdownSend(newSession(p.message, p.tool, p.folder), p.message, { going: `Starting ${tool}${where}…`, gone: `Started${where}. ${tool} is on it.`, errand: p.errand && said });
  }
  toBubble({ t: 'state', status: "Who's that for?", mode: 'err', hint: `Heard "${said}". Hold ⌥ and say a name.` }); hideBubble(3500);
}

// Huddle says the plan and waits for "yes" before anything moves between chats or starts.
function planLine(target, message) {
  const lc = (x) => x.charAt(0).toLowerCase() + x.slice(1);
  const who = target.room.map(nameOf), m = lc(String(message).replace(/[.!?]+$/, ''));
  const job = target.job ? ` Then ${nameOf(target.job.doer)} will ${lc(String(target.job.task).replace(/^(to\s+)/i, '').replace(/[.!?]+$/, ''))}, after you say yes.` : '';
  return `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]} will talk it through: ${m}.${job} Go?`;
}
// written: what is on screen, when that is more than what is said (a command: the question is said, the command itself is shown).
function confirm(line, run, written = line) {
  shown++;
  pending = { kind: 'plan', line: written.replace(/\s+/g, ' '), run, at: Date.now() };
  toBubble({ t: 'state', status: 'Is this right?', mode: 'send', hint: 'Hold ⌥: "yes", "no", or say it differently' });
  toBubble({ t: 'partial', text: written });
  if (settings.speak) say(line, { max: 600, done: thenListen() });
  hideBubble(45000);
}
// Your answer to whatever Huddle was waiting on (understood by Claude, not matched by words).
function answerPending(ans, plan) {
  if (decision) return answerDecision(ans);
  if (plan) {
    pending = null;
    if (ans.kind === 'yes') return plan.run();
    toBubble({ t: 'state', status: 'Okay, not started', mode: '', hint: '' }); return hideBubble(1500);
  }
  toBubble({ t: 'state', status: 'Nothing to answer', mode: 'err', hint: 'Say what you want done.' }); hideBubble(2500);
}

// Your yes to a command the brain proposed: Huddle runs it, says how it went, and tells the brain (which never ran it itself).
// A command that ended well is not yet "done": done means the outcome is true. So the brain is woken to look at the real
// state with a command that only reads (checkHand), and what you hear is what it saw. A command that failed is said as failed.
// A chain (several commands joined with ; or &&) ends with the code of its LAST part only, so a chain that did not end well
// may still have done most of its work: it is checked too, and you hear what is true now. It also gets more time.
const HAND_MS = 120000, checkMs = () => Number(process.env.HUDDLE_CHECK_MS) || 30000; // the check's limit can be set shorter by a test
const NOT_CHECKED = 'The command ended well, but I could not check the result.';
let handBusy = false; // one command at a time, its check included
async function runHand(h) {
  if (handBusy) { toBubble({ t: 'state', status: 'Still on the last one', mode: 'err', hint: 'Ask again when it is done.' }); return hideBubble(3000); }
  handBusy = true; shown++;
  try {
    toBubble({ t: 'partial', text: h.command });
    toBubble({ t: 'state', status: 'Doing it…', mode: 'live', hint: '' });
    tell(`hand: running ${h.command.slice(0, 160)}   (in ${h.dir})`);
    const parts = hand.split(h.command).parts.length, chain = parts > 1;
    const limit = (Number(process.env.HUDDLE_HAND_MS) || HAND_MS) * Math.min(Math.max(parts, 1), 5); // 2 minutes, and as much again for each further part of a chain, 10 at most
    const r = await hand.run(h.command, { cwd: h.dir, timeout: limit });
    const good = r.code === 0 && !r.timedOut, lines = r.out.split('\n').map(l => l.trim()).filter(Boolean);
    const why = r.timedOut ? `it was still going after ${limit >= 60000 ? `${Math.round(limit / 60000)} minutes` : `${Math.round(limit / 1000)} seconds`}, so I stopped it` : (lines.find(l => /error|fail|denied|not |cannot|can't|unable|refus|conflict/i.test(l)) || lines[0] || `it ended with code ${r.code}`).slice(0, 160);
    const went = (n) => `The user said yes to "${h.ask}". Huddle ran \`${h.command}\` in ${h.dir}: ${good ? 'it ended well' : r.timedOut ? 'stopped, it took too long' : `it FAILED (exit ${r.code})`}. It printed: ${r.out.slice(-n) || '(nothing)'}`;
    dbg('hand', JSON.stringify({ command: h.command, dir: h.dir, code: r.code, timedOut: r.timedOut, ms: r.ms, out: r.out.slice(-600) }));
    toBubble({ t: 'partial', text: '' });
    // A chain's own lines to the brain: the whole command and the end of what it printed do not fit in one.
    const chained = [`The user said yes to "${h.ask}". Huddle ran a chain of ${parts} commands in ${h.dir}: ${good ? 'its last part ended well' : r.timedOut ? 'it was stopped, it took too long' : `its last part FAILED (exit ${r.code})`}. That says nothing about the parts before it.`,
      `The chain: ${h.command.slice(0, 860)}`, `It printed (the end of it): ${r.out.slice(-860) || '(nothing)'}`];
    if (!good && chain) { // parts of it may have worked: you hear what is true now, not only that it failed
      tell(`hand: the chain did not end well (${r.timedOut ? 'stopped' : `exit ${r.code}`}) · ${secs(r.ms)}, checking what is true now`);
      toBubble({ t: 'state', status: 'Checking…', mode: 'live', hint: why });
      const saw = await checkHand(chained, 'Nobody has told the user how it went. The chain did not end well, but parts of it may have worked. Check with a command that only reads what is true now, then say in one or two short sentences what worked and what did not.');
      if (saw) {
        tell(`hand: checked · ${saw.slice(0, 160)}`);
        shown++;
        toBubble({ t: 'state', status: 'Checked', mode: 'ok', hint: saw.slice(0, 200) });
        if (settings.speak) say(saw, { done: thenListen() });
        return hideBubble(settings.speak ? 4000 : Math.max(6000, saw.length * 70));
      }
    }
    if (!good) {
      hear(went(1200)); fail('hand', why);
      toBubble({ t: 'state', status: "That didn't work", mode: 'err', hint: why });
      if (settings.speak) say(`That didn't work: ${why}.`, { done: thenListen() });
      return hideBubble(7000);
    }
    tell(`hand: ended well · ${secs(r.ms)}, checking the result`);
    toBubble({ t: 'state', status: 'Checking…', mode: 'live', hint: (lines[lines.length - 1] || '').slice(0, 160) });
    const saw = await checkHand(chain ? chained : [went(400)]);
    // Not checked (no brain, it failed, it was too slow, it read nothing): the brain still hears what ran, and that you were not told "done".
    if (!saw) hear(`${went(1200)} Huddle could not check the result and told the user so; it did not say it was done.`);
    const line = saw || NOT_CHECKED;
    tell(`hand: ${saw ? 'checked' : 'NOT checked'} · ${line.slice(0, 160)}`);
    shown++;
    toBubble({ t: 'state', status: saw ? 'Checked' : 'Not checked', mode: saw ? 'ok' : 'err', hint: line.slice(0, 200) });
    if (settings.speak) say(line, { done: thenListen() });
    hideBubble(settings.speak ? 4000 : Math.max(6000, line.length * 70));
  } finally { handBusy = false; }
}
// The check after a command that ended well (or a chain that did not: parts of it may have worked): the brain is woken with what ran, reads the real state, and returns the one
// sentence you hear. → that sentence, or null when there is none (no brain, an error, more than 30 s).
// Only its words are used, and only when it ran a read for them. Any move it returns instead is dropped here, so nothing
// that needs a yes runs from a check.
async function checkHand(what, then = 'Nobody has told the user it is done. Check with a command that only reads whether the outcome is true, then say what you saw in one short sentence.') {
  const t0 = Date.now(), ms = checkMs(); let timer = null;
  try {
    if (!brainOn()) throw new Error('the old step is in use');
    const who = whoList(), places = projects.list(sessions.list({ all: true })).slice(0, 40);
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the check took too long')), ms); }); // each read gives the brain more time (pipe/chief.js); this is the limit for the whole check
    const p = await Promise.race([theBoss().happened([...what, then], who, {}, places, { timeout: ms }), late]);
    const reply = p.action === 'chat' && p.ran?.length ? String(p.reply || '').trim() : ''; // words it wrote without running a read are not a check
    brainLog({ woke: 'hand', action: p.action, reply: reply || undefined, ran: p.ran?.length ? p.ran : undefined, opened: p.opened, ms: p.ms });
    return reply || null;
  } catch (e) {
    brainLog({ woke: 'hand', failed: e.message, ms: Date.now() - t0 });
    return null;
  } finally { clearTimeout(timer); }
}

// Hand a ChatGPT chat / Dot over to Claude Code: read the whole chat, write it to a file, and open Claude Code in Terminal on it.
// Visible on purpose: it can ask before using the browser or your files, and you can watch it work.
async function handoff(from, goal) {
  const name = nameOf(from);
  showWork({ color: SESSION_COLORS[0], status: `Reading ${name}…`, tag: `${name} → Claude Code`, strength: 0.45, force: true });
  try {
    const chat = (await findChat(from.id)) || from;
    const t = await elsewhere.transcript(chat); // read the chat first, so the report Q&A isn't in it twice
    showWork({ color: SESSION_COLORS[0], status: `Asking ${name} what it filled in…`, tag: `${name} → Claude Code`, strength: 0.45, force: true });
    let report = '';
    try { report = await elsewhere.ask(chat, elsewhere.HANDOFF_ASK, { timeout: 3 * 60000 }); }
    catch (e) { fail('handoff report', e.message); report = `(${name} didn't send a report: ${e.message} Work from the chat below, and check the site before trusting anything is saved.)`; }
    const file = writeHandoff({ name, goal, t, report });
    openInTerminal(`cd ~/Huddle/handoffs && claude --name ${JSON.stringify('handoff from ' + name)} ${JSON.stringify(`Read ${file} and take over this job. Start with your plan in one short paragraph.`)}`);
    toBubble({ t: 'state', status: 'Claude Code has it', mode: 'ok', hint: 'Opened in Terminal with the whole chat.' }); hideBubble(3000);
    if (settings.speak) say(`Done. Claude Code has the whole ${name} chat and is taking over.`);
  } catch (e) {
    toBubble({ t: 'state', status: `Couldn't read ${name}`, mode: 'err', hint: elsewhere.plain(e) }); hideBubble(6000);
  }
}
function openInTerminal(cmd) {
  const q = (x) => x.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  require('node:child_process').execFile('osascript', ['-e', `tell application "Terminal"\n activate\n do script "${q(cmd)}"\nend tell`]);
}
function writeHandoff({ name, goal, t, report = '' }) {
  const dir = path.join(os.homedir(), 'Huddle', 'handoffs'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${name.replace(/\W+/g, '-').toLowerCase()}.md`);
  fs.writeFileSync(file, `# Handoff from ${t.bot} (${name})

The user was doing this with ${t.bot}, a ChatGPT agent, and it got stuck. Take over and finish it.

## Goal
${goal}

## Rules
- ${t.bot} may have worked in its own browser, so nothing it filled in is in the user's browser. Use the report's field values to refill (don't ask the user for anything already listed there), and check on the site what's actually saved first.
- Files ${t.bot} made (e.g. a converted passport image) exist only on its side: remake them from the user's original file.
- If a sign-in or code is needed, ask the user.
- Ask the user before submitting anything final, paying, or uploading a file. To upload, ask which file on the Mac (e.g. ~/Downloads) and confirm it with them first.
- Keep updates short and plain.

## ${t.bot}'s own handoff report (what it filled in, saved or not)
${report || '(none)'}

## Links from the chat
${t.links.map(l => '- ' + l).join('\n') || '- (none)'}

## The chat so far (oldest first)
Source: ${t.url}

${t.text}
`);
  return file;
}
function countdownSend(target, message, { going = `Sending to ${fname(target.name)}…`, gone = `Sent. ${fname(target.name)} is on it.`, delay = 1600, errand = '' } = {}) {
  const go = () => { const m = sendTo(target, message); if (errand && m?.id) mailbox.update(m.id, { errand: errands.start(errand) }); }; // the record remembers your words: its answer is checked, not just read out
  const DELAY = delay;
  if (!call.active) toBubble({ t: 'target', name: target.name });
  const answers = !!(target.id && canAnswer(sessions.waiting().get(target.id))); // it goes as the answer to its question: answerSession says "sent" once it really has
  const done = (ms) => { if (!answers) sentLine(fname(target.name), () => { toBubble({ t: 'state', status: gone, mode: 'ok', hint: '' }); hideBubble(ms); }); };
  if (!DELAY) { go(); return done(1500); }
  toBubble({ t: 'state', status: going, mode: 'send', countdown: DELAY, hint: '' });
  pendingSend = setTimeout(() => {
    pendingSend = null;
    go();
    done(700);
  }, DELAY);
}
function typeIntoChat(chat, text) {
  if (chat.fresh) { // "ask ChatGPT …" with no chat open: a new chat, run like huddle_chatgpt; its answer comes back as a card
    const rec = mailbox.create({ from: ME, to: { id: 'chat:new-' + Date.now().toString(36), name: 'ChatGPT', cwd: os.homedir(), url: null, site: 'chatgpt' }, text });
    mailbox.update(rec.id, { chatgpt: { link: null } });
    toBubble({ t: 'state', status: 'Asking a new ChatGPT chat…', mode: 'ok', hint: '' }); return hideBubble(1500);
  }
  const t = nameOf(chat);
  toBubble({ t: 'target', name: t });
  toBubble({ t: 'state', status: `Typing into ${t}…`, mode: 'send', countdown: 1600, hint: '' });
  pendingSend = setTimeout(async () => {
    pendingSend = null;
    try { await elsewhere.send(chat, text); toBubble({ t: 'state', status: `Sent to ${t}.`, mode: 'ok', hint: '' }); hideBubble(1500); }
    catch (e) { clipboard.writeText(text); toBubble({ t: 'state', status: "Couldn't send it", mode: 'err', hint: elsewhere.plain(e) + " It's copied." }); hideBubble(7000); }
  }, 1600);
}
function doForward(from, to, note) {
  const f = fname(nameOf(from)), t = fname(nameOf(to));
  showWork({ color: SESSION_COLORS[0], status: `Sending ${f}'s answer`, tag: `${f} → ${t}`, strength: 0.45 });
  forward({ from, to, note }).then(() => { toBubble({ t: 'state', status: `Sent to ${t}.`, mode: 'ok', hint: '' }); hideBubble(1500); })
    .catch(e => { toBubble({ t: 'state', status: "Couldn't send it", mode: 'err', hint: e.message }); hideBubble(7000); });
}

// ---- Huddle's voice plays as it arrives (a window that is never shown does the playing) ----
// Off: "streamVoice": "off" in ~/Huddle/menubar.json; then the whole answer is fetched first, as before.
let soundWin = null;
function startSpeaker() {
  voice.onNoVoice(() => { trace('nothing said', { why: 'no voice: ' + (live.key() ? 'Gemini did not answer' : cloud.state().why) }); showNoVoice(); });
  cloud.onChange(() => { if (win?.isVisible()) win.webContents.send('voice'); });
  if (!live.key()) cloud.fill(); // Huddle's own voice: have a pass ready for the first press
  voice.onFirst((o) => { trace('speech started', o); lap.audio(o.how); }); // how long from "say this" to the first sound, and which way it was played
  if (settings.streamVoice === 'off') return;
  soundWin = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, focusable: false, webPreferences: { preload: path.join(__dirname, 'speaker-preload.js'), contextIsolation: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  soundWin.loadFile('speaker.html');
  if (!process.env.HUDDLE_DEV) ear = require('./ears')(soundWin); // a test never opens the real mic: it gives a made-up one (earIs)
  const ends = new Map(), to = (ev) => { if (soundWin && !soundWin.isDestroyed()) soundWin.webContents.send('sound', ev); };
  const finish = (id) => { const f = ends.get(id); ends.delete(id); f && f(); };
  ipcMain.on('spoken', (_e, id) => finish(id));
  ipcMain.on('played', (e, o) => { if (soundWin && !soundWin.isDestroyed() && e.sender === soundWin.webContents) lap.played(o); }); // when the first piece of a line was set to sound
  soundWin.webContents.once('did-finish-load', () => voice.usePlayer({
    start: (id) => to({ t: 'start', id, rate: voice.RATE }),
    chunk: (id, data) => to({ t: 'chunk', id, rate: voice.RATE, data }),
    end: (id, done) => { ends.set(id, done); to({ t: 'end', id }); },
    stop: () => { to({ t: 'stop' }); for (const id of [...ends.keys()]) finish(id); }, // cut off: it "ends" at once, as a stopped file does
  }));
  soundWin.webContents.on('render-process-gone', () => { voice.usePlayer(null); soundWin = null; ear = null; if (mic) { mic = null; micLost('the speaker window stopped'); } }); // back to the whole-file way
}

// ---- hold Option alone to talk, let go to send (HuddleKeys.app watches the key) ----
// Run from source, the two helper apps are built on this Mac and are not in the repo, so a fresh copy has neither.
// A missing one is built here, once (its own build.sh, well under a minute). The packaged app carries both.
const building = new Map(); // folder → the build under way
function buildHelper(dir, appPath) {
  if (paths.packaged) return Promise.reject(new Error('it is missing from Huddle.app'));
  if (!building.has(dir)) building.set(dir, new Promise((ok, no) => execFile('sh', [path.join(__dirname, dir, 'build.sh')], { timeout: 300000 }, (e, _out, err) => {
    building.delete(dir);
    if (e || !fs.existsSync(appPath)) return no(new Error(String(err || e?.message || 'nothing was built').trim().split('\n').pop().slice(0, 200)));
    tell(`built ${path.basename(appPath)}`); ok();
  })));
  return building.get(dir);
}
const keys = { started: false, access: null, runs: 0, tick: null }; // access = what HuddleKeys said when it started (true / false); null = not heard yet
function watchOption() { // may be called again (onboarding's "Check again"): a new watcher replaces the old one's file
  const KEYS = paths.keysApp;
  if (!fs.existsSync(KEYS) && process.env.HUDDLE_DEV) return dbg(`HuddleKeys not found at ${KEYS}: run menubar/keys/build.sh`); // a test run starts no key watcher it did not already have
  if (!fs.existsSync(KEYS)) { // a fresh copy of the repo: build it here, then start. It used to print one line in the terminal and ⌥ did nothing.
    trace('key helper missing', { building: !paths.packaged });
    return void buildHelper('keys', KEYS).then(watchOption).catch((e) => {
      trace('key helper not built', { msg: e.message });
      
      new Notification({ title: 'Hold ⌥ to talk is not working', body: 'Huddle could not build its key helper. In Terminal, run: sh menubar/keys/build.sh  Then restart Huddle.' }).show();
    });
  }
  const out = path.join(os.tmpdir(), `huddle-keys-${process.pid}${keys.runs++ ? '-' + keys.runs : ''}.jsonl`);
  fs.writeFileSync(out, '');
  spawn('open', ['-n', '-g', KEYS, '--args', '--out', out, '--parent', String(process.pid)], { stdio: 'ignore' });
  let pos = 0, warned = false;
  clearInterval(keys.tick); keys.started = true; keys.access = null;
  keys.tick = setInterval(() => {
    let buf; try { buf = fs.readFileSync(out, 'utf8'); } catch { return; }
    const chunk = buf.slice(pos), nl = chunk.lastIndexOf('\n');
    if (nl < 0) return;
    pos += nl + 1;
    for (const line of chunk.slice(0, nl).split('\n')) {
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.t === 'ready' && 'access' in ev) keys.access = !!ev.access;
      if (ev.t === 'error' && ev.msg === 'permission') keys.access = false;
      if (['down', 'up', 'cancel', 'ready', 'error'].includes(ev.t)) trace('key ' + ev.t, ev.t === 'ready' || ev.t === 'error' ? { access: ev.access, msg: ev.msg } : {});
      if (ev.t === 'down') warmBrain();
      if (ev.t === 'down') { optDown = true; if (call.active && mic) { if (speakingNow) { voice.stopSaying(); talking = false; } continue; } /* hands-free: you are already heard (⌥ stops Huddle talking; letting go sends at once) */ try { startVoice({ hold: true }); } catch (e) { trace('mic crashed', { msg: String(e.stack || e).slice(0, 600) }); throw e; } }
      if (ev.t === 'up') keyUpAt = Date.now();
      if (ev.t === 'up' || ev.t === 'cancel') { optDown = false; if (onOptUp) { const f = onOptUp; onOptUp = null; if (ev.t === 'up') f(); continue; } }
      if (ev.t === 'up' && listening) { const l = listening; toBubble({ t: 'state', status: 'Finishing…', mode: 'live', hint: '' }); setTimeout(() => listening === l && l.stop(), liveOn() ? 350 : 700); } // grace: catch the last words
      if (ev.t === 'cancel') cancelVoice('⌘/⌃/⇧ pressed while holding ⌥');
      if (ev.t === 'error' && !warned && !onboard?.isOpen()) { // onboarding's voice screen says it itself
        warned = true;
        new Notification({ title: 'Turn on hold-Option-to-talk', body: 'System Settings → Privacy & Security → Input Monitoring → turn on Huddle Keys, then restart Huddle.' }).show();
      }
    }
  }, 30);
  app.on('will-quit', () => fs.rmSync(out, { force: true }));
}

function cancelVoice(why = 'bubble clicked') {
  trace('cancel', { why, ...micState() });
  routing++; pending = null; thinking = false; lap.drop();
  if (talking) { voice.stopSaying(); talking = false; } // cancel while Huddle talks: it stops talking (it kept on before)
  if (listening) { const l = listening; listening = null; l.stop(); }
  if (pendingSend) { clearTimeout(pendingSend); pendingSend = null; }
  toBubble({ t: 'state', status: 'Cancelled', mode: '', hint: why, why }); // the reason shows in the bubble and in the log
  hideBubble(1500);
}

// ---- dropdown IPC ----
// What a session did last, cut to one line for the list. `result:` is how background sessions sum up; else its opening words.
const turnRow = (s) => s.turn && { ...s.turn, text: s.turn.text && (s.summary || /^\s*result:\s*(.+)$/im.exec(s.turn.text)?.[1] || s.turn.text.replace(/^\**Title:.*\n+/i, '').replace(/^\s*#+ .*\n+(?=\S)/, '').replace(/^\**Say:?\**:?\s*/i, '')).slice(0, 400) };
// A Codex or Grok question you answered from here: its own file says "waiting" until it starts its next turn. Until then
// its row says working, unless the send failed (then it needs you again).
function told(s) {
  if (s.state !== 'waiting' || !s.source || s.source === 'claude') return s;
  const w = sessions.waiting().get(s.id);
  if (!canTell(w) || !answered.has(waitKey(s.id, w))) return s;
  if (mailbox.all().find(m => m.to.id === s.id)?.status === 'failed') { answered.delete(waitKey(s.id, w)); return s; }
  return { ...s, state: 'working', needs: null };
}
// The whole of it, for the detail view. Opening it clears its dot.
ipcMain.handle('turn', (_e, id, last) => {
  let s = sessions.list({ all: true }).find(x => x.id === id); if (!s?.turn) return null;
  s = told(s);
  let tl = null; try { tl = sessions.timeline(id, { last: Math.min(Math.max(Math.floor(Number(last)) || 6, 6), 600) }); } catch {} // its own conversation: the newest messages, with times
  if (s.turn.text && s.turn.at > (settings.seenTurns[id] || 0)) {
    settings.seenTurns = Object.fromEntries(Object.entries({ ...settings.seenTurns, [id]: s.turn.at }).filter(([, at]) => Date.now() - at < 2 * 86400000)); saveSettings();
  }
  return { ...s.turn, ask: s.topic || '', state: s.state, needs: s.needs, items: tl ? tl.items : null, earlier: tl ? tl.earlier : 0 };
});
// A link in an answer: opened in your browser. Web addresses only.
ipcMain.handle('open-link', (_e, url) => { if (/^https?:\/\//i.test(String(url || ''))) shell.openExternal(String(url)); });
ipcMain.handle('team', () => {
  const list = sessions.list().map(told);
  return [...list.filter(s => s.open), ...list.filter(s => !s.open).slice(0, 30)]
    .map(s => ({ id: s.id, name: s.name, source: { grok: 'Grok', codex: 'Codex' }[s.source] || 'Claude', topic: (s.topic || '').replace(/\s+/g, ' ').slice(0, 90), state: s.state, needs: s.needs, open: s.open, lastActive: s.lastActive, headless: s.headless, turn: turnRow(s), fresh: !!s.turn?.text && s.turn.at > Math.max(settings.seenBase, settings.seenTurns[s.id] || 0) }));
});
ipcMain.handle('activity', () => mailbox.all().filter(m => !m.team).slice(0, 80));
ipcMain.handle('elsewhere', () => settings.chats === 'off' ? [] : elsewhere.list().catch(() => []));
ipcMain.handle('seen', (_e, id) => { mailbox.update(id, { seen: true }); announce(); });
ipcMain.handle('voice', () => { if (!live.key() && cloud.state().why) cloud.fill(); return voiceState(); }); // opening the list checks again: you may just have paid
// "Use the key I copied": the key is read from the clipboard, checked with Google and saved in the Keychain. Never shown or logged.
ipcMain.handle('voice-key', async () => { const r = await geminiKey.use(clipboard.readText()); if (r.ok) { live.forget(); clipboard.clear(); } return r; });
ipcMain.handle('voice-get-key', () => shell.openExternal(geminiKey.WHERE));
ipcMain.handle('voice-upgrade', async () => { try { shell.openExternal(await cloud.checkout()); return { ok: true }; } catch (e) { return { ok: false, why: e.message }; } });
ipcMain.handle('hide', () => win.hide());
ipcMain.handle('reset-position', () => { delete settings.panel; delete settings.bubble; saveSettings(); if (bubble && !bubble.isDestroyed()) placeBubble(); const p = under(W, H); win.setBounds({ x: p.x, y: p.y, width: W, height: H }, true); });
ipcMain.handle('voice-cancel', () => { if (call.active) { call.held = null; endCall('you clicked the wave'); } cancelVoice(); });
// Click the wave while Huddle is working/speaking = expand to the full dropdown; minimize (or click away) = back to the wave.
let folded = false; // the bubble was swapped for the menu; minimizing brings the same screen back
ipcMain.handle('bubble-expand', () => { shown++; folded = true; bubble.hide(); showDropdown(working || null); });
function restoreWave() {
  if (listening || !bubble || bubble.isDestroyed()) return;
  if (folded) { folded = false; shown++; bubble.showInactive(); if (!(working || talking || pending || pendingSend)) hideBubble(4000); return; }
  if (lastWork && (working || talking) && !pendingSend) showWork({ ...lastWork, force: true });
}
// Opening a row makes it who you talk to: hold ⌥ and your words go to it. If it is waiting on you, they are its answer.
// → what it needs from you, for the row's view: { kind, title, choices } or null.
ipcMain.handle('focus', (_e, { id, name, reply, room }) => {
  last = { id, name, at: Date.now(), reply, room }; openRow = { id, name };
  const d = decisions().find(x => x.id === id || (x.key.startsWith('m:') && mailbox.get(x.id)?.to.id === id));
  focused = d ? d.key : null;
  if (!d) return null;
  if (d.key !== decision?.key && !listening && !thinking) { if (decision) { hush(); clearDecision(); } decision = { ...d, at: Date.now() }; }
  return { kind: d.kind, title: d.title, choices: d.choices.map(c => c.label) };
});
ipcMain.handle('unfocus', () => { focused = null; openRow = null; if (decision) decision.at = Date.now(); });
// Open a session: asleep = resume it in a new Terminal window; open = just bring Terminal forward (never split a live session).
ipcMain.handle('open-session', (_e, id) => openSession(id));
async function openSession(id) {
  if (String(id).startsWith('chat:')) { const c = await findChat(id); const m = mailbox.all().find(x => x.to.id === id); shell.openExternal(c?.url || m?.chatgpt?.link || m?.to.url || 'https://chatgpt.com'); return win.hide(); }
  const s = sessions.list().find(x => x.id === id);
  if (!s) throw new Error('That session is gone.');
  win.hide();
  if (s.jobId) return openInTerminal(`claude attach ${s.jobId}`); // a background session has no window of its own
  if (s.open) return execFile('open', ['-a', appOf(s.pid) || 'Terminal']);
  const q = (t) => t.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const script = `tell application "Terminal"\n activate\n do script "cd " & quoted form of "${q(s.cwd)}" & " && ${s.source === 'codex' ? `${q(require('../pipe/codex').bin())} resume` : `${s.source === 'grok' ? 'grok' : 'claude'} --resume`} ${s.id}"\nend tell`; // Codex: `codex resume <id>`
  execFile('osascript', ['-e', script]);
}
// Which app a process runs in (Ghostty, Terminal, VS Code …): walk up its parents to the first .app.
function appOf(pid) {
  try {
    for (let i = 0; i < 12 && pid > 1; i++) {
      const [, up, cmd] = /^\s*(\d+)\s+(.*)$/.exec(execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8' }).trim());
      const a = /^(.*?\.app)\/Contents\//.exec(cmd); if (a) return a[1];
      pid = Number(up);
    }
  } catch {}
  return null;
}

// ---- first-run setup (the packaged app only): connect Claude Code and Grok to the bundled pipe; say so when it can't ----
let setupSay = null, setupTold = null;
async function runSetup() {
  if (!paths.packaged || process.env.HUDDLE_NO_SETUP) return null;
  const r = await setup.setup().catch(e => ({ claude: { state: 'failed' }, say: `Huddle setup failed: ${e.message}` }));
  setupSay = r.say || null;
  const note = setupSay || (r.claude.state === 'registered' ? r.claude.say : null); // quiet when nothing changed
  if (note && note !== setupTold) { setupTold = note; const n = new Notification({ title: setupSay ? 'Huddle needs one thing' : 'Huddle is ready', body: note }); n.on('click', () => showDropdown()); n.show(); }
  if (win && !win.isDestroyed()) win.webContents.send('link', setupSay);
  return setupSay;
}
ipcMain.handle('link', () => setupSay);
ipcMain.handle('link-retry', () => runSetup());

// One Huddle at a time: a second copy would start a second key watcher on the same mailbox.
if (paths.packaged && !process.env.HUDDLE_SELFTEST && !app.requestSingleInstanceLock()) app.exit(0);

app.whenReady().then(() => {
  if (process.env.HUDDLE_SELFTEST) return require('./selftest')(app); // release check: no tray, keys, mic or windows (see selftest.js)
  saveSettings();
  tell(`Huddle started${DEBUG ? '' : ' · one line per event; HUDDLE_DEBUG=1 npm start prints everything'}`);
  if (app.dock) app.dock.hide();
  tray = new Tray(trayImage());
  tray.setToolTip('Huddle · Hold ⌥ to talk');
  const common = { show: false, frame: false, resizable: false, movable: false, skipTaskbar: true, transparent: true, hasShadow: false, alwaysOnTop: true, fullscreenable: false };
  win = new BrowserWindow({ ...common, movable: true, resizable: true, minWidth: 320, minHeight: 380, maxWidth: 720, width: W, height: H, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  win.loadFile('index.html');
  win.on('moved', rememberBounds); win.on('resized', rememberBounds);
  win.on('blur',() => { if (!win.webContents.isDevToolsOpened()) { if (win.isVisible()) blurHid = Date.now(); win.hide(); } });
  win.on('hide', () => { focused = null; openRow = null; if (decision) decision.at = Date.now(); setTimeout(restoreWave, 0); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  bubble = new BrowserWindow({ ...common, width: BW, height: BH, focusable: false, webPreferences: { preload: path.join(__dirname, 'bubble-preload.js'), contextIsolation: true } });
  startSpeaker();
  setTimeout(warmBrain, 2000); // a moment after the windows are up, so starting Huddle itself is not slowed
  bubble.loadFile('bubble.html');
  bubble.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (process.env.HUDDLE_SNAPSHOT) { // dev only: render the dropdown (or bubble) to a PNG and quit
    const target = process.env.HUDDLE_SNAPSHOT_BUBBLE ? bubble : win;
    target.webContents.once('did-finish-load', () => setTimeout(async () => {
      if (target === bubble) { toBubble({ t: 'state', status: 'Listening…', mode: 'live' }); toBubble({ t: 'partial', text: process.env.HUDDLE_SNAPSHOT_TEXT || 'ask farza how the wake-up test went' }); toBubble({ t: 'target', name: 'farza multi-model chat interface' }); for (let i = 0; i < 32; i++) toBubble({ t: 'level', v: Math.abs(Math.sin(i / 2.5)) * 0.9 }); await new Promise(r => setTimeout(r, 300)); }
      if (process.env.HUDDLE_SNAPSHOT_JS) { await target.webContents.executeJavaScript(process.env.HUDDLE_SNAPSHOT_JS); await new Promise(r => setTimeout(r, 500)); }
      if (process.env.HUDDLE_SNAPSHOT_DETAIL) { await target.webContents.executeJavaScript("document.querySelector('.act')?.click()"); await new Promise(r => setTimeout(r, 500)); }
      fs.writeFileSync(process.env.HUDDLE_SNAPSHOT, (await target.webContents.capturePage()).toPNG());
      app.quit();
    }, 1500));
    target.showInactive();
  }
  tray.on('mouse-down', () => { pressedOpen = win.isVisible() || justHid(); }); // was the list up when the press began?
  tray.on('click', toggle);
  // Right-click: the two settings. Everything else is said, not clicked.
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate([
    { label: 'Read answers aloud', type: 'checkbox', checked: !!settings.speak, click: (i) => { settings.speak = i.checked; saveSettings(); if (!i.checked) { voice.stopSaying(); talking = false; } } },
    { label: 'Keep listening after I speak (hands-free)', type: 'checkbox', checked: handsFreeOn(), click: (i) => { settings.handsFree = i.checked ? 'on' : 'off'; saveSettings(); if (!i.checked) endCall('switched off'); } },
    { type: 'separator' }, { label: 'Quit Huddle', click: () => app.quit() }])));
  if (!process.env.HUDDLE_SNAPSHOT && !process.env.HUDDLE_DEV && !fs.existsSync(paths.listenApp)) buildHelper('listen', paths.listenApp).catch(e => fail('mic helper', `${e.message} → run: sh menubar/listen/build.sh`)); // the mic helper, same story
  if (!process.env.HUDDLE_SNAPSHOT && settings.optionKey !== 'off') watchOption();
  if (!process.env.HUDDLE_SNAPSHOT) runSetup();
  announce();
  refreshChats(); setInterval(refreshChats, 15000);
  // The map (pipe/map.js): what each session is about, kept fresh in the background. One short Claude call at a time, only when something moved.
  // It waits its turn while you talk or the brain is working something out. The brain never waits for it: what you say goes first.
  const refreshMap = () => { if (mapJob || listening || thinking || boss?.busy()) return; mapJob = map.refresh().then(n => n && dbg('map', JSON.stringify({ about: n }))).catch(e => fail('map', e.message)).finally(() => { mapJob = null; }); };
  setTimeout(refreshMap, 20000); setInterval(refreshMap, 3 * 60000);
  chatgpt.sweep();
  onboard = onboarding.attach({ settings, saveSettings, sessions, mailbox, elsewhere, brain, team, rank, keys, watchOption, refreshChats, showDropdown, sendTo, forward, askChat, whoList, startNew: (message) => sendTo({ ...NEW, name: titleFrom(message) }, message) });
  if (process.env.HUDDLE_ONBOARD === '1' || (!settings.onboarded && !process.env.HUDDLE_DEV && !process.env.HUDDLE_SNAPSHOT)) onboard.show(); // first launch, or the owner replaying it
  if (process.env.HUDDLE_DEV) require(path.resolve(process.env.HUDDLE_DEV))({ act, talk: startVoice, voice, bubble, win, mailbox, clipboard, decision: () => decision, showDropdown, brainIs: (b) => { boss = b; }, earIs: (e) => { ear = e; }, live, goals, call, settings, optIs: (down) => { optDown = down; } }); // dev only: drive the app from a script (menubar/paste-test.js, decide-test.js)
  // A Claude.ai / Dot answer Huddle was waiting on when it quit can't be picked up again: don't leave it "Working" forever.
  for (const m of mailbox.all()) if (m.chatJob && m.status === 'waking') mailbox.update(m.id, { status: 'failed', error: `Huddle restarted while ${m.to.name} was answering. Check the chat.` });
  // The heartbeat. On quit the windows are destroyed a moment before the app goes: a tick in that gap must not touch them.
  const beat = setInterval(() => { if (win.isDestroyed()) return; announce(); tickDecide(); tickAfter(); tickWork(); tickGoals(); tickErrands(); runChatGPT(); if (win.isVisible()) win.webContents.send('tick'); }, 1500);
  app.on('will-quit', () => clearInterval(beat));
});
// A Claude Code session asked ChatGPT (huddle_chatgpt): run it here, where Huddle has the Automation grant for Comet.
const chatgpt = require('../pipe/chatgpt');
const chatgptRunning = new Set();
function runChatGPT() {
  for (const m of mailbox.all()) {
    if (!m.chatgpt || m.status !== 'queued' || chatgptRunning.has(m.id)) continue;
    chatgptRunning.add(m.id);
    chatgpt.run(m.id).catch(e => mailbox.update(m.id, { status: 'failed', error: e.message })).finally(() => { chatgptRunning.delete(m.id); refreshChats(); });
  }
}
app.on('will-quit', () => { voice.stopSaying(); require('../pipe/history').close().catch(() => {}); /* the hidden ChatGPT tab, if one is open */ });
app.on('window-all-closed', (e) => e.preventDefault());

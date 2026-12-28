const $ = (id) => document.getElementById(id);
const api = window.huddle;
let team = [], showAll = false, showDone = false, openAct = null;

// Marks are drawn in marks.js, one per source name; a row never draws its own.
const { tile, sourceOf, label: sourceLabel, huddle: huddleMark } = window.marks;
const isChat = (x) => x && String(x.id || '').startsWith('chat:');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// An error from the main process arrives wrapped ("Error invoking remote method 'x': Error: …"); show only the plain reason.
const why = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '');
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };

async function renderTeam() { team = await api.team(); renderList(); }

let chats = [];
async function renderElsewhere() { chats = await api.elsewhere(); setup = await api.setup().catch(() => null); voice = await api.voice().catch(() => null); link = await api.link().catch(() => null); renderList(); }
// The voice line. With your own key there is nothing to show. With Huddle's own voice: how much of the month is used.
// Used up or out of reach: it moves to the top and opens, with what you can do.
let voice = null, voiceOpen = false, voiceNote = '';
const mins = (s) => Math.floor((s || 0) / 60);
function voiceLine() {
  const v = voice; if (!v || v.own || (!v.why && !v.known)) return { top: '', foot: '' }; // not heard from the service yet: say nothing either way
  const out = v.why === 'used_up', down = v.why === 'offline', off = v.why === 'off';
  const label = out ? `${v.plan === 'plus' ? 'This month’s voice' : 'This month’s free voice'} is used up` : down ? 'Can’t reach Huddle’s voice' : off ? 'Huddle has no voice yet' : `Voice · ${mins(v.used)} of ${mins(v.limit)} min this month`;
  const open = out || off || voiceOpen;
  const acts = open ? `<div class="vacts">${v.plan !== 'plus' && !off && !down ? '<button class="vbtn" id="vUp" title="120 minutes of voice a month">Upgrade · $12 a month</button>' : ''}<button class="vbtn" id="vKey" title="Copy your Gemini key, then click here. No limit from Huddle; you pay Google.">Use the key I copied</button><button class="vlink" id="vGet">Get a key</button></div>${voiceNote ? `<div class="vnote">${esc(voiceNote)}</div>` : ''}` : '';
  const html = `<div class="voice${out || down || off ? ' stop' : ''}"><button class="older" id="vHead">${label}<span>${out || off ? '' : open ? '⌄' : '›'}</span></button>${acts}</div>`;
  return out || down || off ? { top: html, foot: '' } : { top: '', foot: html };
}
function wireVoice() {
  if ($('vHead')) $('vHead').onclick = () => { voiceOpen = !voiceOpen; voiceNote = ''; renderList(); };
  if ($('vGet')) $('vGet').onclick = () => api.voiceGetKey();
  if ($('vKey')) $('vKey').onclick = async () => { voiceNote = 'Checking the key…'; renderList(); const r = await api.voiceKey(); voiceNote = r.ok ? '' : r.why; voice = await api.voice().catch(() => voice); renderList(); };
  if ($('vUp')) $('vUp').onclick = async () => { voiceNote = 'Opening the payment page…'; renderList(); const r = await api.voiceUpgrade(); voiceNote = r.ok ? 'Pay in your browser, then come back here.' : r.why; renderList(); };
}
// Setup left undone in onboarding (browser chats skipped, hold-⌥ not allowed, or the window closed part-way): one line that opens it again.
let setup = null;
const setupLine = () => { const todo = setup && (setup.started ? ['finish the tour'] : [setup.chats && 'browser chats', setup.voice && 'hold ⌥ to talk'].filter(Boolean)); return todo && todo.length ? `<button class="older" id="setup" title="Open Huddle’s setup screens">Set up: ${todo.join(', ')}<span>›</span></button>` : ''; };

const VERB = { sent: 'sent', queued: 'sending', waking: 'thinking…', held: 'sending', answered: 'answered', asking: 'waiting for you', failed: "couldn't deliver" };
// Plain one-glance text: no markdown, no newlines.
const plain = (t) => String(t ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '').replace(/\s+/g, ' ').trim();
// Answers are drawn with the small markdown in timeline.js (tables, lists, code, links).
const { md, merge, noNeeds } = window.timeline;
let acts = [], threads = [];
// One row per session: its latest message. Everything with that session = the thread.
const { group } = window.rank;
async function renderActivity() {
  acts = await api.activity();
  renderList();
  if (openAct && !$('detail').hidden) { await loadOwn(openAct); if (openAct) fillDetail(); }
}

// ONE list: everyone working for you (Claude sessions, ChatGPT chats, Dot, group rooms), sorted by what needs you.
// Needs you = waiting on your answer, a new answer you haven't opened, or a failed send. Working = busy now.
// Done = finished something in the last 24 h. Others = the rest, folded away (open ones first). One row, one group.
// Second line: what it's asking, what it's doing now, or what it said when it finished. Its words, not Huddle's verdict.
const DAY = 86400000, TINT = { asking: 'var(--orange-text)', answered: 'var(--green)', failed: 'var(--red)' };
const ts = (v) => (typeof v === 'number' ? v : Date.parse(v)) || 0;
function items() {
  const threads = group(acts), byKey = new Map(threads.map(t => [t.key, t])), out = new Map();
  const add = (key, x) => { if (!out.has(key)) out.set(key, { key, thread: byKey.get(key) || null, ...x }); };
  for (const s of team) add(s.id, { session: s, id: s.id, name: s.name, source: s.source, sub: s.topic, at: ts(s.lastActive), open: s.open, state: s.state, needs: s.needs, turn: s.turn, headless: s.headless, fresh: s.fresh });
  for (const c of chats) add(c.id, { chat: c, id: c.id, name: c.name, site: c.site, sub: `Open in ${c.browser}`, at: 0, open: true, isChat: true });
  for (const t of threads) if (!out.has(t.key)) { const m = t.latest; add(t.key, { id: m.to.id || t.key, name: m.to.name, site: m.to.site, source: m.to.source, room: m.room, isChat: isChat(m.to), at: 0, open: false }); }
  return [...out.values()].map(x => {
    const t = x.thread, m = t && t.latest;
    const when = Math.max(x.at, m ? ts(m.answeredAt || m.createdAt) : 0);
    const { bucket, tone, done } = window.rank.place({ state: x.state, thread: t, turn: x.turn, headless: x.headless }); // same rules as the menu bar
    let verb = '', sub = x.sub || '';
    if (m) sub = plain(m.status === 'answered' || m.status === 'asking' ? (m.say || m.reply) : m.status === 'failed' ? m.error : m.activity || m.text) || sub;
    if (tone === 'asking') { verb = 'Your turn'; sub = x.state === 'waiting' ? x.needs || sub : m?.decide && m.status === 'answered' ? m.decide.title : m?.verdict?.ask || sub; }
    else if (tone === 'failed') verb = 'Didn\u2019t send';
    else if (tone === 'answered') verb = 'Answered';
    else if (tone === 'working') {
      const mine = m && ['queued', 'waking', 'held'].includes(m.status) && Date.now() - ts(m.createdAt) < 35 * 60000; // Huddle is waiting on it
      verb = (mine ? m.activity : x.turn?.doing) || 'Thinking';
      const since = mine ? ts(m.createdAt) : x.turn?.askAt; sub = ''; x.since = since || 0;
    } else if (done) sub = plain(done.from === 'session' ? x.turn.text : m.say || m.reply);
    else if (x.turn?.stopped && x.turn.at >= (m ? ts(m.answeredAt || m.createdAt) : 0)) verb = x.turn.error ? 'Hit an error' : 'Stopped';
    return { ...x, when: done ? done.at : when, fresh: done?.from === 'session' && x.fresh, tone, verb, sub, bucket, n: t && t.all.length > 1 ? t.all.length : 0 };
  });
}
// One row per agent, ONE line: the source's mark, its name, then what it asks / does / said in its own words, and how
// long ago. Orange ground = it needs you. The whole text is on hover. Every row opens the same view.
function avatar(x) {
  return `<span class="av">${tile(sourceOf(x), 24)}${x.fresh ? '<i class="fresh" title="Finished since you last looked"></i>' : ''}</span>`;
}
function rowHtml(x) {
  const verb = x.verb && x.tone !== 'asking' ? (TINT[x.tone] ? `<b style="color:${TINT[x.tone]}">${esc(x.verb)}</b>` : esc(x.verb)) + (x.sub ? ' · ' : '') : '';
  const when = x.bucket === 'working' ? (x.since ? ago(x.since) : '') : x.when ? ago(x.when) : '';
  return `<button class="r ${x.bucket === 'others' ? (x.open ? 'idle' : 'old') : x.bucket}" data-key="${esc(x.key)}" title="${esc(sourceLabel(sourceOf(x)) + ' \u00b7 ' + x.name + (x.sub ? '\n' + x.sub.slice(0, 400) : ''))}">${avatar(x)}
    <b class="nm">${esc(x.name)}</b><span class="sub">${verb}${esc(x.sub)}</span><span class="t">${when}</span></button>`;
}
// Packaged app only: Claude Code could not be connected to Huddle (not installed, or the app is not in Applications yet). One line, and a way to try again.
let link = null;
const linkLine = () => link ? `<div class="note">${esc(link)}<button class="older" id="linkRetry" title="Check again and connect Claude Code">Try again<span>›</span></button></div>` : '';

let listItems = [];
function renderList() {
  listItems = items();
  const by = (b) => listItems.filter(x => x.bucket === b).sort((a, c) => (b === 'others' ? !!c.open - !!a.open : 0) || c.when - a.when);
  const sec = (title, list) => list.length ? `<div class="head">${title} · ${list.length}</div>` + list.map(rowHtml).join('') : '';
  // Folded away until you ask: what is finished, and everyone else.
  const fold = (id, title, list, open) => list.length ? `<button class="older" id="${id}">${title} · ${list.length}<span>${open ? '⌄' : '›'}</span></button>` + (open ? list.slice(0, 40).map(rowHtml).join('') : '') : '';
  const others = by('others'), busy = listItems.some(x => x.bucket !== 'others');
  // Nothing in flight and nothing finished today: the team is the list (not folded away under Others).
  $('list').innerHTML = !busy && others.length ? sec('YOUR TEAM', others.slice(0, 40)) : sec('NEEDS YOU', by('needs')) + sec('WORKING', by('working')) + fold('done', 'Done', by('done'), showDone) + fold('older', 'Others', others, showAll)
    || `<div class="empty">${tile('huddle', 44)}<b>No sessions found yet</b><span>Open a Claude Code session, or a ChatGPT or Claude chat in Comet or Chrome. It shows up here.</span></div>`;
  { const v = voiceLine(); $('list').insertAdjacentHTML('afterbegin', v.top); $('list').insertAdjacentHTML('beforeend', v.foot); wireVoice(); }
  $('list').insertAdjacentHTML('afterbegin', linkLine());
  if ($('linkRetry')) $('linkRetry').onclick = async () => { $('linkRetry').disabled = true; link = await api.linkRetry().catch(() => link); renderList(); };
  $('list').insertAdjacentHTML('beforeend', setupLine());
  if ($('setup')) $('setup').onclick = () => api.openSetup();
  if ($('older')) $('older').onclick = () => { showAll = !showAll; renderList(); };
  if ($('done')) $('done').onclick = () => { showDone = !showDone; renderList(); };
  $('list').querySelectorAll('.r').forEach(b => (b.onclick = () => openDetail(b.dataset.key)));
}

$('brand').innerHTML = huddleMark(22) + 'Huddle';

// Detail view: the session itself, as ONE timeline. Its own newest messages (what you typed, then its whole answer), oldest
// first, newest at the bottom. What went to it through Huddle sits in the same list at its own time, tagged "via Huddle".
// Under the list: what it needs from you now, in the row's own words, and the key to hold.
const FIRST = 6, MORE = 6; // messages shown on opening, and added by "Earlier"
let own = null; // { id, ask, askAt, doing, text, at, stopped, state, needs, items, earlier } of the open row
let want = FIRST, wide = new Set(); // how many of its messages are asked for; your long messages you clicked open
async function openDetail(key) {
  const t = group(acts).find(x => x.key === key) || group(acts).find(x => x.all.some(m => m.id === key)); // key or a message id (from a notification)
  const k = t ? t.key : key;
  if (!t && !team.some(s => s.id === k) && !chats.some(c => c.id === k)) return;
  openAct = k; own = null; want = FIRST; wide = new Set(); if (t) t.all.forEach(m => !m.seen && ['answered', 'failed'].includes(m.status) && api.seen(m.id));
  await loadOwn(k); if (openAct !== k) return;
  $('dQ').hidden = true; fillDetail(); $('detail').hidden = false;
  requestAnimationFrame(() => ($('dBody').scrollTop = $('dBody').scrollHeight));
}
async function loadOwn(k) { const r = team.some(s => s.id === k) ? await api.turn(k, want).catch(() => null) : null; if (openAct === k) own = r && { id: k, ...r }; }
function closeDetail() { openAct = own = null; $('detail').hidden = true; api.unfocus(); }
let filled = ''; // what's on screen: only redrawn when it changes, so your place and selection stay put
// One message of the timeline. Yours: who and when on a small line, then your words (a long one is cut to a few lines; click it).
// Its answer: whole, never cut.
function itemHtml(x, i) {
  if (x.who === 'you') {
    const id = `${x.at}:${i}`, long = x.text.length > 420 || x.text.split('\n').length > 6;
    return `<div class="me"><span class="lab">${esc(x.from || 'You')}${x.at ? ' · ' + ago(x.at) : ''}${x.via ? '<i class="via" title="Sent through Huddle, not typed in the session">via Huddle</i>' : ''}</span><div class="mt${long ? ' clamp' + (wide.has(id) ? ' open' : '') + `" data-id="${id}" title="Click to read it all` : ''}">${esc(x.text.trim())}</div></div>`;
  }
  if (x.who === 'wait') return `<div class="answer wait" title="Its newest step. The answer appears here when it finishes.">${esc(String(x.text).replace(/[….\s]+$/, ''))}…</div>`;
  if (x.who === 'err') return `<div class="answer err">${esc(x.text)}</div>`;
  return `<div class="answer">${md(x.text)}</div>` + (x.rounds ? groupChat(x.rounds, x.room || []) : '');
}
function fillDetail() {
  const t = group(acts).find(x => x.key === openAct) || null, s = team.find(x => x.id === openAct) || chats.find(x => x.id === openAct);
  if (!t && !s) return closeDetail();
  const m = t && t.latest, who = m ? m.to : s, room = m && m.room;
  const mAt = m ? ts(m.answeredAt || m.createdAt) : 0, inFlight = m && ['queued', 'waking', 'held'].includes(m.status);
  const mineNewer = own && !inFlight && Math.max(own.at || 0, own.askAt || 0) > mAt ? own : null;
  const last = t && t.all.slice().reverse().find(x => x.status === 'answered');
  const busy = mineNewer && mineNewer.state === 'working', when = mineNewer ? (busy ? 0 : mineNewer.at || mineNewer.askAt) : mAt || ts(s?.lastActive);
  const waiting = mineNewer ? mineNewer.state === 'waiting' : s?.state === 'waiting', needs = waiting ? own?.needs || s?.needs || '' : '';
  const verb = !mineNewer ? (waiting ? 'waiting for you' : m ? VERB[m.status] || m.status : '') : busy ? 'working' : waiting ? 'waiting for you' : mineNewer.stopped ? 'stopped' : 'done';
  $('dHead').innerHTML = `<button class="icon back" id="dBack" aria-label="Back"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>
    ${tile(room ? 'group' : sourceOf(who), 32)}<span class="dn"><b>${esc(who.name)}</b><span>${[sourceLabel(room ? 'group' : sourceOf(who)), verb, when ? ago(when) : ''].filter(Boolean).join(' · ')}</span></span>${room ? '' : `<button class="link" id="dOpen" type="button">Open ${isChat(who) ? 'chat' : 'session'}</button>`}`;
  $('dBack').onclick = closeDetail;
  // The session's own conversation. A session whose file can't be read that way still shows its latest turn.
  const mine = own?.items || (own && (own.ask || own.text) ? [own.ask && { who: 'you', text: own.ask, at: own.askAt || 0 }, own.text && { who: 'it', text: own.text, at: own.at || 0, done: true }].filter(Boolean) : []);
  const list = merge(mine, t ? t.all : [], own?.earlier || 0);
  const tail = () => list[list.length - 1];
  if (busy) { // what it wrote between steps is not its answer yet: its newest step stands there instead
    if (tail()?.who === 'it' && !tail().done && !tail().mail) list.pop();
    if (tail()?.who !== 'wait') list.push({ who: 'wait', text: own.doing || 'Thinking' });
  } else if (own && !inFlight && !waiting && (own.stopped || own.error) && tail() && !tail().mail && !(tail().who === 'it' && tail().done)) list.push({ who: 'wait', text: own.error ? 'It hit an error before it finished' : 'Stopped before it finished' });
  if (needs && tail()?.who === 'it') list[list.length - 1] = { ...tail(), text: noNeeds(tail().text) || tail().text }; // the box below says it
  const html = (own?.earlier ? `<button class="older" id="dMore" title="Show ${Math.min(MORE, own.earlier)} earlier messages">Earlier · ${own.earlier}<span>›</span></button>` : '') + list.map(itemHtml).join('');
  if (html !== filled || !$('dBody').childElementCount) {
    const body = $('dBody'), fromEnd = body.scrollHeight - body.scrollTop, atEnd = fromEnd - body.clientHeight < 40;
    body.innerHTML = filled = html; if (atEnd) body.scrollTop = body.scrollHeight; else if (grew) body.scrollTop = body.scrollHeight - fromEnd; // "Earlier" adds above: what you were reading stays put
    grew = false;
    body.querySelectorAll('.gc-msg').forEach(el => { el.onclick = () => el.classList.toggle('open'); });
    body.querySelectorAll('.mt.clamp').forEach(el => { el.onclick = () => { if (String(getSelection())) return; el.classList.toggle('open') ? wide.add(el.dataset.id) : wide.delete(el.dataset.id); }; });
    body.querySelectorAll('a.lnk').forEach(el => { el.onclick = () => api.openLink(el.dataset.href); });
    if ($('dMore')) $('dMore').onclick = async () => { const k = openAct; want += MORE; grew = true; await loadOwn(k); if (openAct === k) fillDetail(); };
  }
  // What it needs from you now: the same words as its row in the list, whole.
  const box = (title, choices) => { $('dQ').hidden = !title; $('dQ').innerHTML = title ? `<b>${esc(title)}</b>${choices && choices.length > 1 ? `<span>${choices.map(esc).join(' · ')}</span>` : ''}` : ''; };
  if (needs) box(needs); else if (!$('dQ').dataset.key || $('dQ').dataset.key !== openAct) box('');
  $('dQ').dataset.key = openAct;
  // Hold ⌥ now talks to this one. If it is waiting on you, main.js hands back what it needs: your words are its answer.
  const key = openAct;
  const f = last ? { id: last.to.id, name: last.to.name, reply: mineNewer?.text || last.reply, room: last.room } : s ? { id: s.id, name: s.name, reply: own?.text || '' } : null;
  if (f) api.focus(f).then((q) => {
    if (openAct !== key) return;
    const ask = q && ['room', 'answer', 'cleanup'].includes(q.kind); // a question Huddle holds for you; a session's own question is `needs`
    if (ask) box(q.title, q.choices); else box(needs);
    $('dTalkText').textContent = q?.kind === 'session' ? 'It is waiting in its own window: open the session' : q || waiting ? 'Hold and answer' : `Hold and talk to ${first(who.name)}`;
  }).catch(() => {});
  if ($('dOpen')) $('dOpen').onclick = () => api.openSession(who.id).catch(e => $('dBody').insertAdjacentHTML('afterbegin', `<div class="answer err">${esc(why(e))}</div>`));
}
let grew = false; // "Earlier" was just clicked

// The group chat itself: what each session said, then how each answered the other. Colour = that session
// (same blue / purple as the wave). Long messages are cut to a few lines; click one to read it all.
const GC = ['#2f6fbe', '#7d50c0', '#2f7d4c', '#a8760c'];
const short = (n) => String(n || '').split(' · ')[0].split(' ')[0];
function groupChat(rounds, room) {
  const names = rounds[0].map(a => a.name), col = (n) => GC[Math.max(0, names.indexOf(n)) % GC.length];
  const others = (n) => names.filter(x => x !== n).map(short).join(' + ');
  const msg = (a, i) => {
    const failed = /^\(no answer:/.test(a.text);
    const head = i === 0 ? `<b style="color:${col(a.name)}">${esc(short(a.name))}</b>` : `<b style="color:${col(a.name)}">${esc(short(a.name))}</b><span class="to">→ ${esc(others(a.name))}</span>`;
    return `<div class="gc-msg${failed ? ' failed' : ''}" style="--c:${col(a.name)}"><div class="gc-head">${head}</div><div class="gc-body">${failed ? `<i>${esc(short(a.name))} didn't get this message, so it couldn't answer.</i>` : md(a.text)}</div></div>`;
  };
  return `<div class="gc"><div class="gc-title">The group chat</div>` + rounds.map((rd, i) =>
    `<div class="gc-round">${i ? 'Then each answered the other' : 'Each said'}</div>` + rd.map(a => msg(a, i)).join('')).join('') + `</div>`;
}

const first = (n) => String(n || '').split(' ')[0];
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('detail').hidden) closeDetail(); else api.hide(); } });
api.on('shown', async (focusId) => { await Promise.all([renderTeam(), renderElsewhere(), renderActivity()]); if (focusId) openDetail(focusId); else if (!$('detail').hidden) closeDetail(); });
api.on('tick', () => { renderTeam(); renderActivity(); });
api.on('voice', async () => { voice = await api.voice().catch(() => voice); renderList(); });
renderTeam(); renderElsewhere(); renderActivity();
$('grip').ondblclick = () => api.resetPosition();
api.on('link', (say) => { link = say; renderList(); });

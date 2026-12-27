// The goal record: what you asked Huddle to see through, kept on disk so it outlives the brain's memory and a restart.
// "Make sure these 21 items get closed" becomes ONE goal: your words, the items in groups, and which session has which group.
// One file per goal in ~/Huddle/goals (G1.json, G2.json, …). Only Huddle's own files: nothing under ~/.claude is touched.
//
//   plan({ goal, groups })   a new record, state 'planned': nothing is started. → the record
//   start(id)                you said yes: 'planned' → 'open'
//   setGroup(id, n, patch)   what is now true of one group (state, session, note …). Every group done = the goal is done.
//   close(id, how)           'done' | 'dropped'
//   open()                   the goals Huddle is looking after right now, oldest first
//   next(goal, cap)          the groups to start now, so that no more than `cap` work at once
//   task(goal, group)        the words a group's session is started with
//   brief(list)              the records as plain lines, to put in front of the brain
//   check(goal, world)       what has happened to its groups since Huddle last looked: read-only. → { patches, events }
//   told(id, n, sig)         that event has been dealt with: it is not raised again
//
// (The word "job" already means three other things in Huddle, so this is a goal and its groups.)
// `node pipe/goals.js` prints the open goals.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIR = () => path.join(process.env.HUDDLE_HOME || path.join(os.homedir(), 'Huddle'), 'goals');
const PLAN_DAYS = 1;  // a plan you never said yes to is dropped after a day
const LOG = 40;       // lines of history kept per goal
const TOLD = 20;      // events remembered as told, per group
const QUIET_MS = 45 * 60000; // a run that has written nothing for this long has most likely died
const STATES = ['not started', 'working', 'waiting on you', 'stopped', 'failed', 'done']; // stopped = its turn ended; whether its items are closed is for the brain to judge
const one = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
const file = (id) => path.join(DIR(), `${id}.json`);
const valid = (id) => /^G\d+$/.test(String(id || ''));

function get(id) { id = String(id || '').toUpperCase(); if (!valid(id)) return null; try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; } }
function write(g) {
  fs.mkdirSync(DIR(), { recursive: true });
  g.updatedAt = new Date().toISOString();
  fs.writeFileSync(file(g.id) + '.tmp', JSON.stringify(g, null, 1)); fs.renameSync(file(g.id) + '.tmp', file(g.id)); // atomic
  return g;
}
function all() {
  let names = []; try { names = fs.readdirSync(DIR()); } catch { return []; }
  return names.filter(f => /^G\d+\.json$/.test(f)).map(f => get(f.slice(0, -5))).filter(Boolean).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}
const open = () => all().filter(g => g.state === 'open');
// What the brain is shown: the open goals, and a plan made in the last hour that is still waiting for your yes (so "put those
// two together" still finds the plan after the brain was restarted).
const current = (now = Date.now()) => all().filter(g => g.state === 'open' || (g.state === 'planned' && now - Date.parse(g.createdAt) < 3600000));
const say = (g, line) => { g.log = [...(g.log || []), { at: new Date().toISOString(), line: one(line, 300) }].slice(-LOG); return g; };

// groups: [{ title, items: [text], tool?: 'codex' | 'claude', folder?: { name, dir }, session?: { id, name, cwd, source } }]
// session = a session that already exists and takes this group; without one a new session is started (in folder, else your home folder).
function plan({ goal, groups }) {
  goal = one(goal, 400);
  const gs = (Array.isArray(groups) ? groups : []).map(x => ({ title: one(x?.title, 80), items: (Array.isArray(x?.items) ? x.items : []).map(i => one(i, 400)).filter(Boolean).slice(0, 40), x }))
    .filter(x => x.items.length).slice(0, 12);
  if (!goal) throw new Error('A goal needs the user\'s own words for what they want.');
  if (!gs.length) throw new Error('A goal needs at least one group with at least one item.');
  const now = Date.now();
  for (const old of all()) if (old.state === 'planned' && now - Date.parse(old.createdAt) > PLAN_DAYS * 86400000) write(say({ ...old, state: 'dropped' }, 'Never started. Dropped.')); // the file stays, so a label is never used twice
  const id = 'G' + (all().reduce((m, g) => Math.max(m, Number(g.id.slice(1))), 0) + 1);
  return write(say({
    id, goal, state: 'planned', createdAt: new Date(now).toISOString(),
    groups: gs.map(({ title, items, x }, i) => ({
      n: i + 1, title: title || `Group ${i + 1}`, items, state: 'not started', note: '',
      tool: x.tool === 'codex' ? 'codex' : 'claude', dir: x.folder?.dir || null, folder: x.folder?.name || null,
      session: x.session?.id ? { id: x.session.id, name: one(x.session.name, 80), ...(x.session.cwd && { cwd: x.session.cwd }), ...(['grok', 'codex'].includes(x.session.source) && { source: x.session.source }) } : null,
      own: !x.session?.id, // own = Huddle starts a session for it
      msg: null,           // the mailbox record its task went out in (pipe/mailbox.js): the handle until the session has an id
    })),
  }, 'Planned.'));
}
function start(id) {
  const g = get(id); if (!g) throw new Error(`There is no goal ${id}.`);
  if (g.state === 'open') return g;
  if (g.state !== 'planned') throw new Error(`Goal ${g.id} is already ${g.state}.`);
  g.state = 'open'; g.startedAt = new Date().toISOString();
  return write(say(g, 'You said yes. Started.'));
}
function setGroup(id, n, patch, line) {
  const g = get(id), grp = g?.groups.find(x => x.n === Number(n));
  if (!grp) throw new Error(g ? `Goal ${g.id} has no group ${n}.` : `There is no goal ${id}.`);
  if (patch.state !== undefined && !STATES.includes(patch.state)) throw new Error(`A group is one of: ${STATES.join(', ')}.`);
  if (patch.state !== undefined && g.state !== 'open') throw new Error(`Goal ${g.id} is ${g.state === 'planned' ? 'a plan that has not started' : g.state}; its groups cannot change.`);
  Object.assign(grp, patch);
  if (line) say(g, `${grp.title}: ${line}`);
  if (g.state === 'open' && g.groups.every(x => x.state === 'done')) { g.state = 'done'; g.closedAt = new Date().toISOString(); say(g, 'Every group is done. Goal closed.'); }
  return write(g);
}
function close(id, how = 'done') {
  const g = get(id); if (!g) throw new Error(`There is no goal ${id}.`);
  g.state = how === 'dropped' ? 'dropped' : 'done'; g.closedAt = new Date().toISOString();
  return write(say(g, g.state === 'done' ? 'Closed.' : 'Dropped.'));
}
const note = (id, line) => { const g = get(id); return g ? write(say(g, line)) : null; };

// The groups to start now: not started, in order, while fewer than `cap` are working.
function next(g, cap = 1) {
  if (g.state !== 'open') return [];
  const room = Math.max(0, cap - g.groups.filter(x => x.state === 'working').length);
  return g.groups.filter(x => x.state === 'not started').slice(0, room);
}
// What a group's session is told. It knows the whole goal, its own items, and that it must stop and ask rather than guess.
function task(g, grp) {
  return [`The user gave Huddle this goal: "${g.goal}"`,
    `It is split between ${g.groups.length === 1 ? 'one session' : `${g.groups.length} sessions`}. Your part is "${grp.title}". Close ${grp.items.length === 1 ? 'this item' : `these ${grp.items.length} items`}:`,
    grp.items.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    'Work only on these; other sessions have the rest. If you cannot go on without the user\'s answer, stop and ask ONE clear question. When you stop, say for each item whether it is closed, and what is left.'].join('\n\n');
}

const ago = (iso, now = Date.now()) => { const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
function brief(list = current()) {
  return list.map(g => [`${g.id}. "${g.goal}" | ${g.state === 'planned' ? 'a plan, not started' : `${g.state}, started ${ago(g.startedAt || g.createdAt)} ago`} | ${g.groups.filter(x => x.state === 'done').length} of ${g.groups.length} groups done`,
    ...g.groups.map(x => `  group ${x.n} "${x.title}" | ${x.state} | ${x.session ? `session "${x.session.name}"` : x.own ? 'a new session' : 'no session'}${x.note ? ` | note: ${x.note}` : ''} | items: ${x.items.map((t, i) => `(${i + 1}) ${one(t, 140)}`).join(' ')}`),
    ...(g.log || []).slice(-3).map(l => `  ${ago(l.at)} ago: ${l.line}`)].join('\n')).join('\n');
}

// What has happened to an open goal's groups, worked out from what is on disk. Nothing is started or changed here.
//   mail      every mailbox record (pipe/mailbox.js all())
//   waiting   () → sessions waiting on the user right now (pipe/sessions.js waiting())
//   list      () → every session (sessions.list({ all: true })); only asked for when a group needs it
//   age       (mailbox id) → ms since that record was last written
// → patches: [{ n, patch, line }] what is now true of a group (apply with setGroup)
//   events:  [{ n, sig, kind: 'ended' | 'asks' | 'failed' | 'quiet', card, heard, line }] things worth telling, each once (see told).
//            card = Huddle already shows this one as a question card, so it need not be said as well.
//            heard = it answers something the user sent to that session themselves, so Huddle reads it to them as usual.
// Work Huddle started is a headless run: it cannot stop mid-turn, so "it finished" and "it asks" both arrive as the answer
// on its mailbox record (a question has a `decide` part). A session that was already there is watched as it is on disk.
function check(g, { mail = [], waiting = () => new Map(), list = () => [], age = () => 0 } = {}) {
  const patches = [], events = [];
  if (g.state !== 'open') return { patches, events };
  for (const x of g.groups) {
    if (x.state === 'done' || x.state === 'not started' || (!x.msg && !x.session?.id)) continue;
    const m = mail.filter(r => r && !r.team && !r.chatgpt && (r.id === x.msg || (x.session?.id && r.to?.id === x.session.id)))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null; // the newest thing sent to it, by anyone
    let state = x.state, session = x.session, ev = null;
    const was = (sig) => (x.told || []).includes(sig); // a group has two sources of news (its mail, the session itself): every one told is remembered
    const own = !!m && (m.id === x.msg || m.goal === g.id); // Huddle sent this for the goal. Anything else the user sent themselves, and its answer is read to them as usual
    if (m && ['queued', 'held', 'waking'].includes(m.status)) {
      if (age(m.id) > QUIET_MS) { state = 'failed'; ev = { sig: `quiet:${m.id}`, kind: 'quiet', line: 'has shown no sign of life for 45 minutes. It may have died.' }; }
      else state = 'working';
    } else if (m && m.status === 'failed') { state = 'failed'; ev = { sig: `failed:${m.id}`, kind: 'failed', mail: true, line: `could not run: ${one(m.error, 300) || 'no reason given'}` }; }
    else if (m && m.status === 'answered') {
      if (m.to?.id) session = { id: m.to.id, name: one(m.to.name, 80), ...(m.to.cwd && { cwd: m.to.cwd }), ...(['grok', 'codex'].includes(m.to.source) && { source: m.to.source }) };
      if (m.decide) { state = 'waiting on you'; ev = { sig: `asks:${m.id}`, kind: 'asks', card: true, line: `stopped and asks the user: "${one(m.decide.title || m.say || m.reply, 300)}"` }; }
      else { state = 'stopped'; ev = { sig: `ended:${m.id}`, kind: 'ended', mail: true, line: `ended its turn. It said: "${one(m.say || m.reply, 600)}"` }; }
    }
    if (session?.id && (!m || m.status === 'answered')) { // nothing of Huddle's is running in it: how is the session itself?
      const w = waiting().get(session.id), row = w ? null : list().find(s => s.id === session.id);
      const since = Math.max(x.toldAt || 0, m ? Date.parse(m.answeredAt) || 0 : 0);
      if (w) { state = 'waiting on you'; ev = { sig: `waits:${w.since}`, kind: 'asks', card: !!w.name && !w.headless, line: `is waiting on the user: "${one(w.needs, 300)}"` }; }
      else if (row?.state === 'working') { if (!ev || was(ev.sig)) { state = 'working'; ev = null; } } // someone set it going again (an answer not yet told still gets told: a session open in a window answers through a copy)
      else if (row?.turn?.text && row.turn.at > since + 5000) { state = 'stopped'; ev = { sig: `turn:${row.turn.at}`, kind: 'ended', line: `ended a turn. It said: "${one(row.turn.text, 600)}"` }; }
    }
    const moved = state !== x.state, named = JSON.stringify(session) !== JSON.stringify(x.session);
    if (moved || named) patches.push({ n: x.n, patch: { ...(moved && { state }), ...(named && { session }) }, line: moved ? `now ${state}` : null });
    if (ev && !was(ev.sig)) events.push({ n: x.n, card: false, heard: ev.mail ? !own : false, ...ev, line: `${g.id} group ${x.n} "${x.title}"${session?.name ? ` (session "${session.name}")` : ''} ${ev.line}` });
  }
  return { patches, events };
}
const told = (id, n, sig) => { const x = get(id)?.groups.find(y => y.n === Number(n)); return setGroup(id, n, { seen: sig, told: [...(x?.told || []).filter(s => s !== sig), sig].slice(-TOLD), toldAt: Date.now() }); };

module.exports = { plan, start, setGroup, close, note, get, all, open, current, next, task, brief, check, told, STATES, QUIET_MS, DIR };

if (require.main === module) console.log(brief() || 'No open goals.');

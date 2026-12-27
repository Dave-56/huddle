// Group room: one question to several sessions, two rounds, one combined answer.
// A room is ONE mailbox message ({ room: [members] }), so the menu bar's activity, cards, notifications and
// read-aloud treat it like any other answer. Each member's own messages carry { team: <room message id> } and stay hidden.
// Round 1: everyone answers alone, in parallel. Round 2: everyone sees the others' answers once and gives a final position.
// Then a short background Claude writes the one combined answer.
// usage: node team.js <roomMessageId>   (spawned detached by start())
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mailbox = require('./mailbox');
const sessions = require('./sessions');

process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');

const first = (n) => String(n || '').split(' ')[0];
const roomKey = (members) => 'room:' + members.map(m => m.id).sort().join('+');
const roomName = (members) => members.map(m => first(m.name)).join(' + ');

// Who did they mean? Exact name wins; otherwise score each session on its name, title and what it has been working on.
// Returns { pick } when one session is clearly it, else { options } (best 2) for Huddle to ask about.
function find(said, excludeId) {
  const r = sessions.resolve(said);
  if (r.match && r.match.id !== excludeId) return { pick: r.match };
  const q = said.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1);
  if (!q.length) return { options: [] };
  const scored = sessions.list().filter(s => s.id !== excludeId).map(s => {
    const name = `${s.name || ''} ${s.title || ''}`.toLowerCase(), topic = (s.topic || '').toLowerCase();
    const inName = q.filter(w => name.includes(w)).length, inTopic = q.filter(w => topic.includes(w)).length;
    return { s, score: inName * 3 + inTopic, all: inName === q.length };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || b.s.lastActive - a.s.lastActive);
  const [a, b] = scored;
  // Clear winner = the only session whose NAME has every word. Two "agentphone …" sessions → ask, never guess.
  if (a && a.all && !(b && b.all)) return { pick: a.s };
  return { options: scored.slice(0, 2).map(x => x.s) };
}
// names → { picked: [sessions], missing: [{ said, options }] }
function findAll(names, excludeId) {
  const picked = [], missing = [];
  for (const said of names) {
    const f = find(said, excludeId);
    if (f.pick) { if (!picked.some(p => p.id === f.pick.id)) picked.push(f.pick); }
    else missing.push({ said, options: f.options });
  }
  return { picked, missing };
}

// Start a room. runner = the node binary to use (Electron passes its own with ELECTRON_RUN_AS_NODE).
// Members can be Claude Code sessions or ChatGPT chats open in the browser ({ kind: 'chat', id: 'chat:…' }).
// job (optional) = { doer: member, task }: once they've talked, Huddle tells you what each said and ASKS before
// the doer does the task. Nothing changes until you say yes (approve()).
function start({ from, members, question, job = null, env = process.env, runner = process.execPath }) {
  members = members.map(s => s.kind === 'chat' ? { id: s.id, kind: 'chat', name: s.name, url: s.url, browser: s.browser } : { id: s.id, name: s.name, cwd: s.cwd });
  const m = mailbox.create({ from, to: { id: roomKey(members), name: roomName(members), cwd: from.cwd }, text: question });
  mailbox.update(m.id, { room: members, job: job && { doer: members.find(x => x.id === job.doer.id) || job.doer, task: job.task } });
  spawn(runner, [__filename, m.id], { detached: true, stdio: 'ignore', env }).unref();
  return mailbox.get(m.id);
}
// You said yes (note = anything you added, e.g. "go with Agent Phone") / no.
function approve(id, { note = '', env = process.env, runner = process.execPath } = {}) {
  mailbox.update(id, { status: 'waking', activity: 'Starting the job', approvedNote: note });
  spawn(runner, [__filename, '--job', id], { detached: true, stdio: 'ignore', env }).unref();
}
function decline(id) { mailbox.update(id, { status: 'answered', activity: null, flow: null, reply: 'Stopped. Nothing was changed.', say: 'Okay, nothing was changed.', answeredAt: new Date().toISOString() }); }

const isChat = (m) => m.kind === 'chat' || String(m.id || '').startsWith('chat:');

// One message per member; resolves when all are done. Sessions go through deliver.js, ChatGPT chats through the browser.
function round(room, texts, targets) {
  return Promise.all(targets.map((to, i) => new Promise(resolve => {
    const m = mailbox.create({ from: room.from, to, text: texts[i] });
    mailbox.update(m.id, { team: room.id });
    if (isChat(to)) {
      mailbox.update(m.id, { status: 'waking' });
      const elsewhere = require('./elsewhere');
      elsewhere.byId(to.id).then(chat => { if (!chat) throw new Error(`"${to.name}" isn't open in the browser.`); return elsewhere.ask(chat, texts[i]); })
        .then(reply => resolve(mailbox.update(m.id, { status: 'answered', reply, answeredAt: new Date().toISOString() })))
        .catch(e => resolve(mailbox.update(m.id, { status: 'failed', error: require('./elsewhere').plain(e) })));
      return;
    }
    const p = spawn(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { stdio: 'ignore', env: { ...process.env, HUDDLE_QUIET: '1' } });
    p.on('close', () => resolve(mailbox.get(m.id)));
  })));
}
const said = (m) => m.status === 'answered' ? m.reply : `(no answer: ${m.error || m.status})`;

function transcript(rounds) {
  return rounds.map((r, i) => `Round ${i + 1}${i ? ' (after seeing each other)' : ''}:\n\n` + r.map(a => `${a.name}:\n${a.text}`).join('\n\n')).join('\n\n---\n\n');
}

function claude(prompt) {
  const dir = path.join(os.tmpdir(), 'huddle-room'); fs.mkdirSync(dir, { recursive: true }); // "-T-huddle-" folders never show as sessions
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
  return new Promise((resolve, reject) => {
    const p = spawn('claude', ['-p', prompt, '--output-format', 'json', '--no-session-persistence', '--tools', ''], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (err += d));
    p.on('error', reject);
    p.on('close', () => { try { const j = JSON.parse(out); if (j.is_error) throw new Error(j.result); resolve(String(j.result).trim()); } catch (e) { reject(new Error((err || out || e.message).slice(0, 300))); } });
  });
}

// A throwaway Claude writes the one answer (no job).
function combine(question, rounds) {
  return claude(`Several of the user's AI sessions were asked the same question. Write ONE short answer for the user, in plain English, that they will hear read aloud.\n\nFirst sentence = the answer itself (what they agree on, or the decision). Then, only if there is any: where they really differ (name who), and what is still open. Leave out caveats they all share and talk about where facts came from. Under 70 words. No headings, no lists.\n\nQuestion: ${question}\n\n${transcript(rounds)}`);
}

// With a job: who said what, what they agree on, any split, and the question for the user. Spoken + shown.
async function verdict(question, rounds, job) {
  const out = await claude(`The user's AI sessions talked something through. Tell the user, in plain spoken English (no jargon), what happened, then ask before anything is done.

Question: ${question}
After this, ${job.doer.name} will: ${job.task} (only if the user says yes)

${transcript(rounds)}

Reply with ONLY one JSON object:
{"agreed": true|false,
 "said": [{"name": "<session name>", "line": "<what it said, one short sentence>"}],
 "agree": ["<point both agree on, a few words>"],
 "split": "<if not agreed: who wants what, one sentence; else empty>",
 "say": "<what Huddle says out loud, under 60 words: 'Both sessions agree.' or 'They don't fully agree.', then one line per session, then the points, then the question>",
 "ask": "<the question alone, e.g. 'Should I tell Agent Phone to update the landing page?' or, if split, 'Which way should I go?'>",
 "choices": ["<only if split: one per way to go, e.g. 'Go with Agent Phone', under 7 words>"]}`);
  return JSON.parse(/\{[\s\S]*\}/.exec(out)[0]);
}

async function run(id) {
  const room = mailbox.get(id);
  const members = room.room, names = members.map(m => m.name);
  const step = (activity, flow = null) => mailbox.update(id, { status: 'waking', activity, flow });
  const job = room.job;
  const then = job ? `\n\n(After you agree, ${job.doer.name} will ${job.task}. Don't do it yet; just agree on what should change.)` : '';
  step('Talking it through', { from: names[0], to: names[1] });
  const r1 = await round(room, members.map(m => `Huddle group room. The user asked you and ${names.filter(n => n !== m.name).join(', ')} the same question. Answer from what YOU know from your own work.\n\n${room.text}${then}\n\nKeep it short: your answer, then the one thing the others most need to know from your side.`), members);
  const rounds = [r1.map(m => ({ name: m.to.name, text: said(m) }))];
  step('Talking it through', { from: names[1], to: names[0] });
  // Round 2 resumes whichever session (or copy) answered round 1, so it remembers its own answer.
  const targets = r1.map((m, i) => m.resumedAs ? { ...members[i], id: m.resumedAs } : members[i]);
  const r2 = await round(room, r1.map((m, i) => `The others answered:\n\n${r1.filter((_, j) => j !== i).map(o => `${o.to.name}:\n${said(o)}`).join('\n\n')}\n\nNow your final position in 3 lines or fewer: what you agree with, what you'd change, anything still open.`), targets);
  rounds.push(r2.map((m, i) => ({ name: members[i].name, text: said(m) })));
  step('Putting it together');
  if (!job) {
    const reply = await combine(room.text, rounds);
    return mailbox.update(id, { status: 'answered', activity: null, flow: null, reply, rounds, answeredAt: new Date().toISOString() });
  }
  const v = await verdict(room.text, rounds, job);
  const reply = [v.agreed ? 'Both sessions agree.' : "They don't fully agree.", '', ...v.said.map(s => `${s.name}: ${s.line}`), '',
    ...(v.agree.length ? ['Agreed on:', ...v.agree.map(a => `• ${a}`)] : []), ...(v.split ? ['', `Split: ${v.split}`] : []), '', v.ask].join('\n');
  // 'asking' = waiting for the user's yes. Nothing else happens until approve().
  mailbox.update(id, { status: 'asking', activity: null, flow: null, verdict: v, reply, say: v.say, rounds, askedAt: new Date().toISOString() });
}

// You said yes: the doer gets what was agreed + your go-ahead, in your name, and sends back a link.
async function runJob(id) {
  const room = mailbox.get(id), { doer, task } = room.job, v = room.verdict || {};
  mailbox.update(id, { status: 'waking', activity: `${doer.name.split(' ')[0]} is working`, flow: { from: 'Huddle', to: doer.name, doing: true } });
  const others = room.room.filter(m => m.id !== doer.id).map(m => m.name).join(', ');
  const text = `The owner said yes. You and ${others} talked it through:\n\n${room.reply}\n${room.approvedNote ? `\nThe owner added: "${room.approvedNote}"\n` : ''}\nNow do this: ${task}\n\nWhen it's done, reply with one plain sentence on what you changed, then the link on its own line as "Link: <url>" if there is one.`;
  const [r] = await round(room, [text], [doer]);
  if (r.status !== 'answered') throw new Error(r.error || `${doer.name} couldn't do it`);
  const link = (/Link:\s*(\S+)/i.exec(r.reply) || /(https?:\/\/\S+)/.exec(r.reply) || [])[1]?.replace(/[)>.,]+$/, '') || null;
  const done = r.reply.replace(/^\s*Link:.*$/im, '').trim();
  mailbox.update(id, { status: 'answered', activity: null, flow: null, reply: `${done}${link ? `\n\n${link}` : ''}`, say: `Done. ${done.split(/(?<=[.!?])\s/)[0]}${link ? ' The link is copied.' : ''}`, link, answeredAt: new Date().toISOString(), jobDone: true, agreed: v.agree });
}

module.exports = { find, findAll, start, approve, decline, transcript, roomKey, roomName };
if (require.main === module) {
  const [a, b] = process.argv.slice(2), id = a === '--job' ? b : a;
  (a === '--job' ? runJob(id) : run(id)).catch(e => mailbox.update(id, { status: 'failed', activity: null, flow: null, error: String(e.message || e) }));
}

// The map: one list of everything you have going, in every tool, in plain words.
// One row per session or chat: which tool, which project, what it is ABOUT, what it is doing right now,
// and what it needs from you. Whoever answers you (today the understanding step, later the chief) reads this first.
//
//   rows()     the list, newest first. Free: read from disk, nothing is started.
//   refresh()  fills in "about" for rows that have none or have moved on since, in ONE short Claude call. Kept in ~/Huddle/map.json.
//   text()     the list as lines, to put in front of a model or print.
//
// `node pipe/map.js` prints the map. `node pipe/map.js --refresh` fills in "about" first.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sessions = require('./sessions');

const FILE = () => path.join(process.env.HUDDLE_HOME || path.join(os.homedir(), 'Huddle'), 'map.json');
const STALE_MS = 10 * 60000; // "about" is redone once a session has worked 10 min past it
const one = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
const ago = (ms, now = Date.now()) => { const m = Math.max(0, Math.round((now - ms) / 60000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
const TOOL = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok' };
const SITE = { chatgpt: 'ChatGPT', claude: 'Claude.ai', dot: 'Dot', grok: 'Grok.com' };
// What it is doing, in the user's words. open = its window is up and it is idle; asleep = no window, wakes when asked.
const DOING = { working: 'working', waiting: 'waiting on you', open: 'idle', asleep: 'asleep' };

// A folder → the project's name ("~/dev/bible-trivia/.claude/worktrees/x" → "bible-trivia"); null for the home folder.
function projectOf(dir, home = os.homedir()) {
  dir = String(dir || '').replace(/\/\.claude\/worktrees\/.*$/, '').replace(/\/+$/, '');
  if (!dir || dir === home || dir === '/' || dir.startsWith(os.tmpdir())) return null;
  return path.basename(dir);
}

function load() { try { return JSON.parse(fs.readFileSync(FILE(), 'utf8')).about || {}; } catch { return {}; } }
function save(about) {
  const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify({ about }, null, 1)); fs.renameSync(f + '.tmp', f);
}

// chats = the browser chats the app can see right now: [{ id, name, site, said }]. list = the sessions (for tests).
function rows({ chats = [], limit = 60, list = sessions.list(), about = load() } = {}) {
  const out = list.slice(0, limit).map(s => {
    const a = about[s.id];
    return {
      id: s.id, kind: 'session', tool: TOOL[s.source] || TOOL.claude, name: s.name || '', project: projectOf(s.workdir || s.cwd),
      doing: DOING[s.state] || 'asleep', needs: s.state === 'waiting' ? one(s.needs, 300) : '',
      about: a?.about || '', aboutAt: a?.at || 0, stale: !a || s.lastActive - a.at > STALE_MS,
      asked: one(s.topic, 300), first: one(s.first, 300), said: one(s.turn?.text || s.summary, 600), lastActive: s.lastActive,
    };
  });
  for (const c of chats) out.push({ id: c.id, kind: 'chat', tool: SITE[c.site] || SITE.chatgpt, name: c.name || '', project: null, doing: 'open in the browser', needs: '', about: '', aboutAt: 0, stale: false, asked: '', first: '', said: one(c.said, 600), lastActive: Date.now() });
  return out;
}

function aboutPrompt(batch) {
  return `The user runs many AI coding sessions at once and loses track of which is which. For each session below, write ONE line saying what it is about, so the user knows it at a glance.

${batch.map((r, i) => `[${i + 1}] name: ${r.name || '(none)'} | project folder: ${r.project || '(none)'}
first thing the user asked it: ${r.first || '(unknown)'}
latest thing the user asked it: ${r.asked || '(unknown)'}
its latest message: ${r.said || '(none)'}`).join('\n\n')}

Rules: 16 words or fewer each. Plain everyday words, the user's own names for things. Say what the thing IS and which part of it ("the quiz game's voice host: fixing the timer"). No file names, no code, no markdown. Only what the text says; if it does not say, use "".

Reply with ONLY one JSON object: {"1": "...", "2": "..."}`;
}

// Fills in "about" for the newest rows that need it. One Claude call for all of them (max at a time, so a first run
// on a long list takes a few rounds). A session still working is left until it stops: its story is still moving.
// ask = (prompt) → text, so a test can stand in for Claude. → how many were written.
async function refresh({ max = 12, ask, list } = {}) {
  ask = ask || ((p) => require('./brain').run(p, { model: process.env.HUDDLE_MAP_MODEL || 'haiku', timeout: 60000 }));
  const about = load();
  // Sessions waiting on you go first: those are the ones you get asked about.
  const batch = rows({ about, list }).filter(r => r.kind === 'session' && r.stale && r.doing !== 'working' && (r.first || r.asked || r.said))
    .sort((a, b) => !!b.needs - !!a.needs).slice(0, max);
  if (!batch.length) return 0;
  const j = JSON.parse(/\{[\s\S]*\}/.exec(await ask(aboutPrompt(batch)))[0]);
  const latest = load(); // another run may have saved meanwhile: add to it, never write over it
  let n = 0;
  batch.forEach((r, i) => { const t = one(j[String(i + 1)], 160); latest[r.id] = { about: t || latest[r.id]?.about || '', at: r.lastActive }; if (t) n++; });
  save(latest);
  return n;
}

// The map as lines. Numbered, so a model can point at a row.
function text(list, now = Date.now()) {
  return list.map((r, i) => {
    const head = `${i + 1}. [${r.tool}] "${r.name}"${r.project ? ` in ${r.project}` : ''} | ${r.doing}${r.kind === 'session' ? `, ${ago(r.lastActive, now)} ago` : ''}`;
    const about = r.about ? ` | about: ${r.about}` : r.asked ? ` | last asked: ${one(r.asked, 100)}` : '';
    return head + about + (r.needs ? ` | NEEDS YOU: ${one(r.needs, 200)}` : '') + (r.said ? ` | last said: ${one(r.said, 140)}` : '');
  }).join('\n');
}

module.exports = { rows, refresh, text, about: load, projectOf, aboutPrompt, FILE };

if (require.main === module) (async () => {
  if (process.argv.includes('--refresh')) console.error(`about written for ${await refresh()} session(s)`);
  console.log(text(rows()));
})().catch(e => { console.error(e.message); process.exit(1); });

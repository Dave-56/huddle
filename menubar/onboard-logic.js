// First-run onboarding: the parts that are pure logic (no Electron, no disk, no network of their own), so they can be
// tested offline with `node onboard-test.js`. The window is onboard.html + onboard.js; the main-process side is onboarding.js.
//
// Three things live here:
//   found()    what screen 1 says about the sessions Huddle found (same list the dropdown uses)
//   suggest()  which first request screen 6 offers: only ones Huddle can run today with what this user has
//   payload()  the research answers that may be shared (screens 2 and 3 + four facts about the run), and post()
const USES = ['Building software', 'Research and analysis', 'Writing and content creation', 'Running a business', 'Marketing and sales', 'Personal productivity', 'Something else'];
const TOOLS = ['Claude Code', 'Codex', 'ChatGPT', 'Claude', 'Grok', 'Cursor', 'Hermes', 'OpenClaw', 'Other'];
const PAINS = [
  { id: 'copy', label: 'I keep copying and pasting between tools.' },
  { id: 'context', label: 'I have to explain the same context over and over.' },
  { id: 'find', label: 'I forget which chat has the information I need.' },
  { id: 'coordinate', label: 'I have to coordinate my agents manually.' },
  { id: 'track', label: 'I struggle to keep track of what my agents are doing.' },
  { id: 'other', label: 'Something else.' },
];
const SHARED = 'Your answers here are shared with the Huddle team. Your sessions and chats never are.';
const LOCAL = 'Your answers are saved on this Mac.';

const one = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const plain = (t) => String(t || '').replace(/^\**Title:.*\n+/i, '').replace(/^\s*#+ .*\n+(?=\S)/, '').replace(/^\**Say:?\**:?\s*/i, '')
  .replace(/\*\*|__|`/g, '').replace(/^#+\s*/gm, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
const clip = (t, n) => { t = one(t); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t; };
const ago = (t, now = Date.now()) => { const m = Math.round((now - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
const srcOf = (s) => { const k = String(s.source || '').toLowerCase(); return k === 'grok' || k === 'codex' ? k : 'claude code'; }; // a mark name (marks.js)
const TOOL = { 'claude code': 'Claude Code', codex: 'Codex', grok: 'Grok', chatgpt: 'ChatGPT', claude: 'Claude', dot: 'Dot' };
const toolOf = (x) => TOOL[x.site || srcOf(x)] || 'Chat';
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// What a session did last, in its own words: what it needs, the step it is on, what it said when it finished, else what you asked it.
function lastWords(s) {
  const t = s.turn || {};
  if (s.state === 'waiting' && s.needs) return clip(s.needs, 140);
  if (s.state === 'working' && t.doing) return clip(t.doing, 140);
  const said = s.summary || (t.text && (/^\s*result:\s*(.+)$/im.exec(t.text)?.[1] || plain(t.text)));
  if (said) return clip(said, 140);
  if (t.doing) return clip(t.doing, 140);
  return s.topic ? clip(`You asked: ${s.topic}`, 140) : '';
}

// Screen 1. sessions = sessions.list() (newest first). → { total, tools, lead, rows: [{ src, tool, name, said, at }], more }
function found(sessions, { show = 4 } = {}) {
  const total = sessions.length;
  // The tools are named, the one with the most sessions first: "122 sessions across Claude Code and Codex".
  // One tool: "3 Codex sessions".
  const count = new Map(); for (const s of sessions) count.set(toolOf(s), (count.get(toolOf(s)) || 0) + 1);
  const names = [...count].sort((a, b) => b[1] - a[1]).map(([t]) => t), tools = names.length;
  const listed = tools > 1 ? `${names.slice(0, -1).join(', ')} and ${names[tools - 1]}` : names[0];
  const what = tools === 1 ? many(total, `${listed} session`) : `${many(total, 'session')} across ${listed}`;
  // The rows are a mix: the newest session of each tool first, then each tool's next, until `show` are picked.
  // So a tool with a few old sessions is still seen beside one with a hundred new ones. Shown newest first.
  const byTool = new Map(); for (const s of sessions) { const t = toolOf(s); if (!byTool.has(t)) byTool.set(t, []); byTool.get(t).push(s); }
  const picked = [];
  for (let i = 0; picked.length < Math.min(show, total); i++) for (const list of byTool.values()) if (list[i] && picked.length < show) picked.push(list[i]);
  picked.sort((a, b) => sessions.indexOf(a) - sessions.indexOf(b));
  return {
    total, tools,
    lead: total ? `Huddle found ${what} on your Mac.` : 'Huddle didn’t find any sessions on this Mac yet.',
    rows: picked.map(s => ({ src: srcOf(s), tool: toolOf(s), name: s.name, said: lastWords(s), at: s.lastActive })),
    more: Math.max(0, total - picked.length),
  };
}

// Screen 2: which tool chips start selected. Only what is really on this Mac: sessions Huddle found, or the tool's own folder / app.
function detectTools(sessions, exists, home) {
  const has = (src) => sessions.some(s => srcOf(s) === src);
  const on = {
    'Claude Code': has('claude code') || exists(`${home}/.claude/projects`),
    Grok: has('grok') || exists(`${home}/.grok/sessions`),
    Codex: has('codex') || exists(`${home}/.codex/sessions`),
    Cursor: exists('/Applications/Cursor.app'),
    ChatGPT: exists('/Applications/ChatGPT.app'),
    Claude: exists('/Applications/Claude.app'),
  };
  return TOOLS.filter(t => on[t]);
}

// ---- screen 6: the first request ----
// Each template is something Huddle does today, by the path named beside it (traced in main.js / pipe):
//   copy        forward(): the chat's LATEST REPLY is read from its tab and sent to the session, which answers.
//               Needs a browser chat Huddle can read (Automation + JavaScript from Apple Events) and a session.
//   context     the same forward(), with a note that it is background. Only to a session that is NOT open: an open session
//               is answered by a copy (deliver.js --fork-session) and would not keep the context, so it is never offered then.
//   find        sessions.resolve(): matches words against session NAMES and titles. It is not a search of what was said,
//               so the wording asks for a session by a word in its name.
//   coordinate  a group room (team.start): both sessions answer, read each other once, one combined answer. Needs two sessions.
//   track       rank.glance(): the same "needs you / working" the menu bar shows. Needs nothing, sends nothing.
// A template whose ingredients are missing is not offered: `track` is, with `why` saying so in plain words.
const STOP = new Set(['session', 'sessions', 'with', 'from', 'this', 'that', 'the', 'and', 'for', 'test', 'new', 'chat']);
const words = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const agent = (x, role) => ({ kind: x.kind === 'chat' ? 'chat' : 'session', id: x.id, src: x.kind === 'chat' ? (x.site || 'chat') : srcOf(x), tool: toolOf(x), name: x.name, open: !!x.open, role });

// A word that is in exactly one session's name or title (the way sessions.resolve matches), so asking for it finds one session.
function nameWord(usable, all) {
  const hay = all.map(s => `${s.name || ''} ${s.title || ''}`.toLowerCase());
  for (const s of usable) {
    for (const raw of String(s.name).split(/[^A-Za-z0-9]+/).filter(Boolean)) {
      const w = raw.toLowerCase();
      if (w.length >= 4 && !STOP.has(w) && hay.filter(h => h.includes(w)).length === 1) return { session: s, word: raw };
    }
  }
  return null;
}

// pain = an id from PAINS (or null: skipped). sessions = sessions.list(). chats = the browser chats Huddle can READ right now
// (connected on screen 4 and the browser lets it run JavaScript); pass [] when none.
// → { template, wanted, fallback, why, text, agents: [{ kind, id, src, tool, name, open, role }], plan }
function suggest({ pain = null, sessions = [], chats = [] } = {}) {
  const usable = sessions.filter(s => s.name && !s.headless);
  const closed = usable.filter(s => !s.open && s.state !== 'working'); // woken in place: they keep what they are sent
  const chat = chats[0] || null;
  const wanted = ['copy', 'context', 'find', 'coordinate', 'track'].includes(pain) ? pain : null;
  const build = {
    copy() {
      const to = closed[0] || usable[0];
      if (!chat) return { why: 'No browser chat is connected yet, so here is one Huddle can do right now.' };
      if (!to) return { why: 'Huddle found no session to send it to yet, so here is one it can do right now.' };
      return { text: `Send the latest reply from my ${chat.name} chat to my ${to.name} session.`, agents: [agent(chat, 'from'), agent(to, 'to')], plan: { kind: 'forward', fromId: chat.id, toId: to.id, note: '' } };
    },
    context() {
      const to = closed[0];
      if (!chat) return { why: 'No browser chat is connected yet, so here is one Huddle can do right now.' };
      if (!to) return { why: usable.length ? 'Your sessions are all open right now, and an open session would not keep the context. Here is one Huddle can do right now.' : 'Huddle found no session to bring up to speed yet, so here is one it can do right now.' };
      return { text: `Bring my ${to.name} session up to speed with the latest reply in my ${chat.name} chat.`, agents: [agent(chat, 'from'), agent(to, 'to')],
        plan: { kind: 'forward', fromId: chat.id, toId: to.id, note: 'This is background from that chat so you are up to speed. Nothing to do yet: reply with one or two sentences on what you now know from it.' } };
    },
    find() {
      if (!usable.length) return { why: 'Huddle found no sessions to look through yet, so here is one it can do right now.' };
      const hit = nameWord(usable, sessions), s = hit ? hit.session : usable[0];
      return { text: hit ? `Find my session with “${hit.word}” in its name.` : `Find my session called ${s.name}.`, agents: [agent(s, 'found')], plan: { kind: 'find', query: hit ? hit.word : s.name } };
    },
    coordinate() {
      if (usable.length < 2) return { why: `That one needs two sessions, and Huddle found ${usable.length || 'none'}. Here is one it can do right now.` };
      const b = usable[0], a = usable.find(s => s !== b && srcOf(s) !== srcOf(b)) || usable[1]; // another tool reviews, when there is one
      return { text: `Ask my ${a.name} and ${b.name} sessions to review ${b.name}’s latest work together.`, agents: [agent(a, 'member'), agent(b, 'member')],
        plan: { kind: 'room', ids: [a.id, b.id], question: `Review the latest work the "${b.name}" session did. ${b.name}: say what you changed last. ${a.name}: say what you would check or change in it.` } };
    },
    track() { return { text: 'Tell me which of my agents need my attention.', agents: [], plan: { kind: 'track' } }; },
  };
  const first = wanted ? build[wanted]() : {};
  if (first.plan) return { template: wanted, wanted, fallback: false, why: '', ...first };
  return { template: 'track', wanted, fallback: !!wanted, why: first.why || '', ...build.track() };
}

// What `track` answers with. g = rank.glance(): { needs: [names], working: [names] }, open = how many sessions are open.
function glanceText(g, open = 0) {
  const list = (a) => a.slice(0, 4).join(', ') + (a.length > 4 ? ` and ${a.length - 4} more` : '');
  const working = g.working.length ? `${g.working.length} ${g.working.length === 1 ? 'is' : 'are'} working: ${list(g.working)}.` : '';
  if (g.needs.length) return `${g.needs.length === 1 ? 'One needs' : `${g.needs.length} need`} you: ${list(g.needs)}.${working ? ' ' + working : ''}`;
  if (working) return `None need you right now. ${working}`;
  return open ? `None need you right now, and none are working. ${many(open, 'session')} ${open === 1 ? 'is' : 'are'} open and idle.` : 'None need you right now. No sessions are open.';
}
// What `find` answers with. r = sessions.resolve(query).
function foundText(r, query, now = Date.now()) {
  const line = (s) => `${toolOf(s)} · ${s.name}`;
  if (r.match) return { ok: true, text: `It’s ${line(r.match)}, last active ${ago(r.match.lastActive, now)} ago.${r.match.topic ? ` You last asked it: “${clip(r.match.topic, 90)}”` : ''}` };
  if (r.candidates.length) return { ok: true, text: `${many(r.candidates.length, 'session')} fit “${query}”: ${r.candidates.slice(0, 4).map(line).join('; ')}.` };
  return { ok: false, text: `I don’t see a session with “${query}” in its name.` };
}

// ---- research answers ----
// The ONLY fields that can be shared. Built from fixed lists, so nothing else can ride along: no session names, chat names,
// request text or replies. A skipped screen has no key at all. painText is the user's own words from "Something else".
function payload(a = {}) {
  const out = { v: 1, completed: !!a.completed };
  if (Array.isArray(a.uses)) out.uses = a.uses.filter(x => USES.includes(x));
  if (Array.isArray(a.tools)) out.tools = a.tools.filter(x => TOOLS.includes(x));
  if (PAINS.some(p => p.id === a.pain)) {
    out.pain = a.pain;
    if (a.pain === 'other' && one(a.painText)) out.painText = one(a.painText).slice(0, 1000);
  }
  out.firstRequestSucceeded = a.firstRequest && a.firstRequest.tried ? !!a.firstRequest.succeeded : null; // null = never tried
  out.secondsToFirstSuccess = Number.isFinite(a.secondsToFirstSuccess) ? Math.round(a.secondsToFirstSuccess) : null;
  return out;
}
const validUrl = (u) => (/^https?:\/\/\S+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
// Where answers would go: HUDDLE_RESEARCH_URL, else "researchUrl" in ~/Huddle/menubar.json. Neither set = nowhere.
const researchUrl = (env = {}, settings = {}) => validUrl(env.HUDDLE_RESEARCH_URL) || validUrl(settings.researchUrl);
const shareLine = (url) => (validUrl(url) ? SHARED : LOCAL);
// Posts the payload as JSON. No URL = nothing is sent (and no request is made). → { sent, ok?, status?, error? }
async function post(url, body, fetchFn = globalThis.fetch, timeout = 8000) {
  url = validUrl(url);
  if (!url) return { sent: false };
  const ac = new AbortController(), kill = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
    return { sent: true, ok: !!r.ok, status: r.status };
  } catch (e) { return { sent: true, ok: false, error: String(e.message || e) }; }
  finally { clearTimeout(kill); }
}

module.exports = { USES, TOOLS, PAINS, SHARED, LOCAL, found, lastWords, detectTools, suggest, glanceText, foundText, payload, researchUrl, shareLine, post, clip, plain, ago, toolOf, srcOf, agent };

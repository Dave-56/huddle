// The top of the decision panel: WHO is asking, in words that still mean something when you run many sessions.
// Pure logic (no Electron, no disk), tested by `node decide-context-test.js`.
//   projectOf()  a folder → the project's name ("~/dev/bible-trivia/.claude/worktrees/x" → "Bible Trivia")
//   who()        the header: "Bible Trivia · host voice sound effects" + "Claude Code · ~/dev/bible-trivia · waiting 6 min"
//   rows()       the context lines under the question: About, Why
//   keys()       the lines at the bottom that say which keys to hold, spelled out ("⌥ Option" + "1")
const os = require('node:os'), path = require('node:path');
const marks = require('./marks');

const one = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const clip = (t, n) => { t = one(t); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t; };

// A session's folder → { name, where }, or null when it is no project at all (your home folder, or nothing).
function projectOf(dir, home = os.homedir()) {
  dir = String(dir || '').replace(/\/\.claude\/worktrees\/.*$/, '').replace(/\/+$/, '');
  if (!dir || dir === home || dir === '/' || dir.startsWith(os.tmpdir())) return null;
  const tidy = (t) => t.replace(/[-_.]+/g, ' ').trim().replace(/\b[a-z]/g, c => c.toUpperCase());
  // A folder inside a project folder ("AgentLine/text") says little alone: name its parent too, unless the parent is just where projects are kept.
  const up = path.basename(path.dirname(dir)), kept = /^(dev|code|src|repos?|projects?|work|sites|desktop|documents|downloads|ideas|github)$/i.test(up) || path.dirname(dir) === home || path.dirname(dir) === '/';
  const name = (kept ? '' : tidy(up) + ' / ') + tidy(path.basename(dir));
  return name ? { name, where: dir.startsWith(home + '/') ? '~' + dir.slice(home.length) : dir } : null;
}
function waited(since, now = Date.now()) {
  const m = Math.floor((now - (Number(since) || now)) / 60000);
  return m < 1 ? '' : m < 60 ? `waiting ${m} min` : m < 1440 ? `waiting ${Math.floor(m / 60)} h` : `waiting ${Math.floor(m / 1440)} d`;
}
// src = a mark name (marks.js). dir = where it works. → { src, lead, name, sub }: "lead · name" on top, sub under it.
// With a project the project leads and the tool moves to the small line; with none the tool leads.
function who({ src = 'claude code', name = '', dir = null, since = 0 }, { now = Date.now(), home = os.homedir() } = {}) {
  const tool = marks.label(src), p = projectOf(dir, home), w = waited(since, now);
  return { src, lead: p ? p.name : tool, name: one(name), sub: [p ? tool : '', p ? p.where : '', w].filter(Boolean).join(' · ') };
}
// A request worth showing as context: a few real words, not "testing" or "ok".
const says = (t) => one(t).split(' ').length >= 4;
// The lines under the question. ctx = { about, why } from the summary step (pipe/brain.js), when it has come back.
// Before that (or if it fails): what you first asked it, if that says anything.
function rows(ctx, { first = '', last = '' } = {}) {
  if (ctx && (ctx.about || ctx.why)) return [ctx.about && { label: 'About', text: clip(ctx.about, 160) }, ctx.why && { label: 'Why', text: clip(ctx.why, 240) }].filter(Boolean);
  const asked = says(last) ? last : says(first) ? first : '';
  return asked ? [{ label: 'You asked', text: clip(asked, 150) }] : [];
}

// The key lines. Each key is spelled out and joined with "+", so it is clear they are held together.
// A session waiting in its own window can only be opened (Huddle can't answer it there), so it gets no voice line;
// its line carries choice 1 and takes the place of the "Open" button. A background session stopped on a question
// (kind 'job') is answered in your own words: typed in the box on the panel, or said. The line under the box says so.
const OPT = '\u2325 Option';
function keys(kind, src, n = 1) {
  if (kind === 'session') return [{ keys: [OPT, '1'], text: `Open it in ${marks.label(src)}`, choice: 1 }];
  if (kind === 'job') return []; // it has the answer box, and the line under the box names both ways (bubble.html)
  return [{ keys: [OPT], text: 'Hold and say your answer', strong: true }, { keys: [OPT, n > 1 ? `1\u2013${n}` : '1'], text: n > 1 ? 'Pick by number' : 'Pick it' }];
}

module.exports = { projectOf, waited, who, rows, keys, clip };

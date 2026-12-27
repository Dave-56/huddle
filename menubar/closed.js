// The cards you closed with ×. Closed means gone: the card does not pop up again, not after a restart either. The question
// itself is not lost: it stays under NEEDS YOU in the list, and a NEW question from the same session shows as usual.
// Kept in ~/Huddle/closed.json (on this Mac only): { "<card key>": <when you closed it, ms> }.
//
//   const c = closed.open({ file, seed })   → { has(key), add(key), delete(key), size }
//   closed.sessionKey(id, s)                → the key a waiting session's card is closed under
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DAYS = 30; // a closed card older than this is forgotten: by then its question is long gone from Claude Code's own list
const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();

// A session that wrote its question down is closed BY THAT QUESTION: the same words from the same session are the same
// card, whatever happens to the session in between (its process goes to sleep, its status is written again, Huddle restarts).
// A permission prompt's words are not on disk, so that card is closed by when the prompt came up.
function sessionKey(id, s) {
  const q = s && s.blocked && s.asked ? norm(s.needs) : '';
  return q ? `s:${id}:q:${crypto.createHash('sha1').update(q).digest('hex').slice(0, 12)}` : `s:${id}:${s && s.since}`;
}

// seed = keys that count as closed from the start (the app closes answers that were already waiting when it last quit).
function open({ file, seed = [], days = DAYS, now = Date.now } = {}) {
  let at = {};
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && typeof j === 'object' && !Array.isArray(j)) at = j; } catch {}
  const cutoff = now() - days * 86400000;
  for (const k of Object.keys(at)) if (!(Number(at[k]) > cutoff)) delete at[k];
  const mem = new Set(seed); // seeded keys are not written: they are worked out again at every start
  const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(at, null, 1)); fs.renameSync(file + '.tmp', file); } catch {} }; // not saved = still closed until the app quits
  return {
    has: (k) => mem.has(k) || Object.prototype.hasOwnProperty.call(at, k),
    add(k) { if (!k) return; mem.delete(k); at[k] = now(); save(); },
    delete(k) { const had = mem.delete(k) | Object.prototype.hasOwnProperty.call(at, k); if (Object.prototype.hasOwnProperty.call(at, k)) { delete at[k]; save(); } return !!had; },
    get size() { return new Set([...mem, ...Object.keys(at)]).size; },
  };
}

module.exports = { open, sessionKey, DAYS };

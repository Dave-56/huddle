// Who needs you, who is working: ONE set of rules, used by the menu bar (main.js) and the dropdown (renderer.js),
// so "2 need you" in the menu bar is always the same 2 rows under NEEDS YOU.
(function (root) {
  const DAY = 86400000, STUCK = 35 * 60000; // a send still "in flight" after 35 min is lost, not working
  const ME = 'You (menu bar)';
  const ts = (v) => (typeof v === 'number' ? v : Date.parse(v)) || 0;
  const keyOf = (m) => m.to.id || m.id;
  // Newest-first messages → one thread per session / chat / room.
  function group(list) {
    const map = new Map();
    for (const m of list) { const k = keyOf(m); if (!map.has(k)) map.set(k, []); map.get(k).push(m); }
    return [...map.entries()].map(([key, ms]) => ({ key, latest: ms[0], all: ms.slice().reverse() }));
  }
  // The newest message ended with a choice for you and you haven't made it (reading it isn't making it).
  const openChoice = (m, now = Date.now()) => !!(m && m.status === 'answered' && m.decide && !m.decided && m.from.name === ME && now - ts(m.answeredAt) < DAY);
  // state = the session's own state ('waiting' | 'working' | 'open' | 'asleep'), thread = its messages (or null).
  // → 'asking' | 'failed' | 'answered' (these need you), 'working', or null.
  // Only YOUR asks can need you: what one session asked another (or ChatGPT) is that session's business.
  function tone({ state = null, thread = null }, now = Date.now()) {
    const m = thread && thread.latest, at = m ? ts(m.answeredAt || m.createdAt) : 0, mine = (x) => x.from.name === ME;
    if (state === 'waiting') return 'asking';
    if (m && m.status === 'asking' && now - at < DAY) return 'asking';
    if (m && m.status === 'failed' && mine(m) && !m.seen && now - at < DAY) return 'failed';
    if (openChoice(m, now)) return 'asking';
    // An answer you haven't opened, unless Huddle read it aloud while you were at the Mac (heard). Stops nagging after a day.
    if (thread && thread.all.some(x => x.status === 'answered' && mine(x) && !x.seen && !x.heard && now - ts(x.answeredAt) < DAY)) return 'answered';
    if (state === 'working' || (m && ['queued', 'waking', 'held'].includes(m.status) && now - ts(m.createdAt) < STUCK)) return 'working';
    return null;
  }
  const needsYou = (t) => ['asking', 'failed', 'answered'].includes(t);
  // Which group a row sits in, and what its second line is about. turn = the session's own latest turn (pipe/sessions.js).
  // done = it finished something in the last day: an answer to you through Huddle, or work you gave it directly. The newer one speaks.
  // → { bucket: 'needs' | 'working' | 'done' | 'others', tone, done: { from: 'session' | 'huddle', at } | null }
  function place({ state = null, thread = null, turn = null, headless = false }, now = Date.now()) {
    const t = tone({ state, thread }, now);
    if (needsYou(t)) return { bucket: 'needs', tone: t, done: null };
    if (t) return { bucket: 'working', tone: t, done: null };
    const m = thread && thread.latest, said = m && m.status === 'answered' ? ts(m.answeredAt) : 0;
    const own = turn && turn.text && !(headless && !thread) ? turn.at : 0; // a script's own runs aren't your agents
    const at = Math.max(said, own);
    if (!at || now - at >= DAY) return { bucket: 'others', tone: null, done: null };
    return { bucket: 'done', tone: null, done: { from: own > said ? 'session' : 'huddle', at } };
  }
  // live = open sessions [{ id, name, state }], acts = messages, newest first → { needs: [names], working: [names] }
  function glance(live, acts, now = Date.now()) {
    const all = new Map(group(acts).map(t => [t.key, { name: t.latest.to.name, thread: t }]));
    for (const s of live) all.set(s.id, { ...all.get(s.id), name: s.name, state: s.state });
    const out = { needs: [], working: [] };
    for (const x of all.values()) { const t = tone(x, now); if (needsYou(t)) out.needs.push(x.name); else if (t) out.working.push(x.name); }
    return out;
  }
  // The few words beside the tray face: only what matters most, nothing when nothing is going on.
  const words = (g) => g.needs.length ? `${g.needs.length} need${g.needs.length > 1 ? '' : 's'} you` : g.working.length ? `${g.working.length} working` : '';
  const api = { group, tone, openChoice, place, needsYou, glance, words, ME };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.rank = api;
})(typeof window !== 'undefined' ? window : globalThis);

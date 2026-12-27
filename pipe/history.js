// Your ChatGPT history, found by topic and read in full, with no tab of yours open.
//
//   find('multiplayer ai')  → [{ id, title, when, snippet, project }]      newest first, about 30
//   read(id, { part })      → { name, text, messages, part, parts }        the same shape as sessions.conversation()
//
// How: Huddle opens ONE background tab on chatgpt.com (Comet or Chrome, started hidden if neither is open) and the page asks
// ChatGPT's own data calls, the ones its sidebar search uses. Only reads (GET). The sign-in token stays inside the page: it is
// never returned, logged or saved. The tab is closed a minute after the last read, and Comet is quit again if Huddle started it.
// Chats live in your ChatGPT account, not in a browser: chats you made in another browser are found too.
// These are ChatGPT's private calls (checked 12-23): they can change without warning, and then find/read say so in plain words.
const ew = require('./elsewhere');
const { paged } = require('./sessions');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Runs in the page. `body` is the inside of an async function that returns a string.
const PAGE = (k, body) => `(() => { const k = ${JSON.stringify(k)}; window[k] = 'WAIT';
  (async () => { const s = await (await fetch('/api/auth/session', { credentials: 'include' })).json(); if (!s || !s.accessToken) throw new Error('signed out');
    const get = async (u) => { const r = await fetch(u, { headers: { Authorization: 'Bearer ' + s.accessToken } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
    ${body} })().then(v => { window[k] = v; }, e => { window[k] = 'ERR ' + e.message; });
  return 'started'; })()`;
const FIND = (words) => `const j = await get('/backend-api/conversations/search?query=' + encodeURIComponent(${JSON.stringify(words)}));
    return JSON.stringify((j.items || []).map(i => ({ id: i.conversation_id || i.id, title: i.title || '', at: i.update_time || i.create_time || '', snippet: String(i.snippet || (i.payload && i.payload.snippet) || '').slice(0, 300), project: !!(i.gizmo_id || i.conversation_template_id) })));`;
// The live branch only: from the newest message up through its parents. Tool calls, hidden and empty messages are left out.
const READ = (id) => `const j = await get('/backend-api/conversation/' + ${JSON.stringify(id)});
    const map = j.mapping || {}, msgs = [];
    for (let n = map[j.current_node], c = 0; n && c < 20000; n = map[n.parent], c++) { const m = n.message; if (!m) continue;
      const role = m.author && m.author.role; if (role !== 'user' && role !== 'assistant') continue;
      if (m.metadata && m.metadata.is_visually_hidden_from_conversation) continue;
      if (role === 'assistant' && m.recipient && m.recipient !== 'all') continue;
      const parts = (m.content && m.content.parts) || []; let text = parts.filter(p => typeof p === 'string').join('\\n').trim();
      if (!text) continue;
      if (text.length > 10000) text = text.slice(0, 5000) + '\\n[… ' + (text.length - 10000) + ' characters left out …]\\n' + text.slice(-5000);
      msgs.unshift({ who: role === 'user' ? 'you' : 'it', text }); }
    let size = 0, keep = msgs.length; while (keep > 1 && size + msgs[keep - 1].text.length < 700000) size += msgs[--keep].text.length; // osascript hands back about 1 MB at most
    return JSON.stringify({ name: j.title || '', dropped: keep > 1 ? keep - 1 : 0, msgs: keep > 1 ? [msgs[0], ...msgs.slice(keep)] : msgs });`;

// ---- the one background tab ----
let tab = null, started = false, timer = null, chain = Promise.resolve();
async function open(io) {
  if (tab) return tab;
  started = !(await io.openBrowsers()).some(b => io.OPENS.includes(b)); // no browser Huddle can script is open: it starts Comet, and quits it after
  return (tab = await io.openTab('https://chatgpt.com/'));
}
async function close(io = ew) {
  clearTimeout(timer); timer = null;
  const t = tab, quit = started; tab = null; started = false;
  if (!t) return;
  await io.closeTab(t).catch(() => {});
  if (quit) await io.quit(t.browser).catch(() => {});
}
const why = (m, browser) => /signed out|HTTP 40[13]/.test(m) ? `ChatGPT is signed out in ${browser}. Sign in to ChatGPT there and try again.`
  : /HTTP 404/.test(m) ? 'ChatGPT has no chat with that id.'
  : /HTTP 429/.test(m) ? 'ChatGPT says too many requests. Try again in a minute.'
  : `ChatGPT did not answer (${m}). Its site may have changed.`;
// One call at a time through the one tab.
function run(body, { io = ew, wait = 30000 } = {}) {
  const job = chain.then(async () => {
    clearTimeout(timer);
    const t = await open(io), k = '__huddle_' + Math.random().toString(36).slice(2);
    try {
      if (await io.js(t, PAGE(k, body)) === 'NO_TAB') { tab = null; throw new Error('The ChatGPT tab Huddle opened was closed. Try again.'); }
      for (const end = Date.now() + wait; Date.now() < end;) {
        await sleep(io.tick || 300);
        const r = await io.js(t, `window[${JSON.stringify(k)}]`);
        if (r === 'NO_TAB') { tab = null; throw new Error('The ChatGPT tab Huddle opened was closed. Try again.'); }
        if (!r || r === 'WAIT' || r === 'missing value') continue;
        if (r.startsWith('ERR')) throw new Error(why(r.slice(4), t.browser));
        return JSON.parse(r);
      }
      throw new Error(why('no answer in time', t.browser));
    } finally {
      if (tab) io.js(t, `delete window[${JSON.stringify(k)}]`).catch(() => {});
      timer = setTimeout(() => close(io), io.idle || 60000); timer.unref?.();
    }
  });
  chain = job.catch(() => {});
  return job;
}

const when = (at) => { const d = typeof at === 'number' ? new Date(at * 1000) : new Date(at); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
async function find(words, opts = {}) {
  const items = await run(FIND(String(words || '').trim().slice(0, 200)), opts), seen = new Set();
  return items.filter(i => i.id && !seen.has(i.id) && seen.add(i.id)).map(i => ({ id: i.id, title: i.title || 'Untitled chat', when: when(i.at), snippet: i.snippet.replace(/\s+/g, ' ').trim(), project: i.project }));
}
async function read(id, { part = 1, max = 40000, ...opts } = {}) {
  if (!/^[\w-]+$/.test(String(id))) throw new Error('That is not a ChatGPT chat id.');
  const c = await run(READ(String(id)), opts);
  const p = paged(c.msgs, { max, part });
  return { name: c.name, ...p, text: c.dropped ? `[${c.dropped} messages in the middle were too many to bring over.]\n\n${p.text}` : p.text };
}

module.exports = { find, read, close, PAGE, FIND, READ };

if (require.main === module) (async () => { // node pipe/history.js find "words"   |   node pipe/history.js read <id>     (titles and counts only)
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'find') { const r = await find(arg); console.log(`${r.length} chats`); for (const c of r) console.log(`  ${c.when}  ${c.project ? '[project] ' : ''}${c.title}  (${c.id})`); }
    else if (cmd === 'read') { const r = await read(arg); console.log(`"${r.name}": ${r.messages} messages, ${r.parts} part(s), part 1 is ${r.text.length} characters`); }
    else console.log('node pipe/history.js find "words" | read <id>');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  await close();
})();

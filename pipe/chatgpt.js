// A Claude Code session asks ChatGPT: huddle_chatgpt (server.js) writes a mailbox record with `chatgpt: { link }`;
// the menu-bar app runs it here, because only the Huddle app has the macOS Automation grant for Comet.
// Opens a new chat (or continues `link`) in a background tab, sends the message, waits until ChatGPT has fully
// finished (research can take 20 min), and stores the reply + the chat link. huddle_wait hands it back to the session.
const mailbox = require('./mailbox');

const LIMIT = 30 * 60000;     // whole answer
const START = 2 * 60000;      // first sign of a reply
const STILL = 10000;          // text unchanged this long (with no Stop button, no thinking line, Copy drawn) = done
const POLL = 3000;

// Ends with a question to the user (incl. a Deep Research clarifying question): the session answers it or asks the user.
// Only a SHORT reply ending in "?" counts: long answers nearly always end with an offer ("Want me to dig into X?").
const asksBack = (t) => { const body = String(t).split('\n\nLinks:\n')[0].trim(); return body.length < 400 && /\?\s*$/.test(body); };
const plain = (e) => require('./elsewhere').plain(e); // names the browser whose setting is off
const nameFrom = (title) => String(title || '').replace(/\s*[-|]\s*ChatGPT$/, '').trim() || 'ChatGPT';

async function run(id, { ew = require('./elsewhere'), sleep = (ms) => new Promise(r => setTimeout(r, ms)), now = Date.now, limit = LIMIT } = {}) {
  const m = mailbox.get(id);
  if (!m || !m.chatgpt || m.status !== 'queued') return;
  const t0 = now();
  const set = (patch) => mailbox.update(id, patch);
  let link = m.chatgpt.link || null, chat = null, last = '';
  const fail = (why) => set({ status: 'failed', error: why + (link ? ` Chat: ${link}` : ''), reply: last || null, answeredAt: new Date().toISOString() });
  try {
    set({ status: 'waking', activity: link ? 'Opening the chat' : 'Opening a new chat' });
    chat = link ? await ew.reopen(link) : await ew.newChat();
    const before = (await ew.state(chat)).n;
    set({ activity: 'Sending' });
    await ew.send(chat, m.text);
    set({ sentAt: new Date().toISOString() }); // it arrived (the menu bar's paste box waits for this before it lets go of the text)
    // A new chat gets its /c/<id> link once the first message is in: name the record after it, so the list shows one row.
    // (It shows a temporary local link first; the real one can come seconds later, so this is also checked on every poll.)
    const named = (u) => { const conv = ew.convOf(u); if (!conv) return false; link = u.split('?')[0]; set({ to: { ...m.to, id: 'chat:' + conv, url: link }, chatgpt: { ...m.chatgpt, link } }); return true; };
    if (!ew.convOf(link)) for (let k = 0; k < 10; k++) { if (named(await ew.url(chat).catch(() => ''))) break; await sleep(1000); }
    let changed = now(), reopened = false, shown = '';
    while (now() - t0 < limit) {
      await sleep(POLL);
      let s;
      try { s = await ew.state(chat); }
      catch (e) {
        if (e.message === 'JS_OFF' || reopened || !link) throw e; // the tab was closed: reopen it once and keep reading
        reopened = true; chat = await ew.reopen(link); continue;
      }
      if (!ew.convOf(link) && s.url) named(s.url);
      if (s.limit) return fail(`ChatGPT says: ${s.limit}`);
      if (s.login) return fail('ChatGPT is signed out in Comet. Sign in there and ask again.');
      if (s.n <= before) {
        if (s.error && !s.busy) return fail(`ChatGPT says: ${s.error}`);
        if (now() - t0 > START && !s.busy && !s.think) return fail("ChatGPT didn't start answering.");
        continue;
      }
      if (s.text !== last) { last = s.text; changed = now(); }
      const act = s.think || (s.busy ? 'Writing' : 'Finishing');
      if (act !== shown) { shown = act; set({ activity: act, chatName: nameFrom(s.title) }); }
      if (s.error && !s.busy && !s.think) return fail(`ChatGPT says: ${s.error}`);
      // Fast path: no Stop button, no thinking line, reply bar drawn, 10 s unchanged. Slow path: in a hidden tab ChatGPT can
      // leave its Stop button up after it has finished (seen live 12-08), so reply bar drawn + 30 s unchanged also counts.
      const still = last && now() - changed;
      if (s.copied && !s.think && last && (still >= STILL && !s.busy || still >= STILL * 3)) {
        set({ status: 'answered', reply: last, link, asksBack: asksBack(last), activity: null, chatName: nameFrom(s.title), answeredAt: new Date().toISOString() });
        return;
      }
    }
    return fail(`ChatGPT didn't finish within ${Math.round(limit / 60000)} min${last ? '; this is what it had so far' : ''}.`);
  } catch (e) { return fail(plain(e)); }
}

// On app start: a job that was mid-way when Huddle quit can't be picked up again (its tab handle is gone).
function sweep() {
  for (const m of mailbox.all()) if (m.chatgpt && m.status === 'waking') mailbox.update(m.id, { status: 'failed', error: 'Huddle restarted while ChatGPT was answering.' + (m.chatgpt.link ? ` The chat: ${m.chatgpt.link}` : '') });
}

module.exports = { run, sweep, asksBack };

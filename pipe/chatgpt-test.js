// node pipe/chatgpt-test.js — the ChatGPT job runner against a fake browser (no Comet needed). Uses a throwaway HOME.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-chatgpt-'));
const assert = require('node:assert');
const mailbox = require('./mailbox');
const { run, asksBack } = require('./chatgpt');

// A fake clock: sleep moves time forward. `script(t)` says what the page looks like t ms after sending.
function fake(script, { closeAt = null } = {}) {
  let t = 0, sent = null, closed = false, reopens = 0;
  const conv = '6b1839b5-8658-83e8';
  const ew = {
    convOf: require('./elsewhere').convOf,
    newChat: async () => ({ id: 'tab:1', tab: '1', name: 'ChatGPT' }),
    reopen: async () => { reopens++; closed = false; return { id: 'chat:' + conv, name: 'ChatGPT' }; },
    send: async () => { sent = t; },
    url: async () => t - sent < 20000 ? 'https://chatgpt.com/c/local-chatgpt%3A71fb' : `https://chatgpt.com/c/${conv}`, // temp link first, like ChatGPT
    state: async () => {
      if (closeAt !== null && t >= closeAt && !reopens) { closed = true; }
      if (closed) throw new Error('"ChatGPT" isn\'t open in Comet any more.');
      if (sent === null) return { n: 0, text: '', busy: false, think: '', copied: false, limit: '', error: '', login: false };
      return { n: 0, text: '', busy: false, think: '', copied: false, limit: '', error: '', login: false, title: 'Reddit threads - ChatGPT', url: t - sent < 20000 ? 'https://chatgpt.com/c/local-chatgpt%3A71fb' : 'https://chatgpt.com/c/' + conv, ...script(t - sent) };
    },
  };
  return { ew, sleep: async (ms) => { t += ms; }, now: () => t, info: () => ({ reopens }) };
}
const job = (text = 'q', link = null) => { const m = mailbox.create({ from: { name: 'test' }, to: { id: 'chat:new-x', name: 'ChatGPT' }, text }); mailbox.update(m.id, { chatgpt: { link } }); return m.id; };

(async () => {
  // 1. Research: thinks 4 min, writes, pauses with no Stop button for 5 s mid-way (must NOT count as done), then finishes.
  const research = (t) => t < 240000 ? { busy: true, think: 'Searching the web' }
    : t < 300000 ? { n: 1, busy: true, text: 'Part one' }
    : t < 305000 ? { n: 1, busy: false, text: 'Part one' } // short pause, no Copy button yet
    : t < 360000 ? { n: 1, busy: true, text: 'Part one. Part two https://reddit.com/r/x' }
    : { n: 1, busy: false, copied: true, text: 'Part one. Part two https://reddit.com/r/x' };
  let f = fake(research); let id = job();
  await run(id, f);
  let m = mailbox.get(id);
  assert.equal(m.status, 'answered', m.error);
  assert.equal(m.reply, 'Part one. Part two https://reddit.com/r/x');
  assert.equal(m.link, 'https://chatgpt.com/c/6b1839b5-8658-83e8');
  assert.equal(m.to.id, 'chat:6b1839b5-8658-83e8', 'record renamed to the chat id so the list shows one row');
  assert.equal(m.chatName, 'Reddit threads');
  console.log('ok research: waited through thinking + pause, got the full reply and link');

  // 2. Follow-up reuses the link (reopen, not newChat); reply asking a question back is flagged.
  f = fake((t) => t < 6000 ? { n: 1, busy: true } : { n: 2, copied: true, text: 'Which subreddits should I focus on?' });
  f.ew.newChat = async () => { throw new Error('should not open a new chat'); };
  id = job('10 more', 'https://chatgpt.com/c/6b1839b5-8658-83e8');
  await run(id, f);
  m = mailbox.get(id);
  assert.equal(m.status, 'answered', m.error); assert.equal(m.asksBack, true);
  console.log('ok follow-up: same chat, asks-back flagged');

  // 3. Errors: usage limit, signed out, never starts, timeout keeps partial text, tab closed mid-way is reopened once.
  f = fake(() => ({ limit: "You've reached the limit for GPT-5 Thinking. Try again later." })); id = job(); await run(id, f);
  assert.match(mailbox.get(id).error, /reached the limit/); console.log('ok limit');
  f = fake(() => ({ login: true })); id = job(); await run(id, f);
  assert.match(mailbox.get(id).error, /signed out/); console.log('ok signed out');
  f = fake(() => ({})); id = job(); await run(id, f);
  assert.match(mailbox.get(id).error, /didn't start/); console.log('ok never started');
  f = fake(() => ({ n: 1, busy: true, text: 'half' })); id = job(); await run(id, { ...f, limit: 60000 });
  m = mailbox.get(id); assert.match(m.error, /didn't finish/); assert.equal(m.reply, 'half'); console.log('ok timeout keeps partial');
  f = fake(research, { closeAt: 120000 }); id = job(); await run(id, f);
  assert.equal(mailbox.get(id).status, 'answered'); assert.equal(f.info().reopens, 1); console.log('ok tab closed → reopened, still answered');
  f = fake((t) => t < 3000 ? {} : { n: 0, error: 'Something went wrong. Try again.' }); id = job(); await run(id, f);
  assert.match(mailbox.get(id).error, /went wrong/); console.log('ok ChatGPT error bubble');

  f = fake((t) => t < 6000 ? { n: 1, busy: true, text: 'pong' } : { n: 1, busy: true, copied: true, text: 'pong' }); id = job(); await run(id, f);
  assert.equal(mailbox.get(id).status, 'answered', 'Stop button stuck in a hidden tab: reply bar + 30 s unchanged = done'); console.log('ok stuck Stop button');
  assert.equal(asksBack('Here are 5.\n\nWant 10 more?'), true); assert.equal(asksBack('Done. Is it good? Yes.'), false);
  assert.equal(asksBack('x'.repeat(500) + '\n\nWant me to dig into any of these?'), false, 'long answer ending in an offer is not a question back');
  assert.equal(asksBack('Which subreddits?\n\nLinks:\n- r: https://reddit.com'), true);
  console.log('all passed');
})().catch(e => { console.error(e); process.exit(1); });

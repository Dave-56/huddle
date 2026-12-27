// Elsewhere: ChatGPT chats open in your browser (Comet, Chrome or Aside), chats inside a ChatGPT project included. Huddle reads a chat's latest reply and sends text into it,
// so you stop copy-pasting between ChatGPT and your Claude Code sessions. Runs through the browser's own scripting
// (AppleScript + "Allow JavaScript from Apple Events"); nothing leaves this Mac except what you send into the chat.
const { execFile } = require('node:child_process');

const BROWSERS = ['Comet', 'Google Chrome', 'Aside']; // Aside answers the same tab commands as Chrome (its scripting dictionary, checked Dec 2026)
// One row per site: bot = its name, match = what a chat tab's link contains (/dots/ = ChatGPT's Dot agent).
// A site whose page marks each message by role also says how: turn(role) = CSS for one side's messages, label = the
// screen-reader heading its text starts with, done = CSS drawn after a reply only once it has finished.
const SITES = {
  chatgpt: { bot: 'ChatGPT', match: 'chatgpt.com/c/' },
  dot: { bot: 'Dot', match: 'chatgpt.com/dots/' },
  claude: { bot: 'Claude', match: 'claude.ai/chat/' },
  // grok.com (Dec 2026): [data-testid="user-message" | "assistant-message"], text starts "You" / "Grok" on its own line;
  // the reply's action bar (Copy response …) is drawn when it has finished. Draws in a background tab.
  grok: { bot: 'Grok', match: 'grok.com/c/', turn: (role) => `[data-testid="${role}-message"]`, label: '(?:You|Grok)\\s*\\n', done: '[data-testid="response-footer-actions"], button[aria-label="Copy response"]' },
};
// Which site a chat lives on: 'chatgpt' | 'dot' | 'claude' | 'grok'. Saved on chats and on mailbox records (to.site) so the list shows the right mark.
const siteOf = (url) => Object.keys(SITES).find(k => String(url || '').includes(SITES[k].match)) || 'chatgpt';
// Is this tab a chat? A ChatGPT chat inside a project has a longer link: chatgpt.com/g/<project>/c/<id> (the project's
// own page, with no /c/, is not a chat).
const PROJECT_CHAT = /chatgpt\.com\/g\/[^/]+\/c\//;
const isChatUrl = (url) => Object.values(SITES).some(v => String(url || '').includes(v.match)) || PROJECT_CHAT.test(String(url || ''));
// The same test, as AppleScript asks it of a tab `t`.
const TAB_IS_CHAT = [...Object.values(SITES).map(v => `URL of t contains "${v.match}"`), '(URL of t contains "chatgpt.com/g/" and URL of t contains "/c/")'].join(' or ');
// One open tab → the chat Huddle lists.
function chatOf(url, title, app) {
  const site = siteOf(url);
  return { id: 'chat:' + (/\/(?:c|dots|chat)\/([\w~-]+)/.exec(url)?.[1] || url), kind: 'chat', site, name: (title || `${BOT[site]} chat`).replace(/\s*[-|]\s*(ChatGPT|Claude|Grok)$/, ''), url, browser: app };
}
const BOT = Object.fromEntries(Object.entries(SITES).map(([k, v]) => [k, v.bot]));
// Every site's role selector in one CSS list, so one script reads whichever page it runs in.
const ROLE = (role) => [`[data-conversation-role="${role}"]`, `[data-message-author-role="${role}"]`, ...Object.values(SITES).filter(v => v.turn).map(v => v.turn(role))].join(', ');
const ANY_ROLE = [ROLE('user'), ROLE('assistant')].join(', ');
const LABEL = `^\\s*(?:(?:You|ChatGPT) said:\\s*|${Object.values(SITES).filter(v => v.label).map(v => v.label).join('|')})`; // goes inside a page-script regex
const DONE = Object.values(SITES).filter(v => v.done).map(v => v.done).join(', ');

function osa(script, timeout = 15000) {
  return new Promise((resolve, reject) => execFile('osascript', ['-e', script], { timeout }, (e, out, err) => {
    if (e) return reject(new Error(/JavaScript through AppleScript is turned off/.test(err) ? 'JS_OFF' : (err || e.message).trim()));
    resolve(out.replace(/\n$/, ''));
  }));
}
// Browsers are addressed by their id, never by name: macOS can hand a NAME to another app (on the owner's Mac "Comet"
// answered as Aside, so with only Aside open Huddle believed Comet was running and sent its page scripts to the wrong browser).
const IDS = { Comet: 'ai.perplexity.comet', 'Google Chrome': 'com.google.Chrome', Aside: 'at.studio.AsideBrowser' };
const the = (app) => IDS[app] ? `application id "${IDS[app]}"` : `application ${JSON.stringify(String(app))}`;
const running = (app) => osa(`${the(app)} is running`, 4000).then(r => r === 'true').catch(() => false);
const q = (s) => JSON.stringify(String(s)); // safe AppleScript string literal for our own strings

// Which of the browsers Huddle knows are open. Asks macOS, not the browser, so it never raises a permission prompt.
async function openBrowsers() { const out = []; for (const app of BROWSERS) if (await running(app)) out.push(app); return out; }
// Can Huddle control this browser (macOS Automation), and run JavaScript in its pages ("Allow JavaScript from Apple Events")?
// The first call is what makes macOS ask "… wants to control <browser>", so it waits up to two minutes for the answer.
// → { automation: true | false | null, js: true | false | null, why }   null = could not tell (why says what happened)
async function access(app) {
  try { await osa(`tell ${the(app)} to count windows`, 120000); }
  catch (e) { const denied = /-1743|not authori[sz]ed/i.test(e.message); return { automation: denied ? false : null, js: null, why: denied ? 'denied' : e.message }; }
  try {
    const r = await osa(`tell ${the(app)}\n  if (count of windows) is 0 then return "NO_TAB"\n  return execute (active tab of front window) javascript "1+1"\nend tell`);
    return { automation: true, js: r === 'NO_TAB' ? null : true, why: r === 'NO_TAB' ? 'no window' : '' };
  } catch (e) { return { automation: true, js: e.message === 'JS_OFF' ? false : null, why: e.message === 'JS_OFF' ? '' : e.message }; }
}

// [{ id: 'chat:<conversation id>', kind: 'chat', name, url, browser }]
async function list() {
  const out = [];
  for (const app of BROWSERS) {
    if (!(await running(app))) continue;
    let raw;
    try {
      raw = await osa(`set out to ""
tell ${the(app)} to repeat with w in windows
  repeat with t in tabs of w
    if ${TAB_IS_CHAT} then set out to out & (URL of t) & "|||" & (title of t) & linefeed
  end repeat
end repeat
return out`);
    } catch { continue; }
    for (const line of raw.split('\n').filter(Boolean)) {
      const [url, title] = line.split('|||');
      if (!isChatUrl(url)) continue;
      const c = chatOf(url, title, app);
      if (!out.some(x => x.id === c.id)) out.push(c);
    }
  }
  return out;
}

// Run JavaScript inside the chat's tab (the first tab whose URL matches the chat).
// A chat Huddle opened itself carries its tab id (chat.tab) and is found by that, so a brand-new chat (no /c/ link yet) works too.
const hit = (chat) => chat.tab ? `(id of t as text) is ${q(chat.tab)}` : `URL of t contains ${q(chat.id.replace(/^chat:/, ''))}`;
// direct = run it in the chat's own browser, wherever that is (the first-run check asks each browser itself).
async function js(chat, code, { direct = false } = {}) {
  const run = (c) => osa(`tell ${the(c.browser)} to repeat with w in windows
  repeat with t in tabs of w
    if ${hit(c)} then return execute t javascript ${q(code)}
  end repeat
end repeat
return "NO_TAB"`, 20000).catch((e) => { if (e.message === 'JS_OFF') e.browser = c.browser; throw e; });
  if (direct) return run(chat);
  let c = await reach(chat), r = await run(c);
  if (r === 'NO_TAB' && c !== chat) { drop(chat.id); c = await reach(chat); r = await run(c); } // the tab Huddle opened for it was closed: open it once more
  return r;
}

// A chat that sits in a browser Huddle cannot run page scripts in (Aside refuses them, even with its switch clicked: checked
// 12-23) is worked on in a tab of Huddle's own: the chat's link, opened in the background in Comet or Chrome. A chat lives in
// the account, not in a browser, so it is the same chat. One such tab per chat, reused, and closed two minutes after its last use.
// Not checked: whether the tab you still have open in the other browser shows a message Huddle sent before you reload it.
const moved = new Map(); // chat id → { chat: the chat in Huddle's own tab, timer }
const IDLE = 2 * 60000;
function drop(id, close = false) {
  const m = moved.get(id); if (!m) return;
  clearTimeout(m.timer); moved.delete(id);
  if (close) m.close(m.chat).catch(() => {});
}
// The chat to run page scripts in: the chat itself, or its stand-in tab. open / close = how a tab is opened and closed, so a test can stand in.
async function reach(chat, { open = openTab, close = closeTab, idle = IDLE } = {}) {
  if (!chat || chat.tab || !chat.url || OPENS.includes(chat.browser)) return chat;
  let m = moved.get(chat.id);
  if (!m) {
    let tab;
    try { tab = await open(chat.url); }
    catch (e) { throw new Error(String(e.message).replace(/ChatGPT/g, BOT[chat.site] || 'ChatGPT')); } // openTab speaks of ChatGPT; say the chat's own site
    m = { chat: { ...chat, tab: tab.tab, browser: tab.browser, from: chat.browser }, close };
    moved.set(chat.id, m);
  }
  clearTimeout(m.timer);
  m.timer = setTimeout(() => drop(chat.id, true), idle); m.timer.unref?.();
  return m.chat;
}
// What to tell the user when a browser has page scripts switched off, naming the browser it happened in.
const jsOffHelp = (browser) => `In ${browser || 'Comet'}: View → Developer → Allow JavaScript from Apple Events. Then try again.`;
const plain = (e) => e.message === 'JS_OFF' ? jsOffHelp(e.browser) : e.message;

// ChatGPT's page (Dec 2026): each turn has an <h4 data-conversation-role="user|assistant"> ("You said:" / "ChatGPT said:")
// with the message beside it; the box is a ProseMirror editor. Older markup kept as a fallback.
// The message box = the editable box that sits with the composer's own buttons (Dictate / Voice / model picker).
// ChatGPT also makes old messages editable (ProseMirror), so "the first editable box" can be a message far up the chat.
const PICK = `(() => {
  const old = document.querySelector('#prompt-textarea'); if (old && old.tagName === 'TEXTAREA') return old;
  const eds = [...document.querySelectorAll('#prompt-textarea, .ProseMirror[contenteditable="true"]')];
  // Claude.ai: same trap (old messages can be editable); its box is the one beside "Send message".
  const near = (x) => { let c = x; for (let k = 0; k < 9 && c; k++) { c = c.parentElement; if (c && c.querySelector('button[aria-label="Dictate"], button[aria-label="Start Voice"], button[aria-label^="Select ChatGPT model"], [data-testid="send-button"], #composer-submit-button, button[aria-label="Send message"]')) return true; } return false; };
  if (location.hostname === 'claude.ai') return eds.find(near) || (eds.length === 1 ? eds[0] : null); // new chat: Send isn't drawn until you type
  return eds.find(near) || eds[eds.length - 1] || null;
})()`;
// Dot (/dots/) has no roles: <article class="message-row"> rows, yours have .self, and one reply spans several rows.
const DOT_ROWS = `[...document.querySelectorAll('article.message-row')]`;
const TURN = (role) => `(() => { const a = [...document.querySelectorAll('${ROLE(role)}')];
  if (!a.length) { const rows = ${DOT_ROWS}; if (!rows.length) return null; let i = rows.length - 1;
    if ('${role}' === 'user') { while (i >= 0 && !rows[i].classList.contains('self')) i--; return i < 0 ? null : rows[i].innerText; }
    const out = []; while (i >= 0 && !rows[i].classList.contains('self')) out.unshift(rows[i--].innerText.trim()); return out.filter(Boolean).join('\\n\\n') || null; }
  const el = a[a.length - 1]; return (el.tagName.startsWith('H') ? el.parentElement : el).innerText.replace(/${LABEL}/, ''); })()`;
// For Dot, "how many replies" = how many of your messages have rows after them (a new reply = one more).
const COUNT = (role) => `(() => { const n = document.querySelectorAll('${ROLE(role)}').length; if (n) return n;
  const rows = ${DOT_ROWS}; let c = 0; rows.forEach((r, i) => { const me = r.classList.contains('self'); if ('${role}' === 'user' ? me : (!me && (i === 0 || rows[i - 1].classList.contains('self')))) c++; }); return c; })()`;
// Still writing: a Stop button, or (sites that draw a bar under a finished reply) no such bar after the newest reply yet.
const BUSY = `(() => { if (document.querySelector('[data-testid="stop-button"], button[aria-label^="Stop" i]')) return true;
  const last = [...document.querySelectorAll('${Object.values(SITES).filter(v => v.done).map(v => v.turn('assistant')).join(', ')}')].pop(); if (!last) return false;
  const bar = [...document.querySelectorAll('${DONE}')].pop(); return !(bar && (last.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING)); })()`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const gone = (chat) => new Error(`"${chat.name}" isn't open in ${chat.browser} any more.`);

// ---- Claude.ai: claude.ai doesn't draw messages in a background tab, so its messages are read from its own web API,
// from inside the page (your logged-in session, read only). The composer IS drawn, so sending still types into it.
// Each message: { me, text, done } — done = Claude's reply has a stop_reason. Tools that published an artifact are named,
// because the artifact itself isn't in the text ("(Claude made an artifact: <title>; it is not included)").
const isClaude = (chat) => chat.site === 'claude' || /claude\.ai/.test(chat.url || '');
// tree=True returns EVERY branch (edited prompts, retries): keep only the live thread, from current_leaf_message_uuid up
// through parent_message_uuid. Each read uses its own window slot (a forward and a handoff can read the same tab at once).
const CLAUDE_FETCH = (conv, k) => `(() => { const k = ${JSON.stringify(k)}; window[k] = 'WAIT'; const org = (document.cookie.match(/lastActiveOrg=([^;]+)/) || [])[1];
  if (!org) { window[k] = 'ERR signed out'; return 'started'; }
  fetch('/api/organizations/' + org + '/chat_conversations/' + ${JSON.stringify(conv)} + '?tree=True&rendering_mode=messages&render_all_tools=true', { credentials: 'include' })
    .then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))).then(j => {
      const all = j.chat_messages || [], by = new Map(all.map(m => [m.uuid, m])); let live = [];
      for (let m = by.get(j.current_leaf_message_uuid), n = 0; m && n < 5000; m = by.get(m.parent_message_uuid), n++) live.unshift(m);
      if (!live.length) live = all; // no leaf given: fall back to the list as sent
      const msgs = live.map(m => { const c = m.content || [];
        const arts = c.filter(b => b.type === 'tool_use' && /artifact|publish/i.test(b.name || '') && !/guide|read|list|get_/i.test(b.name || '')).map(b => (b.input && b.input.title) || '');
        const titles = [...new Set(arts.filter(Boolean))];
        const text = c.filter(b => b.type === 'text').map(b => b.text).join('\\n\\n').trim() || m.text || '';
        return { me: m.sender === 'human', text: m.sender === 'human' ? text : text + (arts.length ? '\\n\\n(' + (titles.length ? 'Claude made an artifact: ' + titles.join(', ') : 'Claude made or updated an artifact') + '; it is not included)' : ''), done: m.sender === 'human' || !!m.stop_reason, at: m.created_at || '' }; });
      window[k] = JSON.stringify({ name: j.name || '', branches: all.length - live.length, newest: all.map(m => m.created_at || '').sort().pop() || '', msgs }); }).catch(e => { window[k] = 'ERR ' + e.message; });
  return 'started'; })()`;
async function claudeMsgs(chat) {
  chat = await reach(chat); // a chat that sits in Aside is read in Huddle's own tab; a sign-in message then names that browser
  const conv = /\/chat\/([0-9a-f-]{36})/.exec(await url(chat))?.[1];
  if (!conv) return { name: '', msgs: [] }; // a new chat before its first message
  const k = '__huddle_' + Math.random().toString(36).slice(2);
  const s = await js(chat, CLAUDE_FETCH(conv, k));
  if (s === 'NO_TAB') throw gone(chat);
  try {
    for (let n = 0; n < 30; n++) {
      await sleep(300);
      const r = await js(chat, `window[${JSON.stringify(k)}]`);
      if (r === 'WAIT' || r === 'missing value' || !r) continue;
      if (r.startsWith('ERR')) throw new Error(/signed out|HTTP 40[13]/.test(r) ? 'Claude.ai is signed out in ' + chat.browser + '. Sign in there and try again.' : `Couldn't read "${chat.name}" (${r.slice(4)}).`);
      return JSON.parse(r);
    }
    throw new Error(`Couldn't read "${chat.name}" (claude.ai didn't answer).`);
  } finally { js(chat, `delete window[${JSON.stringify(k)}]`).catch(() => {}); }
}
const lastOf = (msgs, me) => msgs.filter(m => m.me === me).pop() || null;

// The chat's latest reply, as plain text.
async function lastReply(chat) {
  if (isClaude(chat)) {
    const r = lastOf((await claudeMsgs(chat)).msgs, false);
    if (!r || !r.text) throw new Error(`"${chat.name}" has no Claude reply yet.`);
    return r.text;
  }
  await ready(chat);
  const r = await js(chat, `${TURN('assistant')} || 'NO_REPLY'`);
  if (r === 'NO_TAB') throw gone(chat);
  if (r === 'NO_REPLY' || !r.trim()) throw new Error(`"${chat.name}" has no ${BOT[chat.site] || 'ChatGPT'} reply yet.`);
  return r.trim();
}

// A background tab Comet hasn't drawn yet has no message box. Show it (then put your tab back) and wait.
async function ready(chat) {
  chat = await reach(chat);
  if ((await js(chat, `!!${PICK}`)) === 'true') return;
  await osa(`tell ${the(chat.browser)} to repeat with w in windows
  set i to 0
  repeat with t in tabs of w
    set i to i + 1
    if ${hit(chat)} then
      set was to active tab index of w
      set active tab index of w to i
      delay 2
      set active tab index of w to was
      return
    end if
  end repeat
end repeat`, 20000).catch(() => {});
  for (let k = 0; k < 10; k++) { if ((await js(chat, `!!${PICK}`)) === 'true') return; await sleep(500); }
  throw new Error(`Couldn't find the message box in "${chat.name}". Click the tab once, then try again.`);
}

// Type text into the chat and press send, then check it really arrived as your newest message.
async function send(chat, text) {
  await ready(chat);
  const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
  const mine = async () => isClaude(chat) ? (lastOf((await claudeMsgs(chat)).msgs, true)?.text || '') : await js(chat, TURN('user'));
  // How many messages of yours the chat holds. Sending the same words twice ("yes", "continue") leaves the newest text
  // unchanged, so arrival is also read from this count going up.
  const count = async () => isClaude(chat) ? (await claudeMsgs(chat)).msgs.filter(m => m.me).length : Number(await js(chat, COUNT('user'))) || 0;
  const before = norm(await mine()), had = await count().catch(() => 0);
  // An unsent draft may already sit in the box (ChatGPT restores one in a new chat). Select it first, so the text REPLACES it
  // instead of being added to it; the editor needs a moment to notice the selection.
  const draft = await js(chat, `(() => { const b = ${PICK}; if (!b) return 'NO_BOX'; b.focus(); if (b.tagName === 'TEXTAREA' || !(b.innerText || '').trim()) return 'EMPTY';
    const r = document.createRange(); r.selectNodeContents(b); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return 'DRAFT'; })()`);
  if (draft === 'NO_TAB') throw gone(chat);
  if (draft === 'DRAFT') await sleep(400);
  const put = await js(chat, `(() => { const b = ${PICK}; if (!b) return 'NO_BOX'; b.focus();
    if (b.tagName === 'TEXTAREA') { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(b, ${JSON.stringify(text)}); b.dispatchEvent(new Event('input', { bubbles: true })); }
    else { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); b.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }
    return 'OK'; })()`);
  if (put === 'NO_TAB') throw gone(chat);
  if (put !== 'OK') throw new Error(`Couldn't find the message box in "${chat.name}".`);
  const head = norm(text).slice(0, 40);
  if (draft === 'DRAFT') { // never send a mix of the old draft and this text
    await sleep(300);
    const inBox = norm(await js(chat, `(() => { const b = ${PICK}; return b ? (b.value || b.innerText || '') : ''; })()`));
    if (!inBox.startsWith(head)) throw new Error(`"${chat.name}" already has unsent text in its message box and I couldn't replace it. Clear the box there, then try again.`);
  }
  let clicked = false;
  for (let k = 0; k < 30 && !clicked; k++) { // wait for the send button, like a person would
    clicked = (await js(chat, `(() => { const s = document.querySelector('[data-testid="send-button"], #composer-submit-button, button[aria-label^="Send" i]'); if (s && !s.disabled) { s.click(); return 'CLICKED'; } return 'WAIT'; })()`)) === 'CLICKED';
    if (!clicked) await sleep(200);
  }
  if (!clicked) { // the button didn't light up (tab in the background, or ChatGPT changed it): press Enter in the box, like a person
    await js(chat, `(() => { const b = ${PICK}; if (!b) return; b.focus(); for (const type of ['keydown', 'keypress', 'keyup']) b.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })); })()`);
    await sleep(800);
    clicked = (await js(chat, `(() => { const b = ${PICK}; return b && !(b.value || b.innerText || '').trim() ? 'EMPTY' : 'FULL'; })()`)) === 'EMPTY';
  }
  if (!clicked) throw new Error(`The text is in "${chat.name}" but it didn't send. Press Enter there.`);
  for (let k = 0; k < 20; k++) { // arrived = your newest message is now this text, and it is new (different words, or one more message of yours)
    await sleep(500);
    const last = norm(await mine().catch(() => ''));
    if (last.startsWith(head) && (last !== before || (await count().catch(() => 0)) > had)) return true;
  }
  throw new Error(`Sent to "${chat.name}" but couldn't confirm it arrived. Check the chat.`);
}

// Send, then wait for ChatGPT's NEW reply to finish (it streams: done = a new reply that stops changing and no stop button).
async function ask(chat, text, { timeout = 5 * 60000, sent = () => {} } = {}) { // sent() = the text is in the chat; the wait for the reply starts
  if (isClaude(chat)) { // done = a new Claude reply with a stop_reason, unchanged for one more look
    const before = (await claudeMsgs(chat)).msgs.filter(m => !m.me).length;
    await send(chat, text); sent();
    const end = Date.now() + timeout; let prev = null;
    let fails = 0;
    while (Date.now() < end) {
      await sleep(3500);
      let ms;
      try { ms = (await claudeMsgs(chat)).msgs; fails = 0; }
      catch (e) { if (++fails >= 4 || /signed out|isn't open/.test(e.message)) throw e; continue; } // a blip or a reload: try again
      const r = lastOf(ms, false);
      if (ms.filter(m => !m.me).length <= before || !r?.done) { prev = null; continue; }
      if (r.text === prev) return r.text;
      prev = r.text;
    }
    throw new Error(`"${chat.name}" didn't finish answering in time.`);
  }
  await ready(chat);
  const before = Number(await js(chat, COUNT('assistant'))) || 0;
  await send(chat, text); sent();
  const end = Date.now() + timeout;
  let prev = '', same = 0;
  while (Date.now() < end) {
    await sleep(1500);
    const n = Number(await js(chat, COUNT('assistant'))) || 0;
    if (n <= before) continue;
    const busy = (await js(chat, BUSY)) === 'true';
    const cur = (await js(chat, `${TURN('assistant')} || ''`)) || '';
    same = cur && cur === prev && !busy ? same + 1 : 0;
    prev = cur;
    if (same >= 2) return cur.trim();
  }
  throw new Error(`"${chat.name}" didn't finish answering in time.`);
}

// What Huddle asks a chat / Dot before handing its job to Claude Code. Covers the cases the chat text misses:
// a browser only the agent could see, accounts, files it made, half-done steps. "none" keeps it honest when a case doesn't apply.
const HANDOFF_ASK = `I'm handing this job to another assistant that can't see your browser, your files or your tools. Write a handoff report so it can pick up exactly where you are. Plain text, these headings, write "none" under any that doesn't apply, never guess:

1. BROWSER: did you use a browser for this? If not, say "No browser used." If yes: the site and exact page/step you're on, and EVERY field on the form with the exact value in it. Mark each one SAVED (the site kept it) or TYPED ONLY (not saved yet).
2. ACCOUNTS: which login or email you used, codes already verified, anything that needs the user to sign in again.
3. FILES: every file you uploaded, converted or made (name, format, size limits the site wants) and whether the site accepted it.
4. STUCK: errors you hit (exact text), approvals still waiting, and what you were in the middle of doing.
5. USER'S CHOICES: decisions or details the user gave you that aren't on the form yet.
6. NEXT: the steps left, in order.`;

// Scroll each blank message into view so the page draws it (Dot loads old messages lazily), then go back to the bottom.
async function loadAll(chat) {
  for (let k = 0; k < 8; k++) {
    const left = Number(await js(chat, `(() => { const e = [...document.querySelectorAll('article.message-row, ${ANY_ROLE}')].filter(a => !a.innerText.trim()); if (e[0]) e[0].scrollIntoView({ block: 'center' }); return e.length; })()`)) || 0;
    if (!left) break;
    await sleep(700);
  }
  await js(chat, `(() => { const a = [...document.querySelectorAll('article.message-row, ${ANY_ROLE}')].pop(); if (a) a.scrollIntoView({ block: 'end' }); return 1; })()`);
}

// The whole conversation as plain text ("You: …" / "ChatGPT: …"), plus every link in it, newest last.
// ChatGPT chats: [data-conversation-role] turns. Dot (/dots/): <article class="message-row [self]">.
async function transcript(chat, { max = 24000 } = {}) {
  if (isClaude(chat)) {
    const { msgs } = await claudeMsgs(chat);
    let text = msgs.map(m => (m.me ? 'You: ' : 'Claude: ') + m.text).join('\n\n');
    if (text.length > max) text = '…(earlier messages cut)…\n\n' + text.slice(-max);
    return { bot: 'Claude', url: await url(chat), text, links: [...new Set(msgs.flatMap(m => m.text.match(/https?:\/\/[^\s)\]]+/g) || []))] };
  }
  await loadAll(chat).catch(() => {});
  const r = await js(chat, `(() => {
    const who = chat => chat;
    let rows = [...document.querySelectorAll('${ANY_ROLE}')].map(el => ({ me: el.matches('${ROLE('user')}'), el: el.tagName.startsWith('H') ? el.parentElement : el }));
    if (!rows.length) rows = [...document.querySelectorAll('article.message-row')].map(el => ({ me: el.classList.contains('self'), el }));
    const bot = location.hostname === 'grok.com' ? 'Grok' : location.pathname.startsWith('/dots/') ? 'Dot' : 'ChatGPT';
    const lines = rows.map(({ me, el }) => { const t = el.innerText.replace(/${LABEL}/, '').replace(/\\n{3,}/g, '\\n\\n').trim(); return t ? (me ? 'You: ' : bot + ': ') + t : ''; }).filter(Boolean);
    const links = [...new Set(rows.flatMap(({ el }) => [...el.querySelectorAll('a[href^="http"]')].map(a => a.href)))];
    return JSON.stringify({ bot, url: location.href, lines, links });
  })()`);
  if (r === 'NO_TAB') throw gone(chat);
  const j = JSON.parse(r);
  let text = j.lines.join('\n\n');
  if (text.length > max) text = '…(earlier messages cut)…\n\n' + text.slice(-max);
  return { bot: j.bot, url: j.url, text, links: j.links };
}

// Find an open ChatGPT chat by id (members are saved with their id; the tab may have moved browsers).
async function byId(id) { return (await list()).find(c => c.id === id) || null; }

// ---- chats Huddle opens itself (a Claude Code session asks ChatGPT) ----
const HOME = 'https://chatgpt.com/';
// Comet first; if no browser is running, start Comet hidden and give it a moment.
// Aside is left out here: it refuses page scripts (checked 12-23, even with its "Allow JavaScript from Apple Events" clicked),
// so a tab Huddle opens there cannot be read. Your chats live in your ChatGPT account, not in a browser, so Comet reads them all the same.
const OPENS = BROWSERS.filter(b => b !== 'Aside');
async function browser() {
  for (const app of OPENS) if (await running(app)) return app;
  await new Promise(r => execFile('open', ['-g', '-b', IDS.Comet], () => r()));
  for (let k = 0; k < 10; k++) { await sleep(1000); if (await running('Comet')) { await sleep(3000); return 'Comet'; } }
  throw new Error("Comet isn't open. Open Comet (signed in to ChatGPT) and try again.");
}
// Open a link in a new BACKGROUND tab of the front window (your tab stays in front). Returns a chat found by tab id.
async function openTab(link = HOME) {
  const app = await browser();
  const tab = await osa(`tell ${the(app)}
  if (count of windows) is 0 then make new window
  set w to front window
  set was to active tab index of w
  set t to make new tab at end of tabs of w with properties {URL:${q(link)}}
  set active tab index of w to was
  return id of t as text
end tell`);
  const chat = { id: 'tab:' + tab, tab, browser: app, name: 'ChatGPT', url: link };
  for (let k = 0; k < 40; k++) { // wait for the page (signed out = a login page with no message box)
    await sleep(500);
    const s = await js(chat, `document.readyState + '|' + !!${PICK} + '|' + !!document.querySelector('[data-testid="login-button"]')`).catch(() => '');
    if (s === 'NO_TAB') throw gone(chat);
    const [rs, box, login] = s.split('|');
    if (rs === 'complete' && box === 'true') return chat;
    if (rs === 'complete' && login === 'true' && k > 6) throw new Error(`ChatGPT is signed out in ${app}. Sign in to ChatGPT there and try again.`);
  }
  throw new Error(`ChatGPT didn't load in ${app}. Check the new tab.`);
}
const newChat = () => openTab(HOME);
// Close a tab Huddle opened itself, and quit a browser Huddle started itself (pipe/history.js).
const closeTab = (chat) => osa(`tell ${the(chat.browser)} to repeat with w in windows
  repeat with t in tabs of w
    if ${hit(chat)} then
      close t
      return "ok"
    end if
  end repeat
end repeat
return "NO_TAB"`);
const quit = (app) => osa(`tell ${the(app)} to quit`);
// The tab's current link (a new chat gets its /c/<id> link after the first message).
async function url(chat) {
  chat = await reach(chat);
  const u = await osa(`tell ${the(chat.browser)} to repeat with w in windows
  repeat with t in tabs of w
    if ${hit(chat)} then return URL of t
  end repeat
end repeat
return "NO_TAB"`);
  if (u === 'NO_TAB') throw gone(chat);
  return u;
}
// A real conversation id (hex, e.g. /c/6b1839b5-…). A new chat first shows a temporary /c/local-chatgpt%3A… link: not a link yet.
const convOf = (link) => /\/(?:c|dots)\/([0-9a-f]{8}-[\w~-]+)/.exec(link || '')?.[1] || null;
// A chat by its link or id: the open tab if there is one, else reopened in a background tab.
async function reopen(link) {
  const conv = convOf(link) || String(link).replace(/^chat:/, '');
  const open = (await list()).find(c => c.id === 'chat:' + conv);
  if (open) return open;
  return { ...(await openTab(`${HOME}c/${conv}`)), name: 'ChatGPT' };
}
// One look at the page for "is it done yet": newest reply, still working or not, and trouble signs.
// Done (decided by the caller) = a NEW reply + no Stop button + no thinking/searching line + its Copy button drawn + 10 s unchanged.
const STATE = `(() => {
  const turns = [...document.querySelectorAll('[data-conversation-role="assistant"], [data-message-author-role="assistant"]')];
  const users = document.querySelectorAll('[data-conversation-role="user"], [data-message-author-role="user"]').length;
  const lastEl = turns[turns.length - 1]; const el = lastEl && (lastEl.tagName.startsWith('H') ? lastEl.parentElement : lastEl);
  // innerText drops link addresses, and links are the point of research: list them after the reply.
  // Read only: never touch ChatGPT's own page (it is React, and may still be writing this reply).
  // A hidden tab can hand back innerText with no line breaks ("ChatGPTChange Nairobi…", tables run together). Then rebuild
  // it from the reply's own blocks (paragraphs, list items, table rows), reading only the message body, not its label.
  const plain = (n) => { const out = []; const walk = (x) => { for (const c of x.childNodes) {
      if (c.nodeType === 3) { out.push(c.textContent); continue; } if (c.nodeType !== 1 || /^(BUTTON|svg|STYLE|SCRIPT|H4)$/.test(c.tagName) || c.matches('.sr-only')) continue;
      const t = c.tagName, block = /^(P|DIV|LI|H[1-6]|TR|PRE|BLOCKQUOTE|UL|OL|TABLE)$/.test(t);
      if (t === 'BR') { out.push('\\n'); continue; } out.push(t === 'LI' ? '\\n- ' : block ? '\\n' : (t === 'TD' || t === 'TH') ? ' | ' : ''); walk(c); if (block) out.push('\\n'); } };
    walk(n); return out.join('').replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim(); };
  const raw = el ? el.innerText : '';
  const body = !el ? '' : (raw.includes('\\n') || raw.length < 200 ? raw : plain(el.querySelector('.markdown') || el)).replace(/^\\s*ChatGPT said:\\s*/, '').trim();
  const seen = new Set(), links = el ? [...el.querySelectorAll('a[href^="http"]')].filter(a => !seen.has(a.href) && seen.add(a.href)).map(a => '- ' + (a.textContent.trim() || 'link') + ': ' + a.href) : [];
  const text = body && links.length ? body + '\\n\\nLinks:\\n' + links.join('\\n') : body;
  // ChatGPT draws the reply's bar ("Copy" + "More actions") only when it's finished. "Copy message" is on YOUR message,
  // "Copy table" is inside the reply. Finished = the page's last such button comes AFTER the newest reply.
  const bar = [...document.querySelectorAll('button[aria-label="Copy"], button[aria-label="More actions"], [data-testid="copy-turn-action-button"]')].pop();
  const copied = !!(lastEl && bar && (lastEl.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING));
  const busy = !!document.querySelector('[data-testid="stop-button"], button[aria-label^="Stop" i]');
  const think = [...document.querySelectorAll('.loading-shimmer, [class*="shimmer"]')].map(x => (x.innerText || '').trim()).filter(Boolean).pop() || '';
  // Limit banners live outside the messages: leave the conversation out, so a reply quoting "you've hit your limit" doesn't count.
  let page = document.body.innerText;
  for (const t of [...document.querySelectorAll('[data-conversation-role], [data-message-author-role]')].map(x => (x.tagName.startsWith('H') ? x.parentElement : x).innerText).filter(Boolean)) page = page.split(t).join('');
  const limit = (/You['’]ve (?:hit|reached) [^.\\n]*limit[^\\n]*/i.exec(page) || [])[0] || '';
  const error = [...document.querySelectorAll('.text-token-text-error, [role="alert"]')].map(x => x.innerText.trim()).filter(t => /went wrong|error|network/i.test(t)).pop() || '';
  const login = !!document.querySelector('[data-testid="login-button"]') && !users;
  return JSON.stringify({ n: turns.length, users, text, copied, busy, think: think.slice(0, 60), limit, error: error.slice(0, 200), login, url: location.href, title: document.title });
})()`;
async function state(chat) {
  const r = await js(chat, STATE);
  if (r === 'NO_TAB') throw gone(chat);
  return JSON.parse(r);
}

module.exports = { IDS, the, OPENS, reach, jsOffHelp, plain, openTab, closeTab, quit, isChatUrl, chatOf, TAB_IS_CHAT, BROWSERS, openBrowsers, access, SITES, BOT, newChat, reopen, url, state, convOf, transcript, HANDOFF_ASK, list, lastReply, send, ask, byId, js, siteOf, openTab, claudeMsgs };

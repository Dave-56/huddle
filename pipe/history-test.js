// ChatGPT history: found by topic and read in full through one hidden tab. A made-up browser and a made-up ChatGPT:
// the real page scripts run here against a stand-in for the site, so no browser is touched.   node pipe/history-test.js
const vm = require('node:vm');
const history = require('./history');
let n = 0, fails = 0;
const ok = (name, pass, extra) => { n++; if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };

// The stand-in site
const calls = []; let signedIn = true, status = 200;
const node = (id, parent, role, text, extra = {}) => [id, { id, parent, message: role && { author: { role }, content: { content_type: 'text', parts: [text] }, metadata: {}, ...extra } }];
const CHAT = { title: 'Researching Multiplayer', current_node: 'e', mapping: Object.fromEntries([
  node('root', null, null), node('a', 'root', 'system', 'be nice'), node('b', 'a', 'user', 'what is multiplayer ai?'),
  node('x', 'b', 'assistant', 'an answer you threw away'), // another branch: not on the way up from the newest message
  node('c', 'b', 'assistant', 'search("multiplayer")', { recipient: 'web' }), node('d', 'c', 'tool', 'results'),
  node('e', 'd', 'assistant', 'Many people, one AI room.' + 'x'.repeat(12000)),
]) };
const site = async (url, o = {}) => {
  calls.push({ url, auth: o.headers?.Authorization || '', method: o.method || 'GET', body: o.body });
  const json = (j, s = 200) => ({ ok: s < 400, status: s, json: async () => j });
  if (url === '/api/auth/session') return json(signedIn ? { accessToken: 'SECRET-TOKEN' } : {});
  if (status !== 200) return json({}, status);
  if (url.startsWith('/backend-api/conversations/search')) return json({ cursor: 'more', items: [
    { id: 'c-1', title: 'Researching Multiplayer', update_time: 1798000000, snippet: 'one   AI\nroom', gizmo_id: 'g-p-1' },
    { id: 'c-1', title: 'Researching Multiplayer', update_time: 1798000000, snippet: 'a second hit in the same chat' },
    { conversation_id: 'c-2', title: '', create_time: '2026-10-31T10:00:00Z' }] });
  if (url === '/backend-api/conversation/c-1') return json(CHAT);
  return json({}, 404);
};
// The stand-in browser
const page = vm.createContext({ window: {}, fetch: site, encodeURIComponent });
const log = []; let open = ['Aside'];
const io = { tick: 5, idle: 40, OPENS: ['Comet', 'Google Chrome'],
  openBrowsers: async () => open, openTab: async (link) => { log.push('open ' + link); return { tab: '7', browser: 'Comet' }; },
  js: async (t, code) => { const r = vm.runInContext(code, page); return r === undefined ? 'missing value' : String(r); },
  closeTab: async () => { log.push('close'); }, quit: async (b) => { log.push('quit ' + b); } };

(async () => {
  const found = await history.find('multiplayer "ai"', { io });
  ok('find: one row per chat, newest facts kept, in plain shape', found.length === 2 && found[0].id === 'c-1' && found[0].title === 'Researching Multiplayer' && found[0].when === '2026-12-23' && found[0].snippet === 'one AI room' && found[0].project === true, found);
  ok('a chat with no title still has a name; a text date works too', found[1].title === 'Untitled chat' && found[1].when === '2026-10-31' && found[1].project === false, found[1]);
  ok('it asked ChatGPT\'s own search, with your words safely in the link', calls[1].url === '/backend-api/conversations/search?query=multiplayer%20%22ai%22' && calls[1].auth === 'Bearer SECRET-TOKEN', calls[1]);
  ok('the sign-in token never comes back out of the page', !JSON.stringify(found).includes('SECRET') && !Object.values(page.window).some(v => String(v).includes('SECRET')));

  const c = await history.read('c-1', { io });
  ok('read: the live conversation only (no system, tool call, tool result or thrown-away branch)', c.name === 'Researching Multiplayer' && c.messages === 2 && /^2 messages\./.test(c.text) && c.text.includes('You: what is multiplayer ai?') && c.text.includes('It: Many people, one AI room.') && !/threw away|be nice|results|search\(/.test(c.text), c.text.slice(0, 200));
  ok('one huge message is cut in the middle, not dropped', /characters left out/.test(c.text) && c.text.length < 12000, c.text.length);
  ok('one tab did both; your browser was not asked to open anything twice', log.join() === 'open https://chatgpt.com/', log);
  ok('nothing is left behind in the page', Object.keys(page.window).length === 0, Object.keys(page.window));

  await new Promise(r => setTimeout(r, 120));
  ok('a moment after the last read the tab is closed; Comet was not open before, so it is quit again', log.join() === 'open https://chatgpt.com/,close,quit Comet', log);

  open = ['Comet']; log.length = 0;
  await history.find('x', { io }); await history.close(io);
  ok('Comet was already open: its tab is closed, Comet is left running', log.join() === 'open https://chatgpt.com/,close', log);

  const fail = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } finally { await history.close(io); } };
  signedIn = false;
  ok('signed out: says so in plain words', await fail(() => history.find('x', { io })) === 'ChatGPT is signed out in Comet. Sign in to ChatGPT there and try again.');
  signedIn = true; status = 500;
  ok('ChatGPT changed or broke: says so, does not pretend there are no chats', /^ChatGPT did not answer \(HTTP 500\)/.test(await fail(() => history.find('x', { io }))));
  status = 200;
  ok('no chat with that id: says so', await fail(() => history.read('nope', { io })) === 'ChatGPT has no chat with that id.');
  ok('an id that is not an id never reaches the page', await fail(() => history.read("x'); alert(1)//", { io })) === 'That is not a ChatGPT chat id.');
  ok('only reads: every call was a plain GET', calls.length > 5 && calls.every(c => c.method === 'GET' && c.body === undefined));
  console.log(fails ? `\n${fails} of ${n} FAILED` : `\n${n} checks passed`);
  process.exit(fails ? 1 : 0);
})();

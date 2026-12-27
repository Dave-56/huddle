// node pipe/elsewhere-test.js : which browser tabs count as a chat, and how one is listed. No browser is touched.
const assert = require('node:assert');
const ew = require('./elsewhere');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const PROJECT = 'https://chatgpt.com/g/g-p-6b24624418888191bfed6beba28ead2e-multiplayer/c/6b246252-f808-83e8-9b16-f71a744075af';

ok('a plain ChatGPT chat, a Dot page, a Claude.ai chat and a Grok chat are chats', ['https://chatgpt.com/c/6b1839b5-8658-83e8', 'https://chatgpt.com/dots/abc', 'https://claude.ai/chat/1234', 'https://grok.com/c/9f'].every(ew.isChatUrl));
ok('a ChatGPT chat inside a project is a chat', ew.isChatUrl(PROJECT));
ok('the project\'s own page, ChatGPT\'s home page, a custom GPT\'s start page and other sites are not', !['https://chatgpt.com/g/g-p-6b24624418888191bfed6beba28ead2e-multiplayer/project', 'https://chatgpt.com/', 'https://chatgpt.com/g/g-abc-writer', 'https://example.com/g/x/c/1', ''].some(ew.isChatUrl));
const c = ew.chatOf(PROJECT, 'Researching Multiplayer - ChatGPT', 'Aside');
ok('a project chat is listed by its conversation id, with its own name, as ChatGPT, in the browser it is open in', c.id === 'chat:6b246252-f808-83e8-9b16-f71a744075af' && c.name === 'Researching Multiplayer' && c.site === 'chatgpt' && c.browser === 'Aside' && c.kind === 'chat' && c.url === PROJECT, c);
ok('its id is the same one Huddle uses to find the tab again and to reopen it', ew.convOf(PROJECT) === '6b246252-f808-83e8-9b16-f71a744075af');
const plain = ew.chatOf('https://chatgpt.com/c/6b1839b5-8658-83e8', 'Reddit QA Research | ChatGPT', 'Comet');
ok('a plain chat is listed as before', plain.id === 'chat:6b1839b5-8658-83e8' && plain.name === 'Reddit QA Research' && plain.site === 'chatgpt', plain);
ok('a Claude.ai chat keeps its site', ew.chatOf('https://claude.ai/chat/1234', 'Pricing - Claude', 'Comet').site === 'claude');
ok('the browser is asked the same question: plain chats, and project chats', /URL of t contains "chatgpt\.com\/c\/"/.test(ew.TAB_IS_CHAT) && /\(URL of t contains "chatgpt\.com\/g\/" and URL of t contains "\/c\/"\)/.test(ew.TAB_IS_CHAT), ew.TAB_IS_CHAT);
ok('every browser is addressed by its id, not its name (a name can point at another app)', ew.BROWSERS.every(b => /^application id "[\w.]+"$/.test(ew.the(b))) && ew.the('Comet') === 'application id "ai.perplexity.comet"' && ew.the('Aside') !== ew.the('Comet'), ew.BROWSERS.map(ew.the));
ok('no script in the file still talks to a browser by name', !/tell application "\$\{/.test(require('node:fs').readFileSync(require.resolve('./elsewhere'), 'utf8')));
ok('tabs Huddle opens itself go to Comet or Chrome, never Aside (it refuses page scripts)', ew.OPENS.join() === 'Comet,Google Chrome');
ok('Aside is one of the browsers Huddle looks in; Comet is still first', ew.BROWSERS.join() === 'Comet,Google Chrome,Aside');
// A chat that sits in Aside is worked on in a tab Huddle opens itself, in Comet or Chrome. No browser is touched: `open` stands in.
(async () => {
  const opened = [], closed = [], close = async (c) => { closed.push(c.tab); }, open = async (link) => { opened.push(link); return { id: 'tab:77', tab: '77', browser: 'Comet', name: 'ChatGPT', url: link }; };
  const inComet = ew.chatOf('https://chatgpt.com/c/6b1839b5-8658-83e8', 'Pricing - ChatGPT', 'Comet');
  ok('a chat open in Comet is used where it is', await ew.reach(inComet, { open }) === inComet && !opened.length);
  const own = { id: 'tab:5', tab: '5', browser: 'Comet', name: 'ChatGPT', url: 'https://chatgpt.com/' };
  ok('a tab Huddle opened itself is used as it is', await ew.reach(own, { open }) === own && !opened.length);
  const inAside = ew.chatOf(PROJECT, 'Researching Multiplayer - ChatGPT', 'Aside');
  const r = await ew.reach(inAside, { open, close, idle: 50 });
  ok('a chat open in Aside is opened by its own link in a browser Huddle can script', opened.join() === PROJECT && r.browser === 'Comet' && r.tab === '77', { opened, r });
  ok('it is still the same chat: same id, name and site; and it says where it came from', r.id === inAside.id && r.name === inAside.name && r.site === inAside.site && r.from === 'Aside', r);
  ok('the second time the same tab is used: nothing more is opened', await ew.reach(inAside, { open, close, idle: 50 }) === r && opened.length === 1, opened);
  await new Promise(res => setTimeout(res, 120));
  ok('after it has not been used for a while, Huddle closes the tab it opened', closed.join() === '77', closed);
  await ew.reach(inAside, { open, close, idle: 50 });
  ok('and the next use opens it again', opened.length === 2, opened);
  const claude = ew.chatOf('https://claude.ai/chat/1234', 'Pricing - Claude', 'Aside');
  const said = await ew.reach(claude, { open: async () => { throw new Error('ChatGPT is signed out in Comet. Sign in to ChatGPT there and try again.'); } }).then(() => '', e => e.message);
  ok('when the tab cannot be opened, the reason names the chat\'s own site', said === 'Claude is signed out in Comet. Sign in to Claude there and try again.', said);
  ok('the help for a switched-off setting names the browser it happened in; Comet when unknown', /^In Google Chrome: /.test(ew.plain(Object.assign(new Error('JS_OFF'), { browser: 'Google Chrome' }))) && /^In Comet: /.test(ew.plain(new Error('JS_OFF'))) && ew.plain(new Error('other')) === 'other');
  const src = require('node:fs').readFileSync(require.resolve('./elsewhere'), 'utf8');
  ok('reading, the message box and the link all go through the stand-in tab', (src.match(/await reach\(chat\)/g) || []).length >= 3, (src.match(/await reach\(chat\)/g) || []).length);
  console.log(`\n${n} checks passed`);
})().catch((e) => { console.error(e.message); process.exit(1); });

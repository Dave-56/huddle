// The row's view as data: node timeline-test.js. No window, no keyboard, nothing read from your real sessions.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-timeline-'));
process.env.HOME = home; os.homedir = () => home;
const { merge, noNeeds, md } = require('./timeline');
let fails = 0;
const ok = (name, cond, got) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : '\n     got: ' + JSON.stringify(got)}`); if (!cond) fails++; };
const T = Date.parse('2026-12-28T10:00:00Z'), min = 60000, iso = (t) => new Date(t).toISOString();
const ME = { id: null, name: 'You (menu bar)' }, to = { id: 's1', name: 'Checkout' };
const mail = (text, at, o = {}) => ({ id: 'm' + at, from: ME, to, text, status: 'answered', createdAt: iso(at), answeredAt: iso(at + min), reply: 'reply to ' + text, ...o });
const shape = (l) => l.map(x => `${x.who}${x.via ? '*' : ''}:${x.text}`);

// ---- merge: one list, in time order ----
const own = [{ who: 'you', text: 'typed one', at: T }, { who: 'it', text: 'answer one', at: T + min, done: true }, { who: 'you', text: 'Spoken  two', at: T + 5 * min + 3000 }, { who: 'it', text: 'answer two', at: T + 6 * min, done: true }];
let l = merge(own, [mail('spoken two', T + 5 * min)], 0);
ok('a Huddle message the session itself got is tagged, not shown twice', shape(l).join('|') === 'you:typed one|it:answer one|you*:Spoken  two|it:answer two', shape(l));
l = merge(own, [mail('asked the copy', T + 3 * min, { viaCopy: true })], 0);
ok('one it never saw (a copy answered) sits at its own time, with what came back', shape(l).join('|') === 'you:typed one|it:answer one|you*:asked the copy|it*:reply to asked the copy|you:Spoken  two|it:answer two', shape(l));
l = merge(own, [mail('on its way', T + 9 * min, { status: 'waking', activity: 'Reading files', answeredAt: null })], 0);
ok('one still on its way ends the list with its newest step', shape(l).slice(-2).join('|') === 'you*:on its way|wait:Reading files', shape(l));
l = merge(own, [mail('lost', T + 9 * min, { status: 'failed', error: 'Could not reach it', answeredAt: null })], 0);
ok('a failed send shows why', shape(l).slice(-2).join('|') === 'you*:lost|err:Could not reach it', shape(l));
l = merge(own, [mail('old one', T - 60 * min, { viaCopy: true })], 3);
ok('older than what is on screen: left for "Earlier"', l.length === 4, shape(l));
l = merge(own, [mail('old one', T - 60 * min, { viaCopy: true })], 0);
ok('nothing earlier: it leads the list', shape(l)[0] === 'you*:old one', shape(l));
l = merge([{ who: 'you', text: 'same words', at: T }, { who: 'you', text: 'same words', at: T + 10 * min }], [mail('same words', T + 10 * min - 2000)], 0);
ok('the same words typed earlier are not mistaken for the Huddle message', !l[0].via && l[1].via && l.length === 2, shape(l));
l = merge([{ who: 'you', text: 'ship it?', at: T + 2000, via: true, from: 'Billing' }], [mail('ship it?', T, { from: { id: 's9', name: 'Billing' } })], 0);
ok('a message from another session keeps its name', l.length === 1 && l[0].from === 'Billing' && l[0].via, l);
l = merge([], [mail('hello chat', T), mail('again', T + 5 * min)], 0);
ok('a browser chat (no conversation of its own) is its Huddle messages', shape(l).join('|') === 'you*:hello chat|it*:reply to hello chat|you*:again|it*:reply to again', shape(l));
ok('the input is not changed', own.every(x => !x.via));

// ---- the answer does not repeat the box under it ----
ok('"needs input:" at the end is dropped', noNeeds('Done so far.\n\nneeds input: pick A or B') === 'Done so far.', noNeeds('Done so far.\n\nneeds input: pick A or B'));
ok('the words elsewhere are kept', noNeeds('needs input: is a line it writes.\n\nMore.') === 'needs input: is a line it writes.\n\nMore.');

// ---- markdown ----
const h = md('Three things.\n\n| # | What | State |\n|---|---|---|\n| 1 | **Real fix:** go | Proposed |\n| 2 | x | y |\n\nAfter.');
ok('a table is a table', /<table><tr><th>#<\/th><th>What<\/th><th>State<\/th><\/tr><tr><td>1<\/td><td><b>Real fix:<\/b> go<\/td>/.test(h) && !h.includes('|') && (h.match(/<tr>/g) || []).length === 3, h);
ok('text around a table stays', h.startsWith('<p>Three things.</p>') && h.endsWith('<p>After.</p>'), h);
const n = md('Your steps:\n1. Log in\n2. Do KYC\n   with documents\n3. Pay');
ok('a numbered list keeps its numbers, right after a plain line', n.startsWith('<p>Your steps:</p><ul>') && n.includes('<span class="mk">2.</span><span>Do KYC with documents</span>') && n.includes('<span class="mk">3.</span>'), n);
const b = md('- one\n  - inner\n– dash');
ok('bullets, one level in, and a typed dash', (b.match(/<li/g) || []).length === 3 && b.includes('<li class="in">'), b);
const c = md('Run:\n\n   ```sh\n   curl -x <a>\n     two\n   ```\n\nDone **now** and *soon*.');
ok('a code block is kept as typed, without its indent', c.includes('<pre>curl -x &lt;a&gt;\n  two</pre>') && c.includes('<b>now</b>') && c.includes('<i>soon</i>'), c);
const k = md('See [the docs](https://example.com/a?b=1) and [bad](javascript:alert(1)) <script>x</script>');
ok('a link is its words; only web addresses; nothing typed becomes HTML', k.includes('<a class="lnk" data-href="https://example.com/a?b=1"') && k.includes('>the docs</a>') && !k.includes('data-href="javascript') && !k.includes('<script>'), k);
ok('a heading and a rule', md('## Flow\n\ntext\n\n---\n\nmore') === '<h4>Flow</h4><p>text</p><hr><p>more</p>', md('## Flow\n\ntext\n\n---\n\nmore'));
ok('5 * 3 * 2 is not italic', !md('5 * 3 * 2 and a*b*c').includes('<i>'));

// ---- pipe/sessions.js timeline: a made-up transcript in a throwaway home ----
const dir = path.join(home, '.claude', 'projects', '-x'); fs.mkdirSync(dir, { recursive: true });
const id = '11111111-2222-3333-4444-555555555555', at = (m) => iso(T + m * min);
const user = (text, m, o = {}) => ({ type: 'user', timestamp: at(m), cwd: '/x', message: { role: 'user', content: text }, ...o });
const bot = (text, m, stop = 'end_turn', tool) => ({ type: 'assistant', timestamp: at(m), message: { role: 'assistant', stop_reason: stop, content: [{ type: 'text', text }, ...(tool ? [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] : [])] } });
const LONG = 'A full report. '.repeat(60).trim();
fs.writeFileSync(path.join(dir, id + '.jsonl'), [
  user('first ask', 0), bot('Me look first.', 1, 'tool_use', true),
  { type: 'user', timestamp: at(1), message: { role: 'user', content: [{ type: 'tool_result', content: 'files' }] } },
  bot('First answer.', 2),
  user('Message from the Claude Code session "Billing" (folder /b), delivered by Huddle:\n\nIs checkout live?\n\nReply directly and concisely, in plain English, with sources if you used any. Your reply is sent back to that session automatically; do not try to message it yourself.', 3),
  bot('Yes, live.', 4),
  user('<command-name>/clear</command-name>', 5), user('meta', 5, { isMeta: true }), user('side', 5, { isSidechain: true }),
  user('write the report', 6), bot(LONG, 7, 'tool_use', true), bot('Saved it.', 8),
  user('keep going', 9), bot('Checking the build.', 10, 'tool_use', true),
].map(x => JSON.stringify(x)).join('\n') + '\n');
const sessions = require('../pipe/sessions');
const tl = sessions.timeline(id, { last: 20 });
ok('your words and one answer per turn, oldest first, with times', tl && tl.earlier === 0 && shape(tl.items).slice(0, 2).join('|') === 'you:first ask|it:First answer.' && tl.items[1].at === T + 2 * min && tl.items[1].done, tl && tl.items.slice(0, 2));
ok('a wrapped Huddle message loses its wrapper and names who sent it', tl.items[2].text === 'Is checkout live?' && tl.items[2].via && tl.items[2].from === 'Billing', tl.items[2]);
ok('commands you ran, Claude Code\'s own lines and side work are left out', tl.items.length === 8 && !tl.items.some(x => /clear|meta|side/.test(x.text)), shape(tl.items));
ok('something long written before the last step stays in the answer', tl.items[5].text === LONG + '\n\nSaved it.', tl.items[5].text.slice(-30));
ok('a turn still going: its note is there, marked not done', tl.items[7].text === 'Checking the build.' && tl.items[7].done === false, tl.items[7]);
const cut = sessions.timeline(id, { last: 3 });
ok('only the newest are asked for; the rest are counted', cut.items.length === 3 && cut.earlier === 5 && cut.items[0].text === LONG + '\n\nSaved it.', cut);
ok('no such session', sessions.timeline('nope') === null);

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);

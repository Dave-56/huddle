// node pipe/conversation-test.js : the full conversation of a session, read by id, for Claude Code, Codex and Grok.
// Made-up transcripts in a throwaway HOME. Nothing real is read, nothing is started.
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-conv-'));
process.env.HOME = tmp; process.env.CODEX_HOME = path.join(tmp, '.codex'); process.env.GROK_HOME = path.join(tmp, '.grok'); process.env.HUDDLE_HOME = path.join(tmp, 'Huddle');
const sessions = require('./sessions');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const put = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); };

// Claude Code: ~/.claude/projects/<folder>/<id>.jsonl
const you = (text, more = {}) => ({ type: 'user', cwd: '/x', message: { role: 'user', content: text }, ...more });
const it = (content, more = {}) => ({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content }, ...more });
const say = (text) => ({ type: 'text', text });
const claude = (id, lines) => put(path.join(tmp, '.claude', 'projects', '-x', id + '.jsonl'), lines);
claude('c-1', [
  { type: 'agent-name', agentName: 'tempo' },
  you('research how to pay on tempo'),
  it([say('Looking at the docs.'), { type: 'tool_use', name: 'Bash', input: { command: 'curl tempo' } }]),
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'SECRET TOOL OUTPUT' }] } },
  you('<command-name>/model</command-name>'),
  you('a helper talking', { isSidechain: true }),
  it([say('a helper answering')], { isSidechain: true }),
  you('summary of earlier', { isCompactSummary: true }),
  it([say('Tempo needs a Monid account. Create one?')]),
  you('[Request interrupted by user]'),
  you('what does it cost'),
  it([say('About $5 a month.')]),
]);

// Codex: ~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<id>.jsonl
const CX = '01a2785b-6c26-7d31-8df0-0000000000aa', CX_OLD = '01a2785b-6c26-7d31-8df0-0000000000bb';
const ev = (type, payload) => ({ timestamp: new Date().toISOString(), type, payload });
const cxUser = (text) => ev('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
const cxItem = (text) => ev('event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text }] } });
const cxBot = (text, phase) => ev('response_item', { type: 'message', role: 'assistant', ...(phase && { phase }), content: [{ type: 'output_text', text }] });
const codex = (id, lines) => put(path.join(tmp, '.codex', 'sessions', '2026', '12', '20', `rollout-2026-12-20T10-00-00-${id}.jsonl`), [ev('session_meta', { id, cwd: '/x', source: 'vscode', thread_source: 'user' }), ...lines]);
codex(CX, [
  cxUser('# AGENTS.md instructions\n\nbe brief'), cxUser('<environment_context>\n<cwd>/x</cwd>\n</environment_context>'),
  cxUser('make a landing page'), cxItem('make a landing page'),
  cxBot('Reading the repo first.', 'commentary'),
  ev('response_item', { type: 'custom_tool_call_output', output: 'SECRET TOOL OUTPUT' }),
  cxBot('The page is up.', 'final_answer'),
  cxUser('add pricing\n\n<huddle>reply in one line</huddle>'), cxItem('add pricing\n\n<huddle>reply in one line</huddle>'),
  cxBot('Pricing added: $9 a month.', 'final_answer'),
]);
codex(CX_OLD, [cxUser('fix the timer'), cxBot('Fixed.')]); // an older Codex: no UserMessage items, no phases

// Grok: ~/.grok/sessions/<folder>/<id>/summary.json + updates.jsonl (the reply arrives in pieces)
const gdir = path.join(tmp, '.grok', 'sessions', '%2Fx', 'g-1');
const chunk = (who, text) => ({ sessionUpdate: who + '_message_chunk', content: { type: 'text', text } });
put(path.join(gdir, 'updates.jsonl'), [chunk('user', 'name the '), chunk('user', 'product'), chunk('agent', 'Thinking.'), { sessionUpdate: 'tool_call', title: 'SECRET TOOL OUTPUT' }, chunk('agent', 'Call it '), chunk('agent', 'Huddle.')]);
fs.writeFileSync(path.join(gdir, 'summary.json'), JSON.stringify({ title: 'naming' }));

let c = sessions.conversation('c-1');
ok('Claude Code: what you typed and what it wrote back, in order', c.text === ['4 messages.', 'You: research how to pay on tempo', 'It: Looking at the docs.\nTempo needs a Monid account. Create one?', 'You: what does it cost', 'It: About $5 a month.'].join('\n\n'), c.text);
ok('Claude Code: steps, their output, commands, helpers and summaries are left out', !/SECRET|command-name|helper|summary of earlier|interrupted/.test(c.text) && c.messages === 4 && c.parts === 1, c);

c = sessions.conversation(CX);
ok('Codex: your words once, its final answers, no context blocks or working notes', c.text === ['4 messages.', 'You: make a landing page', 'It: The page is up.', 'You: add pricing', 'It: Pricing added: $9 a month.'].join('\n\n'), c.text);
c = sessions.conversation(CX_OLD);
ok('Codex, older format: still read', c.text === '2 messages.\n\nYou: fix the timer\n\nIt: Fixed.', c.text);

c = sessions.conversation('g-1');
ok('Grok: pieces are joined into whole messages; a step splits them', c.text === ['3 messages.', 'You: name the product', 'It: Thinking.', 'It: Call it Huddle.'].join('\n\n'), c.text);

// A long one: 60 messages of ~100 characters, read 1,000 characters at a time.
const long = []; for (let i = 1; i <= 30; i++) long.push(you(`question ${i} ` + 'q'.repeat(90)), it([say(`answer ${i} ` + 'a'.repeat(90))]));
claude('c-long', long);
c = sessions.conversation('c-long', { max: 1000 });
ok('long: part 1 is the newest messages, within the size asked for', /answer 30 /.test(c.text) && !/answer 20 /.test(c.text) && c.text.length < 1500 && c.parts > 1 && c.part === 1, { len: c.text.length, parts: c.parts });
ok('long: part 1 still opens with your first request, and says where the rest is', /First request, You: question 1 /.test(c.text) && /older messages are in part 2 and after\]/.test(c.text), c.text.slice(0, 200));
const seen = new Set();
for (let p = 1; p <= c.parts; p++) for (const m of sessions.conversation('c-long', { max: 1000, part: p }).text.match(/^(You|It): (question|answer) \d+/gm) || []) seen.add(m);
ok('long: all parts together hold every message', seen.size === 60, seen.size);
const lastPart = sessions.conversation('c-long', { max: 1000, part: 99 });
ok('long: asking past the end gives the oldest part', lastPart.part === c.parts && /You: question 1 /.test(lastPart.text) && !/older messages/.test(lastPart.text), lastPart.part);

claude('c-huge', [you('paste'), it([say('START ' + 'x'.repeat(5000) + ' END')])]);
c = sessions.conversation('c-huge', { max: 1000 });
ok('one huge message is cut in the middle: its start and its end stay', /START/.test(c.text) && /END/.test(c.text) && /characters left out/.test(c.text) && c.text.length < 1000, c.text.length);

ok('no such session: null', sessions.conversation('nope') === null);
ok('an id that is not an id is never used as a path', sessions.conversation('../../etc/passwd') === null && sessions.conversation('') === null);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n} checks passed`);

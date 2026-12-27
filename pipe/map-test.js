// node pipe/map-test.js : the map, with made-up sessions and a stand-in for Claude. Nothing real is read or started.
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-map-')); process.env.HUDDLE_HOME = tmp;
const map = require('./map');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const T = Date.now(), H = os.homedir();
const list = [
  { id: 'a', source: 'claude', name: 'host voice', cwd: H, workdir: H + '/dev/bible-trivia/.claude/worktrees/x', state: 'working', lastActive: T, topic: 'fix the timer', first: 'build the host', turn: { text: 'On it.' } },
  { id: 'b', source: 'codex', name: 'landing page', cwd: H + '/dev/huddle-web', state: 'asleep', lastActive: T - 3600000, topic: 'ship it', first: 'make a landing page', turn: { text: 'Shipped.' } },
  { id: 'c', source: 'claude', name: 'tempo', cwd: H, state: 'waiting', needs: 'Create a Monid account?', lastActive: T - 7200000, topic: 'buy a number', first: 'research payments', turn: { text: 'I need an account.' } },
  { id: 'd', source: 'grok', name: 'empty', cwd: H, state: 'asleep', lastActive: T - 9000000 },
];
(async () => {
  let r = map.rows({ list, chats: [{ id: 'chat:1', name: 'Pricing ideas', site: 'chatgpt', said: 'Try $9.' }] });
  ok('one row per session and chat, each with its tool', r.map(x => x.tool).join() === 'Claude Code,Codex,Claude Code,Grok,ChatGPT', r.map(x => x.tool));
  ok('project = the folder it works in (a worktree is its project); none for the home folder', r[0].project === 'bible-trivia' && r[1].project === 'huddle-web' && r[2].project === null, r.map(x => x.project));
  ok('what it is doing is in plain words, and only a waiting one needs you', r.map(x => x.doing).join() === 'working,asleep,waiting on you,asleep,open in the browser' && r[2].needs === 'Create a Monid account?' && !r[0].needs);

  const prompts = [];
  let wrote = await map.refresh({ list, ask: async (p) => { prompts.push(p); return 'Sure: {"1": "Payments research: buying a phone number", "2": "Huddle landing page: shipped"}'; } });
  ok('one Claude call covers every session that needs an "about"', prompts.length === 1 && wrote === 2, { calls: prompts.length, wrote });
  ok('the one waiting on you is asked about first; a working one and an empty one are left out', /\[1\] name: tempo/.test(prompts[0]) && /\[2\] name: landing page/.test(prompts[0]) && !/host voice|name: empty/.test(prompts[0]));
  r = map.rows({ list });
  ok('"about" is kept on disk and shows on the row', r[2].about === 'Payments research: buying a phone number' && r[1].about === 'Huddle landing page: shipped' && !r[2].stale, r.map(x => x.about));

  wrote = await map.refresh({ list, ask: async () => { throw new Error('should not be called'); } });
  ok('nothing moved: no Claude call', wrote === 0);
  const later = list.map(s => s.id === 'b' ? { ...s, lastActive: T, turn: { text: 'Now adding pricing.' } } : s);
  wrote = await map.refresh({ list: later, ask: async (p) => { prompts.push(p); return '{"1": "Huddle landing page: adding pricing"}'; } });
  ok('a session that worked on gets its "about" redone, alone', wrote === 1 && /\[1\] name: landing page/.test(prompts[1]) && !/\[2\]/.test(prompts[1]) && map.rows({ list: later })[1].about === 'Huddle landing page: adding pricing');
  wrote = await map.refresh({ list: later.map(s => s.id === 'c' ? { ...s, lastActive: T } : s), ask: async () => '{"1": ""}' });
  ok('Claude has nothing to say: the old "about" stays', wrote === 0 && map.about().c.about === 'Payments research: buying a phone number');

  const t = map.text(map.rows({ list: later }), T);
  ok('as lines: tool, name, project, doing, about, and what it needs from you', t.split('\n')[2] === '3. [Claude Code] "tempo" | waiting on you, 2h ago | about: Payments research: buying a phone number | NEEDS YOU: Create a Monid account? | last said: I need an account.', t.split('\n')[2]);
  ok('no "about" yet: the last thing you asked it stands in', /"host voice" in bible-trivia \| working, 0m ago \| last asked: fix the timer/.test(t), t.split('\n')[0]);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} checks passed`);
})().catch(e => { console.error('\nFAILED:', e.message); process.exit(1); });

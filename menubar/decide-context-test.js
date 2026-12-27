// node menubar/decide-context-test.js — the top of the decision panel (who is asking, and the context lines), offline.
// Also checks what pipe/sessions.js reads for it from a transcript and a job file. Uses a throwaway HOME.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const HOME = process.env.HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decide-ctx-')));
const dc = require('./decide-context'), sessions = require('../pipe/sessions');
const is = (name, got, want) => { assert.deepStrictEqual(got, want, name); console.log('ok', name); };
const now = Date.now(), MIN = 60000, H = '/Users/x';

is('project: a folder', dc.projectOf(H + '/dev/bible-trivia', H), { name: 'Bible Trivia', where: '~/dev/bible-trivia' });
is('project: a worktree is its project', dc.projectOf(H + '/dev/huddle/.claude/worktrees/codex/menubar', H), { name: 'Huddle', where: '~/dev/huddle' });
is('project: under_scores and dots', dc.projectOf(H + '/code/tiny_lemon.app', H), { name: 'Tiny Lemon App', where: '~/code/tiny_lemon.app' });
is('project: a folder inside a project folder names both', dc.projectOf(H + '/Desktop/AgentLine/text', H), { name: 'AgentLine / Text', where: '~/Desktop/AgentLine/text' });
is('project: straight under home', dc.projectOf(H + '/huddle', H).name, 'Huddle');
is('project: home, nothing, a temp folder → none', [dc.projectOf(H, H), dc.projectOf(null, H), dc.projectOf(H + '/', H), dc.projectOf(path.join(os.tmpdir(), 'huddle-room'), H)], [null, null, null, null]);
is('waited', [0, 30000, 6 * MIN, 130 * MIN, 3000 * MIN].map(ms => dc.waited(now - ms, now)), ['', '', 'waiting 6 min', 'waiting 2 h', 'waiting 2 d']);
is('who: the project leads, the tool moves below', dc.who({ src: 'claude code', name: 'host voice sound effects', dir: H + '/dev/bible-trivia/.claude/worktrees/host-listens', since: now - 6 * MIN }, { now, home: H }),
  { src: 'claude code', lead: 'Bible Trivia', name: 'host voice sound effects', sub: 'Claude Code · ~/dev/bible-trivia · waiting 6 min' });
is('who: no project → the tool leads', dc.who({ src: 'codex', name: 'tempo stablecoin chain', dir: H, since: now }, { now, home: H }), { src: 'codex', lead: 'Codex', name: 'tempo stablecoin chain', sub: '' });
is('who: a source nobody listed keeps its own name', dc.who({ src: 'Perplexity', name: 'Trip' }, { now, home: H }).lead, 'Perplexity');
is('who: a ChatGPT chat, a group', [dc.who({ src: 'chatgpt', name: 'Launch Plan' }, { now, home: H }).lead, dc.who({ src: 'group', name: 'agentphone + branch' }, { now, home: H }).lead], ['ChatGPT', 'Group']);
is('keys: a session in its own window can only be opened', dc.keys('session', 'claude code', 1), [{ keys: ['⌥ Option', '1'], text: 'Open it in Claude Code', choice: 1 }]);
is('keys: an answer Huddle can send: voice first, then numbers', dc.keys('answer', 'claude code', 3), [{ keys: ['⌥ Option'], text: 'Hold and say your answer', strong: true }, { keys: ['⌥ Option', '1–3'], text: 'Pick by number' }]);
is('rows: the summary, when it is back', dc.rows({ about: 'The Bible trivia game’s voice host.', why: 'It only listens after a question is read.' }), [{ label: 'About', text: 'The Bible trivia game’s voice host.' }, { label: 'Why', text: 'It only listens after a question is read.' }]);
is('rows: half a summary', dc.rows({ about: '', why: 'It only listens after a question is read.' }), [{ label: 'Why', text: 'It only listens after a question is read.' }]);
is('rows: no summary → your latest request, if it says anything', dc.rows(null, { first: 'make the trivia game interactive with sound effects', last: 'why does the host miss go back' }), [{ label: 'You asked', text: 'why does the host miss go back' }]);
is('rows: "testing" says nothing → what you first asked', dc.rows(null, { first: 'make the trivia game interactive with sound effects', last: 'testing' }), [{ label: 'You asked', text: 'make the trivia game interactive with sound effects' }]);
is('rows: nothing worth showing', [dc.rows(null, { first: 'hi', last: 'ok' }), dc.rows({ about: '', why: '' }, {})], [[], []]);

// What sessions.js reads for the panel: the folder a session worked in most (it started in home), your first request,
// and whether the job file holds its real question.
const id = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', P = path.join(HOME, '.claude', 'projects', 'p'), S = path.join(HOME, '.claude', 'sessions'), J = path.join(HOME, '.claude', 'jobs', 'job1');
for (const d of [P, S, J]) fs.mkdirSync(d, { recursive: true });
const line = (o) => JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), ...o });
const work = path.join(HOME, 'dev', 'bible-trivia');
fs.writeFileSync(path.join(P, id + '.jsonl'), [
  line({ type: 'user', cwd: HOME, isMeta: true, message: { role: 'user', content: '<local-command-caveat>x</local-command-caveat>' } }),
  line({ type: 'user', cwd: HOME, message: { role: 'user', content: 'make the trivia game interactive with sound effects' } }),
  line({ type: 'assistant', cwd: HOME, message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }),
  line({ type: 'user', cwd: work, message: { role: 'user', content: [{ type: 'tool_result', content: 'x' }] } }),
  ...Array.from({ length: 5 }, () => line({ type: 'assistant', cwd: path.join(work, '.claude', 'worktrees', 'host-listens'), message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } })),
  line({ type: 'user', cwd: HOME, message: { role: 'user', content: 'testing' } }),
  line({ type: 'assistant', cwd: HOME, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'It only listens after a question.\n\nShould I build the small fix now?' }] } }),
  JSON.stringify({ type: 'last-prompt', lastPrompt: 'testing' }), JSON.stringify({ type: 'agent-name', agentName: 'host voice sound effects' }),
].join('\n') + '\n');
fs.writeFileSync(path.join(S, process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: id, name: 'host voice sound effects', cwd: HOME, entrypoint: 'cli', jobId: 'job1', status: 'idle', statusUpdatedAt: now - 6 * MIN }));
fs.writeFileSync(path.join(J, 'state.json'), JSON.stringify({ state: 'blocked', needs: 'Should I build the small fix now?', suggestedReply: 'yes' }));
const s = sessions.list({ all: true }).find(x => x.id === id), live = sessions.running().get(id);
is('session: started in home, worked in the project', [s.cwd, s.workdir], [HOME, work]);
is('session: your first request and your latest', [s.first, s.topic], ['make the trivia game interactive with sound effects', 'testing']);
is('session: waiting on its real question', [s.state, s.needs, live.blocked, live.asked], ['waiting', 'Should I build the small fix now?', true, true]);
fs.writeFileSync(path.join(J, 'state.json'), JSON.stringify({ state: 'blocked' }));
is('session: blocked with no question written', [sessions.running().get(id).needs, sessions.running().get(id).asked], ['Has a question for you', false]);
console.log('all passed');

// node menubar/glance-test.js — who counts as "needs you" / "working", offline. Uses a throwaway HOME.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const HOME = process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'glance-'));
const rank = require('./rank'), sessions = require('../pipe/sessions');
const now = Date.now(), MIN = 60000, iso = (ago) => new Date(now - ago).toISOString();
const msg = (o) => ({ id: 'm' + Math.random(), from: { name: rank.ME }, to: { id: 's1', name: 'farza' }, status: 'answered', createdAt: iso(5 * MIN), answeredAt: ['answered', 'failed', 'asking'].includes(o.status || 'answered') ? iso(MIN) : undefined, ...o });
const words = (live, acts) => rank.words(rank.glance(live, acts, now));
const is = (name, got, want) => { assert.deepStrictEqual(got, want, name); console.log('ok', name); };
const s = (id, state) => ({ id, name: id, state });

is('nothing running: no words', words([s('a', 'open')], []), '');
is('working', words([s('a', 'working'), s('b', 'working'), s('c', 'open')], []), '2 working');
is('one waiting beats any number working', words([s('a', 'working'), s('b', 'waiting')], []), '1 needs you');
is('two need you', words([s('a', 'waiting'), s('b', 'waiting')], []), '2 need you');
is('answer not opened', words([], [msg({})]), '1 needs you');
is('answer opened', words([], [msg({ seen: true })]), '');
is('answer read aloud', words([], [msg({ heard: true })]), '');
is('answer older than a day', words([], [msg({ answeredAt: iso(25 * 60 * MIN) })]), '');
is('a session asked another session: not yours', words([], [msg({ from: { name: 'signals' } })]), '');
is('your send failed', words([], [msg({ status: 'failed' })]), '1 needs you');
is('failed and opened', words([], [msg({ status: 'failed', seen: true })]), '');
is('failed with no answer time', words([], [msg({ status: 'failed', answeredAt: undefined })]), '1 needs you');
is('huddle asks "go ahead?"', words([], [msg({ status: 'asking' })]), '1 needs you');
const choice = { decide: { title: 'Which?', choices: [{ label: 'a' }, { label: 'b' }] } };
is('a choice to make: reading or hearing it is not making it', words([], [msg({ ...choice, seen: true, heard: true })]), '1 needs you');
is('choice made', words([], [msg({ ...choice, seen: true, decided: true })]), '');
is('you wrote back instead', words([], [msg({ status: 'waking', createdAt: iso(MIN) }), msg({ ...choice, seen: true })]), '1 working');
const { splitDecide } = require('../pipe/decide');
is('Decide line', splitDecide('Say: hi\n\nBody.\n\nDecide: Summary ready | Looks good (done) | Change it…'), { text: 'Say: hi\n\nBody.', decide: { title: 'Summary ready', choices: [{ label: 'Looks good', done: true }, { label: 'Change it', more: true }] } });
is('options wrongly marked done: your pick is still sent', splitDecide('Decide: Which? | A (done) | B (done)').decide.choices, [{ label: 'A' }, { label: 'B' }]);
is('no Decide line', splitDecide('Body. We should decide: later | x').decide, null);
is('one choice is no choice', splitDecide('Body.\nDecide: Go? | Yes').decide, null);
is('in flight', words([], [msg({ status: 'waking' })]), '1 working');
is('lost in flight', words([], [msg({ status: 'waking', createdAt: iso(40 * MIN) })]), '');
is('same session open and asked: counted once', words([s('s1', 'working')], [msg({ status: 'waking' })]), '1 working');

// What Claude Code writes → the session's state.
const dir = path.join(HOME, '.claude', 'sessions'); fs.mkdirSync(dir, { recursive: true });
const state = (o, job) => {
  fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'x', name: 'x', cwd: HOME, ...o }));
  if (job) { const d = path.join(HOME, '.claude', 'jobs', 'j1'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify(job)); }
  const { state, needs } = sessions.running().get('x'); return needs ? [state, needs] : state;
};
const long = now - MIN;
is('busy', state({ status: 'busy' }), 'working');
is('idle', state({ status: 'idle' }), 'open');
is('permission prompt', state({ status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: long }), ['waiting', 'Wants your permission to go on']);
is('question', state({ status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: long }), ['waiting', 'Has a question for you']);
is('prompt up for a second: not yet', state({ status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: Date.now() }), 'working');
is('a menu you opened', state({ status: 'waiting', waitingFor: 'dialog open', statusUpdatedAt: long }), 'open');
is('background job blocked', state({ status: 'idle', jobId: 'j1' }, { state: 'blocked', needs: 'pick a headline' }), ['waiting', 'pick a headline']);
is('background job blocked, then busy again', state({ status: 'busy', jobId: 'j1' }), 'working');
is('background job done', state({ status: 'idle', jobId: 'j1' }, { state: 'done' }), 'open');
is('old Claude Code, no status', state({}), null);
fs.rmSync(HOME, { recursive: true, force: true });
console.log('all passed');

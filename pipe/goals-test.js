// node pipe/goals-test.js : the goal record, in a throwaway folder. Nothing real is read or started.
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-goals-test-'));
process.env.HUDDLE_HOME = HOME;
const goals = require('./goals');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const throws = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };

ok('no folder yet: no goals, and nothing breaks', goals.all().length === 0 && goals.open().length === 0 && goals.get('G1') === null && goals.brief() === '');
let g = goals.plan({ goal: '  make sure these   items get closed ', groups: [
  { title: 'Easy fixes', items: ['fix the typo', ' ', 'rename the button'], folder: { name: 'huddle', dir: '/dev/huddle' } },
  { title: '', items: ['fix the timer'], tool: 'codex' },
  { title: 'Empty', items: [] },
  { title: 'Pricing', items: ['add pricing'], session: { id: 'id-landing', name: 'landing page', cwd: '/dev/landing', source: 'codex', state: 'asleep' } }] });
ok('a plan is one file in ~/Huddle/goals, with your words and the groups', g.id === 'G1' && g.state === 'planned' && g.goal === 'make sure these items get closed' && fs.existsSync(path.join(HOME, 'goals', 'G1.json')) && JSON.stringify(goals.get('g1')) === JSON.stringify(g), g);
ok('empty items and empty groups are left out; a group with no title gets one', g.groups.length === 3 && g.groups[0].items.join() === 'fix the typo,rename the button' && g.groups[1].title === 'Group 2' && g.groups.map(x => x.n).join() === '1,2,3');
ok('a group keeps its folder and tool, or the session that takes it (only what is needed of it)', g.groups[0].dir === '/dev/huddle' && g.groups[0].own && g.groups[1].tool === 'codex' && g.groups[1].dir === null && JSON.stringify(g.groups[2].session) === '{"id":"id-landing","name":"landing page","cwd":"/dev/landing","source":"codex"}' && !g.groups[2].own);
ok('a plan is not open, and none of its groups may start or change', goals.open().length === 0 && goals.next(g, 3).length === 0 && /a plan that has not started/.test(throws(() => goals.setGroup('G1', 1, { state: 'done' }))) && goals.get('G1').groups[0].state === 'not started');
ok('the brain is still shown a fresh plan, marked as one', /^G1\. .* \| a plan, not started \| /.test(goals.brief()) && goals.current(Date.now() + 2 * 3600000).length === 0, goals.brief());
ok('a goal with no words or no items is refused', /own words/.test(throws(() => goals.plan({ goal: ' ', groups: [{ title: 'a', items: ['b'] }] }))) && /at least one group/.test(throws(() => goals.plan({ goal: 'x', groups: [{ title: 'a', items: [] }] }))) && /at least one group/.test(throws(() => goals.plan({ goal: 'x' }))) && goals.all().length === 1);
ok('an id that is not a goal label reads nothing', goals.get('../../etc/passwd') === null && goals.get('') === null && goals.get('G1; rm') === null);

g = goals.start('G1');
ok('your yes opens it', g.state === 'open' && !!g.startedAt && goals.open().length === 1 && goals.start('G1').state === 'open');
ok('one at a time by default: the first group, then nothing until it stops', goals.next(g).map(x => x.n).join() === '1' && goals.next(g, 2).map(x => x.n).join() === '1,2' && goals.next(g, 9).length === 3);
g = goals.setGroup('G1', 1, { state: 'working', msg: 'm1' }, 'a session was started');
ok('while one works, the next waits', goals.next(g).length === 0 && goals.next(g, 2).map(x => x.n).join() === '2');
g = goals.setGroup('G1', 1, { state: 'waiting on you' });
ok('a group that stopped (asks, failed, ended) frees its place', goals.next(g).map(x => x.n).join() === '2');
ok('a state that does not exist, a missing group or goal is refused', /one of: not started/.test(throws(() => goals.setGroup('G1', 1, { state: 'paused' }))) && /no group 9/.test(throws(() => goals.setGroup('G1', 9, { state: 'done' }))) && /no goal G7/.test(throws(() => goals.setGroup('G7', 1, { state: 'done' }))) && /no goal G7/.test(throws(() => goals.start('G7'))));

const task = goals.task(g, g.groups[0]);
ok('a session is told the whole goal, its own items, to leave the rest, and to stop and ask', /this goal: "make sure these items get closed"/.test(task) && /split between 3 sessions\. Your part is "Easy fixes"\. Close these 2 items:\n\n1\. fix the typo\n2\. rename the button/.test(task) && /Work only on these/.test(task) && /stop and ask ONE clear question/.test(task) && /Close this item:/.test(goals.task(g, g.groups[1])), task);
const brief = goals.brief();
ok('the record as lines for the brain: goal, each group with state, session, items, and the latest history', /^G1\. "make sure these items get closed" \| open, started 0m ago \| 0 of 3 groups done\n  group 1 "Easy fixes" \| waiting on you \| a new session \| items: \(1\) fix the typo \(2\) rename the button\n  group 2 "Group 2" \| not started \| a new session \| items: \(1\) fix the timer\n  group 3 "Pricing" \| not started \| session "landing page" \| items: \(1\) add pricing\n  0m ago: /.test(brief) && /Easy fixes: a session was started$/.test(brief), brief);

goals.setGroup('G1', 1, { state: 'done', note: 'both merged' }, 'done'); goals.setGroup('G1', 2, { state: 'done' });
ok('some groups done: still open', goals.get('G1').state === 'open' && /2 of 3 groups done/.test(goals.brief()) && /note: both merged/.test(goals.brief()));
g = goals.setGroup('G1', 3, { state: 'done' });
ok('a closed goal\'s groups cannot change', /Goal G1 is done; its groups cannot change/.test(throws(() => goals.setGroup('G1', 1, { state: 'stopped' }))));
ok('every group done closes the goal by itself', g.state === 'done' && !!g.closedAt && goals.open().length === 0 && /Every group is done/.test(g.log[g.log.length - 1].line) && /already done/.test(throws(() => goals.start('G1'))));

const g2 = goals.plan({ goal: 'second', groups: [{ title: 'a', items: ['b'] }] });
ok('labels count up and are never reused', g2.id === 'G2');
goals.start('G2'); ok('a goal can be dropped', goals.close('G2', 'dropped').state === 'dropped' && goals.open().length === 0);
const old = goals.plan({ goal: 'never started', groups: [{ title: 'a', items: ['b'] }] });
const f = path.join(HOME, 'goals', `${old.id}.json`); fs.writeFileSync(f, JSON.stringify({ ...old, createdAt: new Date(Date.now() - 2 * 86400000).toISOString() }));
const g4 = goals.plan({ goal: 'fourth', groups: [{ title: 'a', items: ['b'] }] });
ok('a plan you never said yes to is dropped after a day and can no longer start; its label is not used again', goals.get(old.id).state === 'dropped' && /already dropped/.test(throws(() => goals.start(old.id))) && g4.id === 'G4', g4.id);
for (let i = 0; i < 60; i++) goals.note(g4.id, `line ${i}`);
ok('the history is kept short', goals.get(g4.id).log.length === 40 && goals.get(g4.id).log[39].line === 'line 59');
fs.writeFileSync(path.join(HOME, 'goals', 'G9.json'), '{ not json'); fs.writeFileSync(path.join(HOME, 'goals', 'notes.txt'), 'x');
ok('a broken or foreign file in the folder is skipped', goals.all().map(x => x.id).join() === 'G1,G2,G3,G4');


// ---- what happened to a goal's groups, from what is on disk (check). Nothing is started here. ----
{
  let w = goals.plan({ goal: 'watch these', groups: [{ title: 'One', items: ['a'] }, { title: 'Two', items: ['b'] }, { title: 'Three', items: ['c'], session: { id: 'id-old', name: 'old one' } }] });
  const id = w.id, T = Date.now(), iso = (ms) => new Date(T + ms).toISOString();
  const look = (world) => { const r = goals.check(goals.get(id), world); for (const c of r.patches) goals.setGroup(id, c.n, c.patch, c.line); return r; };
  ok('a plan is not watched', goals.check(w, { mail: [{ id: 'm1', status: 'answered' }] }).events.length === 0);
  goals.start(id); goals.setGroup(id, 1, { state: 'working', msg: 'm1' });
  let mail = [{ id: 'm1', status: 'waking', createdAt: iso(0), to: { id: null, name: 'One' } }];
  let r = look({ mail });
  ok('a group whose session is still on its task: nothing to tell, nothing changes', r.events.length === 0 && r.patches.length === 0);
  ok('groups that have not started, and mail for other sessions, are left alone', look({ mail: [...mail, { id: 'x', status: 'answered', createdAt: iso(5), to: { id: 'id-else' }, reply: 'hi' }] }).events.length === 0);
  mail = [{ id: 'm1', status: 'answered', createdAt: iso(0), answeredAt: iso(1000), to: { id: 'id-one', name: 'Fix one', cwd: '/dev/x' }, say: 'Item a is closed.', reply: 'long' }];
  r = look({ mail });
  ok('its turn ended: the group is "stopped" (not "done": that is the brain\'s call), and now has its session', goals.get(id).groups[0].state === 'stopped' && goals.get(id).groups[0].session.id === 'id-one' && goals.get(id).groups[0].session.name === 'Fix one');
  ok('…and that is told, once, with what it said', r.events.length === 1 && r.events[0].kind === 'ended' && r.events[0].sig === 'ended:m1' && r.events[0].card === false && r.events[0].line === `${id} group 1 "One" (session "Fix one") ended its turn. It said: "Item a is closed."`, r.events);
  ok('until it is marked told it is raised again (a restart in between loses nothing)', look({ mail }).events.length === 1);
  goals.told(id, 1, 'ended:m1');
  ok('once told, never again', look({ mail }).events.length === 0 && goals.get(id).groups[0].seen === 'ended:m1');
  ok('a place is free: the next group may start', goals.next(goals.get(id)).map(x => x.n).join() === '2');

  goals.setGroup(id, 2, { state: 'working', msg: 'm2' });
  mail.push({ id: 'm2', status: 'failed', createdAt: iso(2000), to: { id: null, name: 'Two' }, error: 'claude exited 1: not signed in' });
  r = look({ mail });
  ok('a run that failed: the group is "failed" and it is told why', goals.get(id).groups[1].state === 'failed' && r.events.length === 1 && r.events[0].kind === 'failed' && / group 2 "Two" could not run: claude exited 1: not signed in$/.test(r.events[0].line), r.events);
  goals.told(id, 2, r.events[0].sig);

  // a question from a run Huddle started arrives as an answer with a "decide" part: Huddle already shows that as a card
  mail.push({ id: 'm3', status: 'answered', createdAt: iso(3000), answeredAt: iso(4000), to: { id: 'id-one', name: 'Fix one' }, say: 'Which one?', reply: 'Which one?', decide: { title: 'Which colour?', choices: [{ label: 'Red' }, { label: 'Blue' }] } });
  r = look({ mail });
  ok('it stopped on a question: "waiting on you", marked as already on a card', goals.get(id).groups[0].state === 'waiting on you' && r.events.length === 1 && r.events[0].kind === 'asks' && r.events[0].card === true && /asks the user: "Which colour\?"/.test(r.events[0].line), r.events);
  goals.told(id, 1, r.events[0].sig);
  mail.push({ id: 'm4', status: 'waking', createdAt: iso(5000), to: { id: 'id-one', name: 'Fix one' } }); // you answered the card: your answer went to the same session
  r = look({ mail });
  ok('your answer set it going again: "working", nothing to tell', goals.get(id).groups[0].state === 'working' && r.events.length === 0);
  r = look({ mail, age: (m) => (m === 'm4' ? goals.QUIET_MS + 1000 : 0) });
  ok('nothing written for 45 minutes: told that it may have died, and its place is freed', goals.get(id).groups[0].state === 'failed' && r.events.length === 1 && r.events[0].kind === 'quiet' && /no sign of life/.test(r.events[0].line));
  goals.told(id, 1, r.events[0].sig);
  mail[mail.length - 1] = { ...mail[mail.length - 1], status: 'answered', answeredAt: iso(9000), say: 'Blue it is. Done.' };
  r = look({ mail });
  ok('…and if it was alive after all, its answer is still picked up', goals.get(id).groups[0].state === 'stopped' && r.events[0]?.sig === 'ended:m4');
  goals.told(id, 1, 'ended:m4');
  goals.setGroup(id, 1, { state: 'done' });
  ok('a group the brain marked done is not looked at again', look({ mail: [...mail, { id: 'm9', status: 'failed', createdAt: iso(99000), to: { id: 'id-one' }, error: 'x' }] }).events.length === 0 && goals.get(id).groups[0].state === 'done');

  // a session that was already there: its task went out as mail, after that it is watched as it is on disk
  goals.setGroup(id, 3, { state: 'working', msg: 'm5' });
  mail.push({ id: 'm5', status: 'answered', createdAt: iso(10000), answeredAt: iso(11000), to: { id: 'id-old', name: 'old one' }, say: 'c is half done.', resumedAs: 'id-copy', viaCopy: true });
  const rowAt = (state, at, text = 'All of c is closed now.') => () => [{ id: 'id-old', name: 'old one', state, turn: at ? { text, at } : null }];
  r = look({ mail, list: rowAt('working', 0) });
  ok('it answered through a copy while its own window is busy: the answer is still told', r.events.length === 1 && r.events[0].sig === 'ended:m5' && goals.get(id).groups[2].state === 'stopped' && goals.get(id).groups[2].session.id === 'id-old', r.events);
  goals.told(id, 3, 'ended:m5');
  r = look({ mail, list: rowAt('working', 0) });
  ok('after that, working in its own window shows as "working"', goals.get(id).groups[2].state === 'working' && r.events.length === 0);
  r = look({ mail, list: rowAt('asleep', T + 11000 - 60000) });
  ok('an old turn (from before its answer) is not news', r.events.length === 0);
  const later = Date.now() + 60000;
  r = look({ mail, list: rowAt('open', later) });
  ok('it ended a new turn by itself (you carried on in its window): told, with what it said', r.events.length === 1 && r.events[0].sig === `turn:${later}` && /ended a turn\. It said: "All of c is closed now\."/.test(r.events[0].line) && goals.get(id).groups[2].state === 'stopped', r.events);
  goals.told(id, 3, r.events[0].sig);
  ok('…once', look({ mail, list: rowAt('open', later) }).events.length === 0);
  let asked = 0;
  r = look({ mail, list: () => { asked++; return []; }, waiting: () => new Map([['id-old', { since: 77, name: 'old one', needs: 'Push to main?', blocked: true, jobId: 'j1' }]]) });
  ok('a background session stopped on a question: "waiting on you", on a card, and the full list is not even read', goals.get(id).groups[2].state === 'waiting on you' && r.events[0].sig === 'waits:77' && r.events[0].card === true && /is waiting on the user: "Push to main\?"/.test(r.events[0].line) && asked === 0, r.events);
  r = goals.check(goals.get(id), { mail, waiting: () => new Map([['id-old', { since: 78, name: 'old one', needs: 'Run it?', headless: true }]]) });
  ok('a wait Huddle shows no card for is told aloud instead', r.events[0].card === false);
  // the review's replay: one group, its mail answered, then the session itself waits, is answered, works, ends a turn
  {
    const p = goals.plan({ goal: 'replay', groups: [{ title: 'Solo', items: ['x'] }] }), pid = p.id; goals.start(pid); goals.setGroup(pid, 1, { state: 'working', msg: 'r1' });
    const rmail = [{ id: 'r1', goal: pid, status: 'answered', createdAt: iso(0), answeredAt: iso(1000), to: { id: 's1', name: 'solo' }, say: 'First answer.' }];
    const step = (world) => { const r = goals.check(goals.get(pid), { mail: rmail, ...world }); for (const c of r.patches) goals.setGroup(pid, c.n, c.patch, c.line); for (const e of r.events) goals.told(pid, e.n, e.sig); return { sigs: r.events.map(e => e.sig).join(), state: goals.get(pid).groups[0].state, heard: r.events.map(e => e.heard).join() }; };
    const row = (state, at) => () => [{ id: 's1', name: 'solo', state, turn: at ? { text: 'Second answer.', at } : null }], t2 = Date.now() + 120000;
    const s1 = step({}), s2 = step({ waiting: () => new Map([['s1', { since: 111, name: 'solo', needs: 'Go on?' }]]) }), s3 = step({ list: row('working', 0) }), s4 = step({ list: row('working', 0) }), s5 = step({ list: row('open', t2) }), s6 = step({ list: row('open', t2) }), s7 = step({});
    ok('an event that was told is never raised again, whatever was told after it', [s1, s2, s3, s4, s5, s6, s7].map(s => s.sigs).join('|') === `ended:r1|waits:111|||turn:${t2}||`, [s1, s2, s3, s4, s5, s6, s7]);
    ok('…and the record follows the session: stopped, waiting on you, working, working, stopped', [s1, s2, s3, s4, s5, s6].map(s => s.state).join() === 'stopped,waiting on you,working,working,stopped,stopped', [s1, s2, s3, s4, s5, s6]);
    ok('an answer to what Huddle sent for the goal is not marked as already heard', s1.heard === 'false');
    rmail.push({ id: 'r2', status: 'answered', createdAt: iso(200000), answeredAt: iso(201000), to: { id: 's1', name: 'solo' }, say: 'It stands at half.' }); // the user asked that session something themselves
    const s8 = step({});
    ok('an answer to something the user sent that session themselves is raised as already heard (Huddle reads it out as usual)', s8.sigs === 'ended:r2' && s8.heard === 'true', s8);
    ok('the told list is kept short', (() => { for (let i = 0; i < 30; i++) goals.told(pid, 1, `x:${i}`); const t = goals.get(pid).groups[0].told; return t.length === 20 && t[19] === 'x:29'; })());
    goals.close(pid, 'dropped');
  }
  goals.close(id);
  ok('a closed goal is not watched', goals.check(goals.get(id), { mail }).events.length === 0);
}

fs.rmSync(HOME, { recursive: true, force: true });
console.log(`\n${n} checks passed`);

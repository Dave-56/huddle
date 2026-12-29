// node pipe/errands-test.js : what has happened to an errand, worked out from made-up mailbox records and sessions.
// Nothing is read from disk, nothing is sent or started.
const assert = require('node:assert');
const errands = require('./errands');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const T = Date.now(), iso = (ms) => new Date(T + ms).toISOString(), ME = { name: 'You (menu bar)' };
const msg = (o = {}) => ({ id: 'm1', from: ME, to: { id: 'id-billing', name: 'billing' }, text: 'Merge your pull request.', status: 'queued', createdAt: iso(-60000), reply: null, error: null, errand: errands.start('  tell billing to   merge its pull request ', T - 60000), ...o });
const row = (o = {}) => ({ id: 'id-billing', name: 'billing', state: 'asleep', turn: { text: 'Merged it now.', at: T }, ...o });
const check = (m, list = [], mail = [m], now = T) => errands.check(m, { mail, list: () => list, now });

let m = msg();
ok('a new errand: your words, open, nothing told', m.errand.said === 'tell billing to merge its pull request' && m.errand.state === 'open' && m.errand.told.length === 0 && m.errand.at === iso(-60000), m.errand);
ok('a message without an errand is nothing', errands.check({ id: 'x', status: 'answered', reply: 'hi' }) === null && errands.check(null) === null);
ok('while it is on its way there is nothing to tell', check(m) === null && check(msg({ status: 'waking' })) === null);
ok('a send that failed closes it (it is said as a failed send)', check(msg({ status: 'failed', error: 'x' })).close === 'it was not sent');
ok('nobody closed it in a day: let go', check(m, [], [m], T + errands.DAY).close === 'a day old' && check(m, [], [m], T + errands.DAY - 120000) === null);

m = msg({ status: 'answered', answeredAt: iso(-30000), say: 'Done, I merged it.', reply: 'Done, I merged it.\n\nDetails.' });
let e = check(m, [row({ turn: { text: 'Done, I merged it.', at: T - 31000 } })]);
ok('its answer is the first event: the spoken part, not yet heard', e.sig === 'answer:m1' && e.kind === 'answer' && e.text === 'Done, I merged it.' && e.heard === false, e);
ok('an answer that ends on a choice is left to the question Huddle already asks', check({ ...m, decide: { title: 'Squash or merge?', choices: [] } }).close === 'it asks you a question');
const lines = errands.lines(m, e);
ok('the brain is woken with your words, what was sent, what it said, and to look for itself', /^An errand you own\. The user said: "tell billing to merge its pull request"\. Huddle sent session "billing" this: "Merge your pull request\."$/.test(lines[0]) && lines[1] === '"billing" has answered: "Done, I merged it."' && /look for yourself/.test(lines[2]) && lines.length === 3, lines);

// done: told and closed; nothing is raised again
let done = { ...m, errand: errands.told(m.errand, e.sig, 'done', 'Merged: pull request 26 is in main.', T) };
ok('told: the event is remembered, with the line still to say', done.errand.state === 'done' && done.errand.told.join() === 'answer:m1' && done.errand.toldAt === T && done.errand.say === 'Merged: pull request 26 is in main.');
ok('a line not yet said is raised until it is (a restart in between loses nothing)', JSON.stringify(check(done, [row({ turn: { text: 'more', at: T + 60000 } })])) === '{"say":"Merged: pull request 26 is in main."}');
done = { ...done, errand: errands.spoken(done.errand) };
ok('said: off the record, and a closed errand raises nothing more, whatever the session does', !('say' in done.errand) && done.errand.state === 'done' && check(done, [row({ turn: { text: 'more', at: T + 60000 } })], [done], T + 70000) === null);
ok('told with nothing to say keeps no line', !('say' in errands.told(m.errand, e.sig, 'open', '', T)));

// still working: followed into a later turn
let open = { ...m, errand: errands.told(m.errand, e.sig, 'open', '', T - 20000) };
ok('the same turn it answered with is not a later turn', check(open, [row({ turn: { text: 'Done, I merged it.', at: T - 31000 } })]) === null && check(open, [row({ turn: { text: 'x', at: T - 18000 } })]) === null);
ok('while the session works, nothing', check(open, [row({ state: 'working' })]) === null);
ok('no such session on the list, or one with no finished turn: nothing', check(open, []) === null && check(open, [row({ turn: { askAt: T } })]) === null);
e = check(open, [row()]);
ok('it ended another turn: that is the next event', e.sig === `turn:${T}` && e.kind === 'turn' && e.text === 'Merged it now.' && e.heard === false, e);
ok('…put to the brain as a later turn', errands.lines(open, e)[1] === '"billing" has since ended another turn. It said: "Merged it now."');
let after = { ...open, errand: errands.told(open.errand, e.sig, 'open', '', T + 1000) };
ok('told once, that turn is never raised again', check(after, [row()], [after], T + 2000) === null && after.errand.told.join() === `answer:m1,turn:${T}`);

// something else was sent to the same session meanwhile
const other = (o) => ({ id: 'm2', from: ME, to: { id: 'id-billing', name: 'billing' }, text: 'what port?', createdAt: iso(-10000), ...o });
ok('while something newer is on its way to that session, wait', check(open, [row()], [other({ status: 'waking' }), open]) === null);
e = check(open, [row()], [other({ status: 'answered', answeredAt: iso(1000) }), open]);
ok('a turn that answers something else you sent: raised, marked as already heard', e.kind === 'turn' && e.heard === true && /Huddle already read this answer to them/.test(errands.lines(open, e)[1]), e);
ok('a newer errand to the same session takes over', check(open, [row()], [other({ status: 'queued', errand: errands.start('again') }), open]).close === 'a newer errand went to the same session');
ok('mail to another session, or a group\'s part, does not count', check(open, [row()], [other({ to: { id: 'id-other' }, status: 'waking' }), other({ id: 'm3', team: 'r1', status: 'waking' }), open]).kind === 'turn');

let long = open; for (let i = 1; i < errands.MAX; i++) long = { ...long, errand: errands.told(long.errand, `turn:${i}`, 'open', '', T - 20000) };
ok('a session that keeps taking turns is not followed for ever', long.errand.told.length === errands.MAX && check(long, [row()]).close === 'followed long enough');
const closed = errands.close(open.errand, 'a day old');
ok('closing an open errand drops it; one that was done stays done', closed.state === 'dropped' && closed.why === 'a day old' && errands.close(done.errand, 'x').state === 'done');
ok('a new session (no id until it answers) is followed by its record', check(msg({ to: { id: null, name: 'Fix timer' }, status: 'answered', answeredAt: iso(0), reply: 'Fixed.' })).text === 'Fixed.');

console.log(`\n${n} checks passed`);

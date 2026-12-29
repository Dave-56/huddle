// node menubar/after-test.js : what a session says after your answer went to it. No app, no sessions, no sound.
const assert = require('node:assert');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
let t = 0, said = { a: 'Shall I ship it?' }, state = { a: 'waiting' };
const a = require('./after')({ answerOf: (id) => { if (id === 'boom') throw new Error('gone'); return said[id]; }, stateOf: (id) => state[id], now: () => t });
a.sent('a', 'landing page'); state.a = 'working';
t = 1000; ok('just sent: nothing yet', a.due().length === 0);
t = 5000; said.a = 'Looking at the tests first.'; ok('still working: a line on the way is not its answer', a.due().length === 0);
state.a = 'open'; t = 6500; ok('stopped, new message, first look: not yet', a.due().length === 0);
state.a = 'working'; said.a = 'Shipped. All checks pass.'; t = 8000; ok('it went on working: still nothing', a.due().length === 0);
state.a = 'open'; t = 9500; a.due(); t = 11000;
let d = a.due(); ok('stopped and unchanged on two looks: that is its reply', d.length === 1 && d[0].reply === 'Shipped. All checks pass.' && d[0].name === 'landing page', d);
ok('it is given once', a.due().length === 0 && a.waiting().length === 0);
said.b = 'Old message'; state.b = 'open'; t = 20000; a.sent('b', 'tempo'); t = 30000; a.due(); a.due();
ok('its old message is never read out as the reply', a.due().length === 0 && a.waiting().join() === 'b');
t = 20000 + 31 * 60000; ok('silent for half an hour: given up on', a.due().length === 0 && a.waiting().length === 0);
a.sent('boom', 'x'); a.sent(null, 'y'); t += 10000; ok('a session that cannot be read breaks nothing; no id is not followed', a.due().length === 0 && a.waiting().join() === 'boom');
console.log(`\n${n} checks passed`);

// node menubar/closed-test.js : a card you closed with × stays closed. Offline: a throwaway folder, no app, no session.
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const closed = require('./closed');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-closed-')), 'Huddle', 'closed.json');

const q = { blocked: true, asked: true, needs: 'Run the first real chat search in Comet, or wait until you are at the Mac?', since: 1000 };
const key = closed.sessionKey('abc', q);
ok('a question is closed by its own words, not by when the session last wrote its status', key === closed.sessionKey('abc', { ...q, since: 99999 }) && /^s:abc:q:[0-9a-f]{12}$/.test(key), key);
ok('the same words with other spacing or capitals are the same question', key === closed.sessionKey('abc', { ...q, needs: '  RUN the first real chat search in Comet,\n or wait until you are at the Mac? ' }));
ok('a new question from the same session is a new card', key !== closed.sessionKey('abc', { ...q, needs: 'Which browser should I use?' }));
ok('the same words from another session are another card', key !== closed.sessionKey('xyz', q));
const prompt = { needs: 'Wants your permission to go on', since: 1000 };
ok('a permission prompt has no words of its own on disk: it is closed by when it came up', closed.sessionKey('abc', prompt) === 's:abc:1000' && closed.sessionKey('abc', { ...prompt, since: 2000 }) === 's:abc:2000');

let c = closed.open({ file, seed: ['m:old'] });
ok('nothing is closed at first, except what the app says was already waiting', !c.has(key) && c.has('m:old'));
c.add(key);
ok('closing a card closes it', c.has(key));
c = closed.open({ file });
ok('it is still closed after a restart', c.has(key));
ok('what the app seeded is not written down (it is worked out again at every start)', !c.has('m:old') && !/m:old/.test(fs.readFileSync(file, 'utf8')));
ok('answering it later opens it again', c.delete(key) === true && !c.has(key) && !closed.open({ file }).has(key));
c.add('c:1:5'); c.add(key);
const later = closed.open({ file, now: () => Date.now() + 31 * 86400000 });
ok('a card closed more than 30 days ago is forgotten', !later.has(key) && !later.has('c:1:5'));
fs.writeFileSync(file, 'not json');
const broken = closed.open({ file });
broken.add('m:1');
ok('a broken file is started again, not a crash', broken.has('m:1') && closed.open({ file }).has('m:1'));
const nowhere = closed.open({ file: path.join(file, 'cannot', 'closed.json') }); // its folder is a file: nothing can be written
nowhere.add('m:2');
ok('when it cannot be saved, the card still stays closed until the app quits', nowhere.has('m:2'));
console.log(`\n${n} checks passed`);

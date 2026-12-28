// The note an open session gets about what its copy did: written by copies.js, handed over once by copy-note.sh,
// and the hook entry menubar/setup.js writes into Claude Code's settings.json.
// usage: node copies-test.js   (throwaway HOME and CLAUDE_CONFIG_DIR; never touches the real ones)
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'copies-test-'));
process.env.HOME = home; process.env.CLAUDE_CONFIG_DIR = path.join(home, 'cc');
const copies = require('./copies');
let failed = 0;
const ok = (name, pass, more = '') => { if (!pass) failed++; console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : ' ' + more}`); };
const hook = (id, env = {}) => execFileSync('sh', [copies.HOOK], { input: JSON.stringify({ session_id: id, hook_event_name: 'UserPromptSubmit', prompt: 'was it merged? "session_id":"other"' }), env: { PATH: process.env.PATH, HOME: home, ...env }, encoding: 'utf8' });

const id = '11111111-2222-3333-4444-555555555555';
const m = { from: { name: 'You (menu bar)' }, to: { id, name: 'installer' }, text: 'Yes, go ahead and commit it.' };
ok('no note: the hook prints nothing', hook(id) === '');
ok('a note is left', copies.leave(m, 'Done. Merged as pull request twelve.') === true);
ok('a session Huddle woke itself is not told', hook(id, { HUDDLE_UNATTENDED: '1' }) === '');
ok('another session is not told', hook('99999999-2222-3333-4444-555555555555') === '');
copies.leave({ ...m, from: { name: 'signals' }, text: 'Second ask' }, 'Second answer');
const out = hook(id);
ok('the open session gets what was asked and answered', out.includes('Asked: Yes, go ahead and commit it.') && out.includes('The copy answered: Done. Merged as pull request twelve.'), out);
ok('it says who asked', out.includes('The user, speaking to Huddle,') && out.includes('The session "signals"'));
ok('both notes arrive together', out.includes('Second answer'));
ok('told once: the next prompt gets nothing', hook(id) === '' && fs.readdirSync(copies.dir()).length === 0);
ok('a long answer is cut', copies.note(m, 'x'.repeat(9000)).length < 4500);
ok('an id that is not an id leaves no file', copies.leave({ ...m, to: { id: '../../x' } }, 'a') === false && copies.leave({ ...m, to: {} }, 'a') === false);

// the settings.json entry
const { hook: register } = require('../menubar/setup');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json');
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const cmd = `sh ${JSON.stringify(copies.HOOK)}`;
ok('no settings file: one is written', register().state === 'registered' && read().hooks.UserPromptSubmit[0].hooks[0].command === cmd);
ok('second run changes nothing', register().state === 'ok' && !fs.existsSync(file + '.before-huddle'));
fs.writeFileSync(file, JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }], UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'theirs' }, { type: 'command', command: 'sh "/old/place/pipe/copy-note.sh"' }] }] } }));
ok('other settings and hooks are kept, an old Huddle entry is replaced', register().state === 'registered' && read().model === 'x' && read().hooks.Stop[0].hooks[0].command === 'mine'
  && JSON.stringify(read().hooks.UserPromptSubmit.map((g) => g.hooks.map((h) => h.command))) === JSON.stringify([['theirs'], [cmd]]), JSON.stringify(read().hooks));
ok('the file from before is kept once', JSON.parse(fs.readFileSync(file + '.before-huddle', 'utf8')).hooks.UserPromptSubmit[0].hooks.length === 2);
fs.writeFileSync(file, '{ not json');
ok('a settings file that is not valid JSON is left alone', register().state === 'failed' && fs.readFileSync(file, 'utf8') === '{ not json');

fs.rmSync(home, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);

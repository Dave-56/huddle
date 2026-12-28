#!/usr/bin/env node
// Save your Gemini key for Huddle:  node pipe/key.js   (or `npm run key` in menubar/ or pipe/)
//
// Asks for the key without showing it, checks it with Google, and stores it in the macOS Keychain as `gemini-api-key`,
// which is where pipe/live.js reads it. The key is never written to a file, printed, or put on a command line.
//   node pipe/key.js --check    is a key saved, and does Google accept it?
//   node pipe/key.js --remove   delete the saved key
// Piped input works too:  pbpaste | node pipe/key.js
const { execFileSync, spawnSync } = require('node:child_process');

const NAME = 'gemini-api-key';
const SECURITY = process.env.HUDDLE_SECURITY_BIN || 'security'; // tests point this at a stand-in
const MODELS = process.env.HUDDLE_KEY_CHECK_URL || 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
const WHERE = 'https://aistudio.google.com/apikey';

const sec = (args) => execFileSync(SECURITY, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
function saved() { try { return sec(['find-generic-password', '-s', NAME, '-w']).trim() || null; } catch { return null; } }
// An item saved earlier under another account name (e.g. your login name) is updated in place, so there is never two.
function account() { try { return (sec(['find-generic-password', '-s', NAME]).match(/"acct"<blob>="([^"]*)"/) || [])[1] || 'huddle'; } catch { return 'huddle'; } }

// → 'ok' | 'refused' (Google says the key is wrong) | 'unknown' (offline, or Google is having a bad moment)
async function check(key) {
  if (process.env.HUDDLE_KEY_CHECK === 'off') return 'unknown';
  try {
    const r = await fetch(MODELS, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(8000) });
    if (r.ok) return 'ok';
    return [400, 401, 403].includes(r.status) ? 'refused' : 'unknown';
  } catch { return 'unknown'; }
}

// Through `security -i`, which reads its commands from stdin: the key is never an argument another program could list.
function store(key) {
  const r = spawnSync(SECURITY, ['-i'], { input: `add-generic-password -U -s ${NAME} -a "${account()}" -w "${key}"\n`, encoding: 'utf8' });
  return r.status === 0 && saved() === key;
}

function ask(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return new Promise((resolve) => { let all = ''; stdin.setEncoding('utf8'); stdin.on('data', (d) => { all += d; }); stdin.on('end', () => resolve(all)); });
  return new Promise((resolve) => {
    stdout.write(question);
    let all = '';
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const done = (v) => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', on); stdout.write('\n'); resolve(v); };
    const on = (d) => {
      for (const c of d) {
        if (c === '\u0003') { done(null); return; }                 // Ctrl-C
        if (c === '\r' || c === '\n') { done(all); return; }
        if (c === '\u007f' || c === '\b') all = all.slice(0, -1);
        else if (c >= ' ') all += c;
      }
    };
    stdin.on('data', on);
  });
}

async function main(argv) {
  const say = (s) => console.log(s);
  if (process.platform !== 'darwin') { say('Huddle keeps its key in the macOS Keychain, so this only runs on a Mac.'); return 1; }
  if (argv.includes('--remove')) {
    if (!saved()) { say('No Gemini key is saved.'); return 0; }
    try { sec(['delete-generic-password', '-s', NAME]); } catch { say('Could not remove it. Open Keychain Access and delete "gemini-api-key".'); return 1; }
    say('Removed. Huddle will use the Mac voice after a restart.'); return 0;
  }
  if (argv.includes('--check')) {
    const k = process.env.GEMINI_API_KEY || saved();
    if (!k) { say(`No Gemini key is saved. Make one at ${WHERE}, then run this again without --check.`); return 2; }
    const c = await check(k);
    say(c === 'ok' ? 'A Gemini key is saved and Google accepts it.' : c === 'refused' ? 'A Gemini key is saved, but Google refuses it. Make a new one and save it again.' : 'A Gemini key is saved. Could not reach Google to check it.');
    return c === 'refused' ? 1 : 0;
  }
  if (process.stdin.isTTY) {
    say(`Huddle hears you and speaks with Google's Gemini. Without a key it still works, with the Mac's built-in voice.`);
    say(`1. Make a key (free to start): ${WHERE}`);
    say('2. Copy it and paste it here. It is not shown, and it goes only into your Mac\'s Keychain.\n');
  }
  const typed = await ask(saved() ? 'Gemini key (replaces the saved one): ' : 'Gemini key: ');
  if (typed === null) { say('Stopped. Nothing was saved.'); return 1; }
  const key = typed.trim();
  if (!key) { say('Nothing was pasted. Nothing was saved.'); return 1; }
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(key)) { say('That does not look like a Gemini key (letters, numbers, - and _ only, no spaces). Nothing was saved.'); return 1; }
  const c = await check(key);
  if (c === 'refused') { say(`Google refuses that key. Nothing was saved. Copy it again from ${WHERE}.`); return 1; }
  if (!store(key)) { say('The Keychain did not take the key. Nothing was saved.'); return 1; }
  say(c === 'ok' ? 'Saved. Google accepts the key.' : 'Saved. Could not reach Google to check it; Huddle will try it when you next talk.');
  say('Quit Huddle and start it again to use it.');
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
// Save a key the app hands over (copied by the user): checked with Google first. → { ok, why }
async function use(text) {
  const key = String(text || '').trim();
  if (key.length < 20 || key.length > 200 || /\s/.test(key)) return { ok: false, why: 'What you copied does not look like a Gemini key. Copy the key, then try again.' };
  const seen = await check(key);
  if (seen === 'refused') return { ok: false, why: 'Google refused that key. Copy it again from Google AI Studio.' };
  if (!store(key)) return { ok: false, why: 'The key could not be saved in your Keychain.' };
  return { ok: true, why: seen === 'ok' ? '' : 'Saved. Google could not be reached to check it.' };
}
module.exports = { main, check, saved, use, NAME, WHERE };

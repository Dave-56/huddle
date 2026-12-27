// Drives the streaming way to understand you (pipe/live.js) in the real app, with REAL Gemini and no mic or speaker:
// the request is spoken into a file by the Mac's `say` and handed to the app the way the mic helper's recording is.
// Throwaway HOME; the key comes in through the environment (it is not in a throwaway Keychain):
//
// This is the OLD way (Gemini decides by itself), used only with the brain off: HUDDLE_BRAIN=old. With the brain on, Gemini
// only hears (pipe/live-hear-test.js).
//
//   cd menubar && GEMINI_API_KEY=$(security find-generic-password -s gemini-api-key -w) HOME=$(mktemp -d) HUDDLE_LIVE=gemini HUDDLE_BRAIN=old \
//     HUDDLE_DEV=live-app-test.js npx electron . --user-data-dir=$(mktemp -d)
//
// Checks: the plan comes from Gemini (Claude's understanding step is never started), the message goes to the session you
// named, and with no usable plan from Gemini the same request falls back to the usual way.
const { app } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ talk, voice, mailbox }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const bin = path.join(HOME, '.local', 'bin'), log = path.join(HOME, 'claude.jsonl'); fs.mkdirSync(bin, { recursive: true });
  // The fake claude: the understanding step answers "ask signals" (so a fallback is visible); a woken session just replies.
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env python3
import sys, json
p = sys.argv[sys.argv.index('-p') + 1] if '-p' in sys.argv else ''
brain = 'understanding step of Huddle' in p
open(${JSON.stringify(log)}, 'a').write(json.dumps('BRAIN' if brain else 'WAKE') + '\\n')
r = json.dumps({'action': 'ask', 'to': 2, 'message': 'from the usual way', 'confident': True}) if brain else 'Say: Done.\\n\\nDone.'
print(json.dumps({'type': 'result', 'is_error': False, 'result': r, 'session_id': 'x'}))
`, { mode: 0o755 });
  const P = path.join(HOME, '.claude', 'projects', 'p'); fs.mkdirSync(P, { recursive: true });
  const seed = (id, name, asked, min) => { const f = path.join(P, id + '.jsonl'); fs.writeFileSync(f, [{ type: 'agent-name', agentName: name, sessionId: id }, { type: 'last-prompt', lastPrompt: asked }, { type: 'user', cwd: HOME, sessionId: id, timestamp: new Date().toISOString(), message: { role: 'user', content: asked } }].map(x => JSON.stringify(x)).join('\n') + '\n'); const t = new Date(Date.now() - min * 60000); fs.utimesSync(f, t, t); };
  seed('11111111-1111-4111-8111-111111111111', 'landing page', 'rewrite the headline on the landing page', 5);
  seed('22222222-2222-4222-8222-222222222222', 'billing webhooks', 'why do the Stripe webhooks fail on retries', 9);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(80); } return null; };
  const calls = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
  const pcm = (text) => { const a = path.join(HOME, 'c.aiff'), w = path.join(HOME, 'c.wav'); execFileSync('say', ['-o', a, text]); execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', a, w]); const b = fs.readFileSync(w); return b.subarray(b.indexOf('data') + 8); };
  voice.say = (_t, { done } = {}) => done && setTimeout(done, 50); voice.stopSaying = () => {};
  // The mic helper, played by the test: hands the sound over at talking speed, then says you stopped.
  let script = null, gotPcm = null;
  voice.listen = (cb, opts) => {
    gotPcm = typeof opts.pcm === 'function';
    (async () => { const { sound, quick } = script; await sleep(300); for (let at = 0; sound && at < sound.length; at += 3200) { opts.pcm?.(sound.subarray(at, at + 3200)); await sleep(100); } cb({ t: 'final', text: quick, audio: null, hints: [] }); })();
    return { stop() {} };
  };
  await sleep(1500);
  try {
    script = { sound: pcm('Ask billing webhooks whether the retry fix is live yet.'), quick: 'ask billing web hooks weather the retry fix is live yet' };
    const t = Date.now(); talk({ hold: true });
    const m = await until(() => mailbox.all().find(x => x.to.name === 'billing webhooks'));
    ok('streaming is on: the app asks for the sound itself', gotPcm === true);
    ok('spoken request → sent to the session you named', !!m, mailbox.all().map(x => x.to.name));
    ok('the plan came from Gemini: Claude\'s understanding step never ran', !calls().includes('BRAIN'), calls());
    ok('what goes to the session is your request, as Gemini heard it', m && /retry fix/i.test(m.text) && /live/i.test(m.text), m?.text);
    console.log(`      (whole trip incl. speaking the 3 s request and the 1.6 s send countdown: ${Date.now() - t} ms)`);
    await sleep(2500);

    script = { sound: null, quick: 'ask landing page for the new headline' }; // Gemini hears nothing → no usable plan
    talk({ hold: true });
    const f = await until(() => mailbox.all().find(x => x.text === 'from the usual way'), 15000);
    ok('no plan from Gemini: the same request falls back to the usual way', !!f && calls().includes('BRAIN'), { calls: calls(), box: mailbox.all().map(x => x.text) });
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};

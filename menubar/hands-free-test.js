// Hands-free: hold ⌥ once, then just talk; Huddle answers and listens again until you say you are done.
// Drives the real app with a made-up mic, speaker and brain. It never takes the keyboard (the ⌥ watcher and the browser are
// off) and never reaches Gemini or Huddle's voice service (a made-up key, HUDDLE_LIVE=off).
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && HOME=$H GEMINI_API_KEY=made-up HUDDLE_NO_KEYCHAIN=1 HUDDLE_LIVE=off HUDDLE_VOICE_URL= HUDDLE_DEV=hands-free-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, talk, voice, bubble, brainIs, call, settings }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
  const js = (code) => bubble.webContents.executeJavaScript(code);
  const hint = () => js(`document.getElementById('hint').textContent`), status = () => js(`document.getElementById('status').textContent`);

  // The speaker: remembers what was said; endSpeech() = the sound is over. The mic: each one that was opened, and how.
  const said = []; let finish = null;
  voice.say = (t, { done } = {}) => { said.push(t); finish = done || null; };
  voice.stopSaying = () => { const f = finish; finish = null; f && f(); }; // cut-off speech "ends" too, as the real one does
  const endSpeech = () => { const f = finish; finish = null; f && f(); };
  const mics = [];
  voice.listen = (cb, opts) => { const m = { cb, opts, stopped: false, open: true, heard: '' }; mics.push(m); return { stop() { m.stopped = true; setTimeout(() => { m.open = false; cb({ t: 'final', text: m.heard }); }, 20); } }; };
  voice.drop = () => {};
  const mic = () => mics[mics.length - 1], openMics = () => mics.filter(m => m.open && !m.stopped).length;
  const speak = (text) => { const m = mic(); m.heard = text; m.cb({ t: 'partial', text }); m.open = false; m.cb({ t: 'final', text }); };
  const quietRound = () => { const m = mic(); m.open = false; m.cb({ t: 'final', text: '' }); }; // the helper gave up after a few seconds of nothing
  // The brain: answers from a list, and remembers what it was asked and told.
  const heard = [], nows = []; let plans = [];
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  brainIs({ understand: async (text, _who, now) => { heard.push(text); nows.push(now); return plan(plans.shift() || { reply: 'ok' }); }, note() {}, busy: () => false, close() {} });

  await sleep(1500);
  try {
    // 1. hold ⌥ once and say something → Huddle answers → the mic opens by itself, and again, and again
    plans = [{ reply: 'Tempo is your payments research.' }, { reply: 'It wants a Monid account.' }];
    talk({ hold: true });
    ok('holding ⌥ opens the mic as before', mics.length === 1 && mic().opts.hold === true && !call.active);
    speak('what is tempo about?');
    ok('Huddle answers aloud, and the mic is closed while it talks', await until(() => said[0] === 'Tempo is your payments research.') && openMics() === 0, { said, open: openMics() });
    ok('hands-free is now on', call.active === true);
    await sleep(700);
    ok('as long as Huddle is talking the mic stays closed', mics.length === 1 && openMics() === 0, mics.length);
    endSpeech();
    ok('it stops talking: the mic opens by itself, no key, and a short pause ends your turn', await until(() => mics.length === 2) && mic().opts.hold === false && mic().opts.silence === 1.5, mic().opts);
    ok('the wave says how to stop', (await hint()) === 'Hands-free. Say "close" when you are done.' && bubble.isVisible(), await hint());
    quietRound();
    ok('you say nothing for a while: it keeps listening (a new mic), and nothing is worked out', await until(() => mics.length === 3) && heard.length === 1 && said.length === 1, { mics: mics.length, heard: heard.length });
    speak('and what does it need?');
    ok('what you say next goes to Huddle with no key, and it answers', await until(() => heard[1] === 'and what does it need?' && said[1] === 'It wants a Monid account.'), { heard, said });
    ok('the brain is told hands-free is on, from the first thing you said', nows[0]?.handsFree === true && nows[1]?.handsFree === true, nows.map(n => !!n?.handsFree));
    endSpeech();
    ok('…and the mic opens again', await until(() => mics.length === 4));

    // 2. Huddle never hears itself: something it says while the mic is open and quiet closes the mic first
    plans = [{ reply: 'Checkout finished its tests.' }];
    const idle = mic(); idle.heard = 'checkout finished its'; // what a mic left open would have picked up from the speaker
    await act('what did checkout say?'); // stands in for Huddle speaking by itself (an answer arriving)
    ok('Huddle speaks: the open mic was closed first', said[2] === 'Checkout finished its tests.' && idle.stopped === true && openMics() === 0, { said: said[2], stopped: idle.stopped });
    await sleep(300);
    ok('and whatever that mic still handed back is thrown away, not answered', heard.length === 3 && !heard.includes('checkout finished its'), heard);
    endSpeech();
    ok('after it has spoken the mic opens again', await until(() => mics.length === 5 && openMics() === 1));

    // 3. you are in the middle of a sentence when Huddle has something to say: you go first
    plans = [{ reply: 'An answer that arrives while you talk.' }, { reply: 'Yes, send it.' }];
    mic().cb({ t: 'partial', text: 'hold on I am still' });
    await act('a line from elsewhere');
    ok('Huddle does not talk over you', said.length === 3 && openMics() === 1 && mic().stopped === false, { said: said.length });
    speak('hold on I am still thinking, should I send it?');
    ok('your sentence is answered first', await until(() => said[3] === 'Yes, send it.'), said);
    endSpeech();
    ok('then Huddle says what it was holding, before it listens again', await until(() => said[4] === 'An answer that arrives while you talk.') && openMics() === 0, said);
    endSpeech();
    ok('and listens again', await until(() => openMics() === 1 && !mic().stopped), openMics());

    // 4. "okay Huddle, never mind, close": it stops listening
    let n = mics.length, h = heard.length;
    speak('Okay, Huddle. Never mind. Close.');
    ok('it closes at once, without asking the brain', await until(() => !call.active) && heard.length === h, { active: call.active, heard: heard.length - h });
    ok('the wave says Closed', await until(async () => (await status()) === 'Closed'), await status());
    await sleep(1200);
    ok('and the mic stays closed', mics.length === n && openMics() === 0, mics.length - n);
    ok('then the wave goes away', await until(() => !bubble.isVisible(), 3000));

    // 5. said in other words: the brain understands it
    plans = [{ reply: 'Sure.' }, { action: 'close' }];
    talk({ hold: true }); speak('are you there?'); await until(() => said[5] === 'Sure.'); endSpeech();
    ok('hold ⌥ again: hands-free is back on', await until(() => call.active && openMics() === 1));
    n = mics.length;
    speak('I think we are good for today, thanks');
    ok('"we are good for today": the brain says you are done, and it closes', await until(() => !call.active), call.active);
    await sleep(1200);
    ok('the mic stays closed', mics.length === n && openMics() === 0);

    // 6. talk that is not for Huddle is ignored, and it keeps listening
    plans = [{ reply: 'Yes.' }, { action: 'none' }];
    talk({ hold: true }); speak('still there?'); await until(() => said[6] === 'Yes.'); endSpeech(); await until(() => openMics() === 1);
    n = said.length; const m6 = mics.length;
    speak('can you pass me the salt, love');
    ok('someone else was meant: nothing is said or sent', await until(() => heard.includes('can you pass me the salt, love')) && (await sleep(400), said.length === n), said.slice(n));
    ok('and Huddle keeps listening', await until(() => mics.length === m6 + 1 && openMics() === 1) && call.active);

    // 7. holding ⌥ during hands-free does not open a second mic
    talk({ hold: true }); await sleep(200);
    ok('⌥ while the mic is open: still one mic', openMics() === 1, openMics());
    speak('Close.'); await until(() => !call.active);

    // 8. nothing said for the set time: it closes by itself
    settings.handsFreeIdleMin = 0.03; // 1.8 s
    plans = [{ reply: 'Hi.' }];
    talk({ hold: true }); speak('hello'); await until(() => said[said.length - 1] === 'Hi.'); endSpeech(); await until(() => openMics() === 1);
    const t0 = Date.now();
    for (let i = 0; i < 12 && call.active; i++) { await sleep(300); if (openMics()) quietRound(); }
    ok('quiet for the set time: hands-free closes by itself', !call.active && Date.now() - t0 > 1500 && Date.now() - t0 < 4500, { active: call.active, ms: Date.now() - t0 });
    delete settings.handsFreeIdleMin;

    // 9. switched off: Huddle works as before (hold ⌥ every time)
    settings.handsFree = 'off';
    plans = [{ reply: 'Off it is.' }];
    n = mics.length;
    talk({ hold: true }); speak('one more'); await until(() => said[said.length - 1] === 'Off it is.'); endSpeech();
    await sleep(1200);
    ok('"handsFree": "off": after the answer the mic stays closed', !call.active && mics.length === n + 1 && openMics() === 0, { active: call.active, mics: mics.length - n });
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};

// Hands-free: hold ⌥ once, then just talk. One mic opens and stays open for the whole conversation: Huddle answers, you
// answer, short answers are not lost, and the mic is never closed because Huddle talks.
// Drives the real app with a made-up mic (both the ⌥ one and the open one), Gemini ear, speaker and brain. It never takes
// the keyboard (the ⌥ watcher and the browser are off), opens no real mic, makes no sound and reaches no service.
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && HOME=$H GEMINI_API_KEY=made-up HUDDLE_NO_KEYCHAIN=1 HUDDLE_VOICE_URL= HUDDLE_DEV=hands-free-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, talk, voice, bubble, brainIs, earIs, live, call, settings, mailbox }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
  const js = (code) => bubble.webContents.executeJavaScript(code);
  const hint = () => js(`document.getElementById('hint').textContent`), status = () => js(`document.getElementById('status').textContent`);
  const log = () => { try { return fs.readFileSync(path.join(HOME, 'Huddle', 'huddle.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l).ev); } catch { return []; } };

  // The speaker: remembers what was said; endSpeech() = the sound is over.
  const said = []; let finish = null;
  voice.say = (t, { done } = {}) => { said.push(t); finish = done || null; };
  voice.stopSaying = () => { const f = finish; finish = null; f && f(); }; // cut-off speech "ends" too, as the real one does
  const endSpeech = () => { const f = finish; finish = null; f && f(); };
  // The ⌥ mic (HuddleListen): each one that was opened.
  const mics = [];
  voice.listen = (cb, opts) => { const m = { cb, opts, stopped: false, open: true, heard: '' }; mics.push(m); return { stop() { m.stopped = true; setTimeout(() => { m.open = false; cb({ t: 'final', text: m.heard }); }, 20); } }; };
  voice.drop = () => {};
  live.hear = () => ({ feed() {}, stop: async () => null, cancel() {} }); // ⌥: Gemini has nothing, the helper's own words are used
  const keyMic = () => mics[mics.length - 1];
  const holdAndSay = (text) => { talk({ hold: true }); const m = keyMic(); m.heard = text; m.cb({ t: 'partial', text }); m.open = false; m.cb({ t: 'final', text }); };
  // The open mic (ears.js): each time it was opened. fail = the next one cannot be opened.
  const ears = []; let failNext = null;
  earIs({ open(o) { const e = { o, open: true }; ears.push(e);
    if (failNext) { const why = failNext; failNext = null; e.open = false; const ready = Promise.reject(new Error(why)); ready.catch(() => {}); setTimeout(() => o.closed('the mic did not open'), 5); return { ready, close() {} }; }
    return { ready: Promise.resolve({ echoCancellation: true }), close() { if (e.open) { e.open = false; o.closed('closed'); } } }; } });
  const ear = () => ears[ears.length - 1], openEars = () => ears.filter(e => e.open).length;
  const chunk = (amp) => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(i % 2 ? amp : -amp, i * 2); return b; };
  const sound = async (amp, n) => { for (let i = 0; i < n; i++) { if (ear().open) ear().o.pcm(chunk(amp)); await sleep(10); } };
  const loud = (n = 3) => sound(6000, n), hush = (n = 5) => sound(30, n);
  // Gemini's ear (pipe/live.js listen): each connection that was opened, and how much sound it was given.
  const turns = [];
  live.listen = (o) => { const t = { o, fed: 0, stopped: false, cancelled: false }; turns.push(t); return { feed(b) { t.fed += b.length; }, stop() { t.stopped = true; }, cancel() { t.cancelled = true; } }; };
  const turn = () => turns[turns.length - 1];
  const startTalking = async () => { const n = turns.length; await sleep(1050); await loud(); if (turns.length !== n + 1) return false; turn().o.onStart(); return true; }; // 1.05 s: past the pause after a sound that was not speech
  const sayOpen = async (text) => { if (!(await startTalking())) return false; turn().o.onPartial(text); turn().o.onHeard(text, 120); return true; };
  // The brain: answers from a list, and remembers what it was asked and told.
  const heard = [], nows = []; let plans = [];
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  brainIs({ understand: async (text, _who, now) => { heard.push(text); nows.push(now); return plan(plans.shift() || { reply: 'ok' }); }, note() {}, busy: () => false, close() {} });

  await sleep(1500);
  try {
    // 1. hold ⌥ once and say something → Huddle answers → one mic is open from then on
    plans = [{ reply: 'Tempo is your payments research. Send it?' }, { reply: 'Sent.' }, { reply: 'It wants a Monid account.' }];
    talk({ hold: true });
    ok('holding ⌥ opens the key mic as before', mics.length === 1 && keyMic().opts.hold === true && !call.active && ears.length === 0);
    keyMic().heard = 'what is tempo about?'; keyMic().cb({ t: 'partial', text: 'what is tempo about?' }); keyMic().open = false; keyMic().cb({ t: 'final', text: 'what is tempo about?' });
    ok('Huddle answers aloud', await until(() => said[0] === 'Tempo is your payments research. Send it?'), said);
    ok('hands-free is on, and the open mic was opened once', call.active === true && ears.length === 1 && openEars() === 1, { ears: ears.length });
    await loud(5);
    ok('while Huddle talks the mic stays open (it is never closed for Huddle\'s voice)', openEars() === 1 && ears.length === 1);
    endSpeech();
    ok('it stops talking: the wave says it is listening and how to stop', await until(async () => (await hint()) === 'Hands-free. Say "close" when you are done.' && bubble.isVisible()), await hint());
    await hush(20);
    ok('while you are quiet Gemini is not connected (no voice minutes)', turns.length === 0, turns.length);

    // 2. a short answer right after Huddle's question is heard: nothing reopens, so nothing is clipped
    ok('you say "Yes." straight after the question: Gemini is connected', await sayOpen('Yes.'), turns.length);
    ok('with the sound from before you got loud (the last 2.5 s), so the first word is whole', turn().fed >= 3200 * 10, turn().fed);
    ok('"Yes." goes to Huddle, with no key, and it answers', await until(() => heard[1] === 'Yes.' && said[1] === 'Sent.'), { heard, said });
    ok('still the same one mic', ears.length === 1 && openEars() === 1 && mics.length === 1, { ears: ears.length, mics: mics.length });
    ok('the brain is told hands-free is on', nows[0]?.handsFree === true && nows[1]?.handsFree === true, nows.map(n => !!n?.handsFree));
    endSpeech();
    await sayOpen('and what does it need?');
    ok('the next thing you say is answered too', await until(() => heard[2] === 'and what does it need?' && said[2] === 'It wants a Monid account.'), { heard, said });
    endSpeech();
    ok('the log has one "mic open", and "you started" / "you stopped" for each thing you said', log().filter(e => e === 'mic open').length === 1 && log().filter(e => e === 'you started').length === 2 && log().filter(e => e === 'you stopped').length === 2, log());

    // 3. a loud sound that is not speech: Gemini says nobody spoke, nothing is worked out, it keeps listening
    let h = heard.length, n = turns.length;
    await sleep(1050); await loud();
    ok('a door slams: Gemini is asked', turns.length === n + 1);
    turn().o.onEnd('nothing said'); await sleep(200);
    ok('it was not speech: nothing goes to the brain, the mic stays open', heard.length === h && openEars() === 1 && call.active);
    await loud();
    ok('and Gemini is not asked again within the second', turns.length === n + 1, turns.length - n);

    // 4. Huddle speaks by itself while the mic is open: the mic is not closed
    plans = [{ reply: 'Checkout finished its tests.' }];
    await act('what did checkout say?'); // stands in for Huddle speaking by itself (an answer arriving)
    ok('Huddle speaks, and the mic stays open', said[3] === 'Checkout finished its tests.' && openEars() === 1 && ears.length === 1, { said: said[3] });
    n = turns.length; await loud(5);
    ok('while it speaks, loud sound does not open a second connection (cutting in has its own: cutin-test.js)', turns.length === n);
    endSpeech();

    // 5. you are in the middle of a sentence when Huddle has something to say: you go first
    plans = [{ reply: 'An answer that arrives while you talk.' }, { reply: 'Yes, send it.' }];
    await startTalking();
    await act('a line from elsewhere');
    ok('Huddle does not talk over you', said.length === 4, { said: said.length });
    turn().o.onHeard('hold on I am still thinking, should I send it?', 100);
    ok('your sentence is answered first', await until(() => said[4] === 'Yes, send it.'), said);
    endSpeech();
    ok('then Huddle says what it was holding', await until(() => said[5] === 'An answer that arrives while you talk.'), said);
    endSpeech();

    // 6. the sound got loud, Gemini has not yet said it is you, and Huddle starts to speak: Huddle speaks, that connection is closed
    plans = [{ reply: 'Here it is.' }];
    await sleep(1050); await loud(); const t6 = turn();
    await act('one more thing');
    ok('Huddle speaks; the connection that had not heard speech is closed', said[6] === 'Here it is.' && t6.cancelled === true && openEars() === 1, { said: said[6], cancelled: t6.cancelled });
    endSpeech();

    // 7. "okay Huddle, never mind, close": it stops listening and the mic closes
    h = heard.length;
    await sayOpen('Okay, Huddle. Never mind. Close.');
    ok('it closes at once, without asking the brain', await until(() => !call.active) && heard.length === h, { active: call.active, heard: heard.length - h });
    ok('the mic is closed, and the log says why', openEars() === 0 && log().includes('mic closed'), log().slice(-4));
    ok('the wave says Closed', await until(async () => (await status()) === 'Closed'), await status());
    n = turns.length; await sleep(1100);
    ok('then the wave goes away', await until(() => !bubble.isVisible(), 3000));

    // 8. said in other words: the brain understands it
    plans = [{ reply: 'Sure.' }, { action: 'close' }];
    holdAndSay('are you there?'); await until(() => said[7] === 'Sure.'); endSpeech();
    ok('hold ⌥ again: hands-free is back on, the mic opens again', await until(() => call.active && openEars() === 1) && ears.length === 2);
    await sayOpen('I think we are good for today, thanks');
    ok('"we are good for today": the brain says you are done, and it closes', await until(() => !call.active && openEars() === 0), call.active);

    // 9. talk that is not for Huddle is ignored, and it keeps listening
    plans = [{ reply: 'Yes.' }, { action: 'none' }];
    holdAndSay('still there?'); await until(() => said[8] === 'Yes.'); endSpeech(); await until(() => openEars() === 1);
    n = said.length;
    await sayOpen('can you pass me the salt, love');
    ok('someone else was meant: nothing is said or sent', await until(() => heard.includes('can you pass me the salt, love')) && (await sleep(400), said.length === n), said.slice(n));
    ok('and Huddle keeps listening on the same mic', openEars() === 1 && call.active && ears.length === 3);

    // 10. you click the wave while you talk: hands-free ends, and what you were saying is dropped
    h = heard.length; await startTalking(); const t10 = turn();
    await js(`document.getElementById('b').click()`);
    ok('a click on the wave ends hands-free and closes the mic', await until(() => !call.active && openEars() === 0), { active: call.active });
    t10.o.onHeard('never sent', 50); await sleep(300);
    ok('what you were saying is not worked out', heard.length === h && t10.cancelled === true, heard.slice(h));

    // 11. nothing said for the set time: it closes by itself
    settings.handsFreeIdleMin = 0.03; // 1.8 s
    plans = [{ reply: 'Hi.' }];
    holdAndSay('hello'); await until(() => said[said.length - 1] === 'Hi.'); endSpeech(); await until(() => openEars() === 1);
    const t0 = Date.now();
    await until(() => !call.active, 5000);
    ok('quiet for the set time: hands-free closes by itself, and the mic with it', !call.active && openEars() === 0 && Date.now() - t0 > 1500 && Date.now() - t0 < 4500, { active: call.active, ms: Date.now() - t0 });
    delete settings.handsFreeIdleMin;

    // 12. the mic cannot be opened (macOS said no): Huddle says why on screen, and holding ⌥ still works
    failNext = 'Huddle may not use the microphone. Allow it in System Settings → Privacy & Security → Microphone.';
    plans = [{ reply: 'One.' }, { reply: 'Two.' }];
    holdAndSay('first'); await until(() => said[said.length - 1] === 'One.');
    ok('no microphone for the app: hands-free ends, with the reason', await until(() => !call.active) && log().includes('mic closed'), call.active);
    endSpeech();
    ok('the wave says why', await until(async () => (await status()) === "Huddle can't hear you" && (await hint()).includes('System Settings')), [await status(), await hint()]);
    holdAndSay('second');
    ok('holding ⌥ still works', await until(() => said[said.length - 1] === 'Two.'), said.slice(-2));
    await until(() => call.active); endSpeech(); await sayOpen('Close.'); await until(() => !call.active);

    // 12b. hands-free, a message for a session: Huddle SAYS it was sent, and only the wave shows (no "Sent" line)
    plans = [{ reply: 'Go on.' }, { action: 'ask', to: { id: 's-landing', name: 'landing page' }, message: 'Ship the hero section.' }];
    holdAndSay('hello again'); await until(() => said[said.length - 1] === 'Go on.'); await until(() => call.active); endSpeech();
    await sayOpen('Tell landing page to ship the hero section.');
    ok('it is sent', await until(() => mailbox.all().some(m => m.to.id === 's-landing' && /Ship the hero/.test(m.text))));
    ok('Huddle says so aloud', await until(() => said[said.length - 1] === 'Sent to landing.'), said.slice(-2));
    await sleep(300);
    ok('no "Sent" line is written: the wave only', !/^Sent/.test(await status()), await status());
    endSpeech();
    ok('and it goes back to listening on the same mic', (await sleep(500), call.active && openEars() === 1 && !/^Sent/.test(await status())), await status());
    await sayOpen('Close.'); await until(() => !call.active);

    // 13. switched off: Huddle works as before (hold ⌥ every time)
    settings.handsFree = 'off';
    plans = [{ reply: 'Off it is.' }];
    n = ears.length;
    holdAndSay('one more'); await until(() => said[said.length - 1] === 'Off it is.'); endSpeech();
    await sleep(800);
    ok('"handsFree": "off": after the answer no mic stays open', !call.active && ears.length === n && openEars() === 0, { active: call.active, ears: ears.length - n });
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};

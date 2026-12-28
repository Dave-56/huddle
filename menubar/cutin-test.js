// Cutting in: you start talking while Huddle speaks, it stops and listens, your words go to the brain. No key.
// The mic beside the line is the open mic in the speaker window (ears.js), the one with echo cancelling.
// Drives the real app with a made-up Gemini voice, mic and brain. It never takes the keyboard, opens no real mic and makes no sound.
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && GEMINI_API_KEY=test HUDDLE_NO_KEYCHAIN=1 HUDDLE_VOICE_URL= HOME=$H HUDDLE_DEV=cutin-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, talk, voice, bubble, brainIs, earIs, live, call }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
  const hint = () => bubble.webContents.executeJavaScript(`document.getElementById('hint').textContent`), status = () => bubble.webContents.executeJavaScript(`document.getElementById('status').textContent`);
  const log = () => { try { return fs.readFileSync(path.join(HOME, 'Huddle', 'huddle.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l).ev); } catch { return []; } };
  // Gemini's voice: each line is kept; it sends silence until told to finish (wait = how long before its first sound).
  const lines = []; let wait = 0;
  const speak = (text, o) => { const l = { text, o, stopped: false, got: 0, more: true }; lines.push(l);
    (async () => { await sleep(wait); while (l.more && !l.stopped) { o.onAudio(Buffer.alloc(4800)); await sleep(50); } if (!l.stopped && !l.cut) o.onEnd(null); })();
    return { stop() { l.stopped = true; }, hear(b) { l.got += b.length; } }; };
  voice.liveIs({ key: () => 'k', speak });
  const line = () => lines[lines.length - 1];
  // The open mic (ears.js): each time it was opened. The ⌥ mic (HuddleListen): each one opened.
  const ears = [];
  earIs({ open(o) { const e = { o, open: true }; ears.push(e); return { ready: Promise.resolve({ echoCancellation: true }), close() { if (e.open) { e.open = false; o.closed('closed'); } } }; } });
  const ear = () => ears[ears.length - 1], openEars = () => ears.filter(e => e.open).length;
  const mics = []; voice.listen = (cb, opts) => { const m = { cb, opts, stopped: false }; mics.push(m); return { stop() { m.stopped = true; setTimeout(() => cb({ t: 'final', text: m.heard || '' }), 10); } }; };
  voice.drop = () => {};
  live.hear = () => ({ feed() {}, stop: async () => null, cancel() {} });
  const turns = []; live.listen = (o) => { const t = { o, cancelled: false }; turns.push(t); return { feed() {}, stop() {}, cancel() { t.cancelled = true; } }; };
  const heard = []; let plans = [];
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  brainIs({ understand: async (text) => { heard.push(text); return plan(plans.shift() || { reply: 'Okay.' }); }, note() {}, busy: () => false, close() {} });
  const LONG = 'The landing page is done and the tests pass. Two things are left before launch.';

  await sleep(1500);
  try {
    // 1. Huddle speaks and nobody cuts in
    plans = [{ reply: LONG }]; await act('where are we');
    ok('Huddle speaks, and Gemini is asked to listen while it does', await until(() => lines.length === 1 && typeof line().o.onCutIn === 'function'));
    ok('the open mic opens beside it, with no key (not the ⌥ mic)', await until(() => ears.length === 1 && openEars() === 1) && mics.length === 0, { ears: ears.length, mics: mics.length });
    ear().o.pcm(Buffer.alloc(640));
    ok('the mic\'s sound goes to the connection that is reading', line().got === 640);
    line().more = false;
    ok('the line ends with nothing said: the mic closes, nothing is worked out', await until(() => openEars() === 0 && line().stopped, 5000) && heard.length === 1, { heard });

    // 2. you talk over it
    plans = [{ reply: LONG }, { reply: 'The footer is the second thing.' }]; await act('where are we');
    await until(() => lines.length === 2 && ears.length === 2);
    line().cut = true; line().o.onCutIn();
    ok('you start talking: the wave is yours', await until(async () => bubble.isVisible() && (await hint()) === 'Stop talking to send'));
    ok('the mic stays open, the connection stays to hear you out', openEars() === 1 && !line().stopped);
    line().o.onHeard('Wait, what about the footer?');
    ok('you stop: your words go to the brain', await until(() => heard[heard.length - 1] === 'Wait, what about the footer?'), heard);
    ok('Huddle answers that', await until(() => lines.length === 3 && line().text === 'The footer is the second thing.'), lines.map(l => l.text));

    // 3. ⌥ while it speaks: the key wins, one mic for you
    await until(() => ears.length === 3 && openEars() === 1);
    talk(); await sleep(200);
    ok('⌥ while it talks: the line stops, its mic closes, the ⌥ mic opens', openEars() === 0 && mics.length === 1 && line().stopped, { ears: openEars(), mics: mics.length });
    mics[0].cb({ t: 'final', text: '' }); await sleep(300);

    // 4. words that are the start of Huddle's own line are yours like any other: nothing is said twice, cutting in stays on
    let before = heard.length, n = lines.length;
    plans = [{ reply: LONG }, { reply: 'Yes, it is done.' }, { reply: LONG }]; await act('where are we');
    await until(() => lines.length === n + 1 && openEars() === 1);
    line().cut = true; line().o.onCutIn(); line().o.onHeard('The landing page is done?');
    ok('"The landing page is done?" goes to the brain', await until(() => heard[heard.length - 1] === 'The landing page is done?'), heard.slice(before));
    ok('Huddle answers it, and does not say the old line again', await until(() => lines.length === n + 2 && line().text === 'Yes, it is done.'), lines.slice(n).map(l => l.text));
    line().more = false; await until(() => openEars() === 0);
    await act('where are we'); await until(() => lines.length === n + 3);
    ok('cutting in is still on for the next line', await until(() => openEars() === 1) && !log().includes('cut in off'), log().slice(-5));
    line().more = false; await until(() => openEars() === 0);

    // 5. in a hands-free conversation: the mic is already open, and stays open through the line and after
    wait = 400; // Gemini's first sound comes 0.4 s after Huddle decides to speak
    plans = [{ reply: LONG }, { reply: 'Stopping.' }];
    n = ears.length;
    talk({ hold: true }); const km = mics[mics.length - 1]; km.heard = 'where are we'; km.cb({ t: 'partial', text: 'where are we' }); km.cb({ t: 'final', text: 'where are we' });
    ok('hold ⌥ and speak: hands-free is on and the one mic is open', await until(() => call.active && ears.length === n + 1 && openEars() === 1), { active: call.active });
    const chunk = (amp) => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(i % 2 ? amp : -amp, i * 2); return b; };
    await until(() => line().text === LONG && lines.length > 0 && !line().stopped && line().o);
    const l5 = line(); for (let i = 0; i < 3; i++) { ear().o.pcm(chunk(6000)); await sleep(60); } // you start to talk before its first sound
    ok('what you said before its first sound is handed to the line\'s connection when it starts', await until(() => l5.got >= 3200 * 3), l5.got);
    ok('no second mic was opened for the line, and no separate Gemini connection', ears.length === n + 1 && turns.length === 0, { ears: ears.length - n, turns: turns.length });
    l5.cut = true; l5.o.onCutIn(); l5.o.onHeard('');
    ok('a cough cuts it off and nothing was said: it keeps listening, no "Didn\'t catch that"', await until(async () => (await hint()).startsWith('Hands-free')) && (await status()) !== "Didn't catch that" && call.active && openEars() === 1, [await status(), await hint()]);
    wait = 0; before = heard.length;
    await act('say it again'); await until(() => lines.length && line() !== l5 && openEars() === 1);
    line().cut = true; line().o.onCutIn(); line().o.onHeard('stop');
    await sleep(300);
    ok('you say "stop" over it: Huddle drops it, and the mic is still open', heard.length === before + 1 && openEars() === 1 && call.active, heard.slice(before));

    // 6. answer timing: one line per spoken answer, from the end of your speech to the first sound (lap.js). Read only.
    const timings = () => { try { return fs.readFileSync(path.join(HOME, 'Huddle', 'huddle.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.ev === 'answer timing'); } catch { return []; } };
    line().more = false; await until(() => line().stopped); await sleep(1300);
    wait = 400; plans = [{ reply: 'The footer is next.' }]; n = timings().length;
    for (let i = 0; i < 4 && turns.length === 0; i++) { ear().o.pcm(chunk(6000)); await sleep(30); }
    ok('you speak in the open (hands-free): Gemini is connected', turns.length === 1, turns.length);
    turns[0].o.onStart(); await sleep(50); turns[0].o.onHeard('what is next', 150); // Gemini said you stopped 150 ms before it handed over your words
    const tm = await until(() => timings()[n], 5000);
    ok('the answer is timed, counted from Gemini\'s "you stopped"', !!tm && tm.end === 'gemini', tm);
    ok('words 150 ms after you stopped, then the brain, then "say", then the model\'s first sound at least 0.4 s later', tm && tm.heard >= 150 && tm.heard < 400 && tm.brain >= tm.heard && tm.say >= tm.brain && tm.modelAudio >= tm.say + 400 && tm.modelAudio < tm.say + 1500, tm);
    ok('the speaker window says when that sound was set to play: at or after it arrived, within half a second', tm && tm.audible !== null && tm.audible >= tm.modelAudio && tm.audible < tm.modelAudio + 500 && tm.scheduledIn >= 0 && tm.outputLatency >= 0, tm);
    ok('how long the mic had been quiet before that is there too (a stand-in for your last sound)', tm && typeof tm.quiet === 'number' && tm.quiet >= 0, tm);
    await sleep(300);
    ok('one line for the answer, not one per piece of sound', timings().length === n + 1, timings().length - n);
    const before6 = heard.length; line().cut = true; line().o.onCutIn(); line().o.onHeard('and after that', 120);
    const tc = await until(() => timings()[n + 1], 5000);
    ok('cutting in is timed the same way', !!tc && tc.end === 'gemini' && tc.heard >= 120 && tc.modelAudio > tc.say && heard.length === before6 + 1, tc);
    ok('turns still go as before: your words reached the brain once each, in order', heard.slice(-2).join('|') === 'what is next|and after that', heard.slice(-2));
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed'); app.exit(fails ? 1 : 0);
};
